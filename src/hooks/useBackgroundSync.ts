import { useCallback, useEffect, useRef, useState } from 'react';
import { getAuthHeaders, getStoredAuthToken } from '../lib/authClient';
import {
  BACKGROUND_SYNC_TAG,
  ErpSyncSnapshot,
  OFFLINE_SYNC_UPDATED_EVENT,
  OfflineSyncQueueItem,
  SYNC_CHANNEL_NAME,
  SupabaseSyncResponse,
  SyncBackendMode,
  clearAllPendingSyncItems,
  enqueueOfflineChange,
  executeSyncBatch,
  getLastSyncMeta,
  getPendingSyncItems,
  isBackgroundSyncSupported,
  registerBackgroundSyncTag,
  saveSnapshotToSyncMeta,
  setSyncAuthToken,
} from '../lib/offlineSyncQueue';
import {
  SnapshotOverwriteRisk,
  analyzeSnapshotOverwriteRisk,
  applyErpSnapshotSafely,
  buildFullErpSyncSnapshotWithAudit,
} from '../lib/dataProtection';
import { useOnlineStatus } from './usePWAInstall';

export interface TriggerSyncResult {
  status: 'synced' | 'queued_offline' | 'error';
  message: string;
  response?: SupabaseSyncResponse;
}

export function useBackgroundSync(options?: {
  onSynced?: (res: SupabaseSyncResponse) => void;
  onSyncError?: (error: string) => void;
}) {
  const isOnline = useOnlineStatus();
  const [pendingItems, setPendingItems] = useState<OfflineSyncQueueItem[]>([]);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [lastSyncMode, setLastSyncMode] = useState<SyncBackendMode | null>(null);
  const [supabaseConfigured, setSupabaseConfigured] = useState<boolean | null>(null);
  const [supabaseTableMissing, setSupabaseTableMissing] = useState<boolean>(false);
  const [lastError, setLastError] = useState<string | null>(null);
  const [bgSyncRegistered, setBgSyncRegistered] = useState<boolean>(false);

  const syncingLockRef = useRef<boolean>(false);
  const onSyncedRef = useRef(options?.onSynced);
  const onSyncErrorRef = useRef(options?.onSyncError);
  onSyncedRef.current = options?.onSynced;
  onSyncErrorRef.current = options?.onSyncError;

  const refreshQueueState = useCallback(async () => {
    const [items, meta] = await Promise.all([
      getPendingSyncItems(),
      getLastSyncMeta(),
    ]);
    setPendingItems(items);
    if (meta?.syncedAt) {
      setLastSyncedAt(meta.syncedAt);
    }
    if (meta?.mode) {
      setLastSyncMode(meta.mode);
    }
    if (typeof meta?.supabaseConfigured === 'boolean') {
      setSupabaseConfigured(meta.supabaseConfigured);
    }
  }, []);

  const fetchBackendStatus = useCallback(async () => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;
    try {
      const token = getStoredAuthToken();
      if (!token) return;
      const res = await fetch('/api/supabase/status', {
        method: 'GET',
        credentials: 'include',
        headers: getAuthHeaders(),
      });
      if (res.ok) {
        const data = await res.json();
        setSupabaseConfigured(Boolean(data.configured));
        if (data.mode) setLastSyncMode(data.mode);
        if (data.lastSyncedAt) {
          setLastSyncedAt((prev) => prev || data.lastSyncedAt);
        }
      }
    } catch {
      // offline or server unreachable
    }
  }, []);

  const triggerSync = useCallback(
    async (customSummary?: string): Promise<TriggerSyncResult> => {
      if (syncingLockRef.current) {
        return {
          status: 'error',
          message: 'Sinxronizatsiya jarayoni davom etmoqda...',
        };
      }

      const token = getStoredAuthToken();
      await setSyncAuthToken(token);

      const snapshot = await buildFullErpSyncSnapshotWithAudit();
      await saveSnapshotToSyncMeta(snapshot);

      const currentItems = await getPendingSyncItems();
      const currentlyOnline =
        typeof navigator !== 'undefined' ? navigator.onLine : true;

      if (!currentlyOnline) {
        if (currentItems.length === 0 || customSummary) {
          await enqueueOfflineChange({
            entityType: 'snapshot',
            action: 'sync_all',
            summary:
              customSummary ||
              `Oflayn ERP holati (${snapshot.ledgerRows.length} buyurtma, ${snapshot.packingRows.length} tara)`,
            payload: { capturedAt: snapshot.capturedAt },
            registerBgSync: false,
          });
        }
        const registered = await registerBackgroundSyncTag(BACKGROUND_SYNC_TAG);
        setBgSyncRegistered(registered);
        await refreshQueueState();
        return {
          status: 'queued_offline',
          message: registered
            ? "Internet yo'q — ma'lumotlar navbatga qo'shildi, aloqa tiklanishi bilan Service Worker avtomatik sinxronlaydi."
            : "Internet yo'q — ma'lumotlar lokal navbatga saqlandi, internet ulanganda avtomatik sinxronlanadi.",
        };
      }

      syncingLockRef.current = true;
      setIsSyncing(true);
      setLastError(null);

      try {
        let syncResult: SupabaseSyncResponse | null = null;

        // Try dispatching through active Service Worker first (real Background Sync path)
        if ('serviceWorker' in navigator) {
          try {
            const reg = await Promise.race([
              navigator.serviceWorker.ready,
              new Promise<null>((resolve) => setTimeout(() => resolve(null), 1500)),
            ]);
            const worker = reg?.active || navigator.serviceWorker.controller;

            if (reg && 'sync' in reg) {
              try {
                await (reg as ServiceWorkerRegistration & {
                  sync: { register: (tag: string) => Promise<void> };
                }).sync.register(BACKGROUND_SYNC_TAG);
                setBgSyncRegistered(true);
              } catch {
                // ignore if permission denied
              }
            }

            if (worker) {
              syncResult = await new Promise<SupabaseSyncResponse | null>(
                (resolve, reject) => {
                  const timeout = setTimeout(() => {
                    cleanup();
                    resolve(null);
                  }, 4500);

                  const onSwMessage = (ev: MessageEvent) => {
                    if (ev.data?.type === 'SYNC_COMPLETED' && ev.data?.result) {
                      cleanup();
                      resolve(ev.data.result as SupabaseSyncResponse);
                    } else if (ev.data?.type === 'SYNC_FAILED') {
                      cleanup();
                      reject(new Error(ev.data?.error || 'Service Worker sync failed'));
                    }
                  };

                  const cleanup = () => {
                    clearTimeout(timeout);
                    navigator.serviceWorker.removeEventListener('message', onSwMessage);
                  };

                  navigator.serviceWorker.addEventListener('message', onSwMessage);
                  worker.postMessage({
                    type: 'TRIGGER_SUPABASE_SYNC',
                    snapshot,
                    authToken: token,
                  });
                }
              );
            }
          } catch (swErr) {
            // If SW reported failure, surface it unless offline fallback handles it
            const msg = swErr instanceof Error ? swErr.message : String(swErr);
            if (!msg.includes('Failed to fetch')) {
              throw swErr;
            }
          }
        }

        // Direct fallback if Service Worker did not respond in time (e.g., very first boot)
        if (!syncResult) {
          syncResult = await executeSyncBatch({
            snapshot,
            authToken: token,
          });
        }

        setLastSyncedAt(syncResult.syncedAt);
        setLastSyncMode(syncResult.mode);
        setSupabaseConfigured(syncResult.supabaseConfigured);
        setSupabaseTableMissing(Boolean(syncResult.supabaseTableMissing));
        setBgSyncRegistered(false);
        await refreshQueueState();
        onSyncedRef.current?.(syncResult);

        return {
          status: 'synced',
          message: syncResult.message || 'Sinxronizatsiya muvaffaqiyatli yakunlandi',
          response: syncResult,
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setLastError(msg);
        await registerBackgroundSyncTag(BACKGROUND_SYNC_TAG);
        await refreshQueueState();
        onSyncErrorRef.current?.(msg);
        return {
          status: 'error',
          message: msg,
        };
      } finally {
        syncingLockRef.current = false;
        setIsSyncing(false);
      }
    },
    [refreshQueueState]
  );

  const applyPulledSnapshot = useCallback(
    async (
      incomingSnapshot: Partial<ErpSyncSnapshot>,
      mode: 'merge' | 'replace' = 'merge'
    ) => {
      const result = await applyErpSnapshotSafely(incomingSnapshot, {
        mode,
        reason: 'pre_pull',
        label:
          mode === 'merge'
            ? "Bulut bilan birlashtirishdan oldingi avto-zaxira"
            : "Bulutdan almashtirishdan oldingi avto-zaxira",
      });
      await refreshQueueState();
      return result;
    },
    [refreshQueueState]
  );

  const pullFromSupabase = useCallback(
    async (options?: {
      mode?: 'merge' | 'replace';
      skipConfirmation?: boolean;
    }): Promise<{
      success: boolean;
      source?: string;
      updatedAt?: string | null;
      updatedBy?: string | null;
      hasData: boolean;
      needsConfirmation?: boolean;
      incomingSnapshot?: Partial<ErpSyncSnapshot>;
      riskSummary?: SnapshotOverwriteRisk;
      appliedMode?: 'merge' | 'replace';
      error?: string;
    }> => {
      try {
        const res = await fetch('/api/supabase/snapshot', {
          method: 'GET',
          credentials: 'include',
          headers: getAuthHeaders(),
        });
        const data = await res.json();
        if (!res.ok || !data.success) {
          return {
            success: false,
            hasData: false,
            error: data.error || `HTTP ${res.status}`,
          };
        }
        if (!data.snapshot) {
          return {
            success: true,
            source: data.source,
            updatedAt: data.updatedAt,
            updatedBy: data.updatedBy,
            hasData: false,
          };
        }

        const incoming = data.snapshot as Partial<ErpSyncSnapshot>;
        const local = await buildFullErpSyncSnapshotWithAudit();
        const risk = analyzeSnapshotOverwriteRisk(local, incoming);

        if (!options?.mode && !options?.skipConfirmation && risk.requiresConfirmation) {
          return {
            success: true,
            source: data.source,
            updatedAt: data.updatedAt,
            updatedBy: data.updatedBy,
            hasData: true,
            needsConfirmation: true,
            incomingSnapshot: incoming,
            riskSummary: risk,
          };
        }

        const chosenMode = options?.mode || 'merge';
        await applyPulledSnapshot(incoming, chosenMode);
        return {
          success: true,
          source: data.source,
          updatedAt: data.updatedAt,
          updatedBy: data.updatedBy,
          hasData: true,
          appliedMode: chosenMode,
          riskSummary: risk,
        };
      } catch (err) {
        return {
          success: false,
          hasData: false,
          error: err instanceof Error ? err.message : String(err),
        };
      }
    },
    [applyPulledSnapshot]
  );

  const clearQueue = useCallback(async () => {
    await clearAllPendingSyncItems();
    setBgSyncRegistered(false);
    await refreshQueueState();
  }, [refreshQueueState]);

  useEffect(() => {
    void refreshQueueState();
    void fetchBackendStatus();

    const onLocalSyncEvent = () => {
      void refreshQueueState();
    };
    window.addEventListener(OFFLINE_SYNC_UPDATED_EVENT, onLocalSyncEvent);

    let channel: BroadcastChannel | null = null;
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        channel = new BroadcastChannel(SYNC_CHANNEL_NAME);
        channel.onmessage = (ev) => {
          if (ev.data?.type === 'SYNC_COMPLETED') {
            setBgSyncRegistered(false);
            if (typeof ev.data.supabaseTableMissing === 'boolean') {
              setSupabaseTableMissing(ev.data.supabaseTableMissing);
            }
          }
          void refreshQueueState();
        };
      }
    } catch {
      // ignore BroadcastChannel failures
    }

    const onSwMessage = (ev: MessageEvent) => {
      if (ev.data?.type === 'SYNC_COMPLETED') {
        setBgSyncRegistered(false);
        setLastError(null);
        const result = ev.data.result as SupabaseSyncResponse | undefined;
        if (result) {
          setLastSyncedAt(result.syncedAt);
          setLastSyncMode(result.mode);
          setSupabaseConfigured(result.supabaseConfigured);
          setSupabaseTableMissing(Boolean(result.supabaseTableMissing));
          if (ev.data.source === 'background-sync') {
            onSyncedRef.current?.(result);
          }
        }
        void refreshQueueState();
      } else if (ev.data?.type === 'SYNC_FAILED') {
        setLastError(ev.data?.error || 'Sync failed');
        void refreshQueueState();
      }
    };

    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', onSwMessage);
    }

    // Automatic fallback sync when browser reconnects online (covers browsers without SyncManager)
    const onBrowserOnline = () => {
      void (async () => {
        const items = await getPendingSyncItems();
        if (items.length > 0) {
          await triggerSync();
        }
        await fetchBackendStatus();
      })();
    };
    window.addEventListener('online', onBrowserOnline);

    return () => {
      window.removeEventListener(OFFLINE_SYNC_UPDATED_EVENT, onLocalSyncEvent);
      window.removeEventListener('online', onBrowserOnline);
      if (channel) channel.close();
      if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('message', onSwMessage);
      }
    };
  }, [fetchBackendStatus, refreshQueueState, triggerSync]);

  return {
    isOnline,
    pendingItems,
    pendingCount: pendingItems.length,
    isSyncing,
    lastSyncedAt,
    lastSyncMode,
    supabaseConfigured,
    supabaseTableMissing,
    bgSyncSupported: isBackgroundSyncSupported(),
    bgSyncRegistered,
    lastError,
    triggerSync,
    pullFromSupabase,
    applyPulledSnapshot,
    clearQueue,
    refreshQueueState,
  };
}
