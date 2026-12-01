import { clientsClaim } from 'workbox-core';
import {
  cleanupOutdatedCaches,
  createHandlerBoundToURL,
  precacheAndRoute,
} from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';
import { CacheFirst, NetworkFirst } from 'workbox-strategies';
import { ExpirationPlugin } from 'workbox-expiration';
import { CacheableResponsePlugin } from 'workbox-cacheable-response';
import {
  BACKGROUND_SYNC_TAG,
  ErpSyncSnapshot,
  executeSyncBatch,
  saveSnapshotToSyncMeta,
} from './lib/offlineSyncQueue';

interface SwSyncEvent extends Event {
  tag: string;
  lastChance?: boolean;
  waitUntil: (promise: Promise<unknown>) => void;
}

interface SwMessageEvent extends Event {
  data: {
    type?: string;
    snapshot?: ErpSyncSnapshot;
    authToken?: string | null;
  } | null;
  ports?: readonly MessagePort[];
  waitUntil?: (promise: Promise<unknown>) => void;
}

interface SwWindowClient {
  postMessage: (message: unknown) => void;
}

interface SwClientsApi {
  matchAll: (options?: {
    type?: 'window' | 'worker' | 'sharedworker' | 'all';
    includeUncontrolled?: boolean;
  }) => Promise<SwWindowClient[]>;
}

interface SwGlobalScope {
  __WB_MANIFEST?: Array<string | { url: string; revision: string | null }>;
  skipWaiting: () => Promise<void>;
  clients: SwClientsApi;
  addEventListener: (type: string, listener: (event: any) => void) => void;
}

const swSelf = self as unknown as SwGlobalScope;

// Activate updated service worker cleanly when requested
swSelf.addEventListener('message', (event: SwMessageEvent) => {
  const data = event.data;
  if (!data) return;

  if (data.type === 'SKIP_WAITING') {
    void swSelf.skipWaiting();
    return;
  }

  if (data.type === 'TRIGGER_SUPABASE_SYNC') {
    const syncWork = (async () => {
      if (data.snapshot) {
        await saveSnapshotToSyncMeta(data.snapshot);
      }
      const result = await executeSyncBatch({
        snapshot: data.snapshot,
        authToken: data.authToken,
      });
      await notifyClients({
        type: 'SYNC_COMPLETED',
        result,
      });
      return result;
    })().catch(async (err: unknown) => {
      const errorMsg = err instanceof Error ? err.message : String(err);
      await notifyClients({
        type: 'SYNC_FAILED',
        error: errorMsg,
      });
    });

    if (typeof event.waitUntil === 'function') {
      event.waitUntil(syncWork);
    }
  }
});

clientsClaim();
cleanupOutdatedCaches();

// Precache Vite build assets injected by vite-plugin-pwa
const rawManifest = (self as unknown as SwGlobalScope).__WB_MANIFEST;
const manifestEntries = Array.isArray(rawManifest) ? rawManifest : [];
precacheAndRoute(manifestEntries);

// Navigation fallback in production when index.html is in precache manifest
if (manifestEntries.length > 0) {
  try {
    const handler = createHandlerBoundToURL('/index.html');
    const navigationRoute = new NavigationRoute(handler, {
      denylist: [/^\/api\//],
    });
    registerRoute(navigationRoute);
  } catch {
    // Skipped in dev mode when precache manifest is empty
  }
}

// Runtime caching for Google Fonts
registerRoute(
  /^https:\/\/fonts\.googleapis\.com\/.*/i,
  new CacheFirst({
    cacheName: 'google-fonts-cache',
    plugins: [
      new ExpirationPlugin({
        maxEntries: 10,
        maxAgeSeconds: 60 * 60 * 24 * 365,
      }),
      new CacheableResponsePlugin({
        statuses: [0, 200],
      }),
    ],
  })
);

registerRoute(
  /^https:\/\/fonts\.gstatic\.com\/.*/i,
  new CacheFirst({
    cacheName: 'gstatic-fonts-cache',
    plugins: [
      new ExpirationPlugin({
        maxEntries: 10,
        maxAgeSeconds: 60 * 60 * 24 * 365,
      }),
      new CacheableResponsePlugin({
        statuses: [0, 200],
      }),
    ],
  })
);

// Cache lightweight status endpoints for offline readiness
registerRoute(
  ({ url }) =>
    url.pathname === '/api/desktop/version' ||
    url.pathname === '/api/supabase/status',
  new NetworkFirst({
    cacheName: 'api-status-cache',
    networkTimeoutSeconds: 4,
    plugins: [
      new ExpirationPlugin({
        maxEntries: 10,
        maxAgeSeconds: 60 * 60 * 24,
      }),
      new CacheableResponsePlugin({
        statuses: [0, 200],
      }),
    ],
  })
);

async function notifyClients(payload: Record<string, unknown>): Promise<void> {
  try {
    const allClients = await swSelf.clients.matchAll({
      type: 'window',
      includeUncontrolled: true,
    });
    for (const client of allClients) {
      client.postMessage(payload);
    }
  } catch {
    // ignore client postMessage errors
  }
}

// Native Web Background Sync event handler
swSelf.addEventListener('sync', (event: SwSyncEvent) => {
  if (event.tag !== BACKGROUND_SYNC_TAG) return;

  event.waitUntil(
    (async () => {
      const result = await executeSyncBatch();
      await notifyClients({
        type: 'SYNC_COMPLETED',
        source: 'background-sync',
        result,
      });
    })().catch(async (err: unknown) => {
      const errorMsg = err instanceof Error ? err.message : String(err);
      await notifyClients({
        type: 'SYNC_FAILED',
        source: 'background-sync',
        error: errorMsg,
      });
      // Re-throw so the browser reschedules Background Sync when online
      throw err;
    })
  );
});
