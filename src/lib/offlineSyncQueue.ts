import { openDB, DBSchema, IDBPDatabase } from 'idb';

export const OFFLINE_SYNC_DB_NAME = 'shogirt_offline_sync_db';
export const OFFLINE_SYNC_DB_VERSION = 2;
export const BACKGROUND_SYNC_TAG = 'shogirt-supabase-sync';
export const SYNC_CHANNEL_NAME = 'shogirt-bg-sync-channel';
export const OFFLINE_SYNC_UPDATED_EVENT = 'shogirt-offline-sync-updated';
export const ERP_DATA_RESTORED_EVENT = 'shogirt-erp-data-restored';

export type SyncEntityType =
  | 'orders'
  | 'nakladnoy'
  | 'warehouse'
  | 'users'
  | 'audit'
  | 'snapshot';

export type SyncActionType = 'upsert' | 'delete' | 'sync_all';
export type SyncItemStatus = 'pending' | 'syncing' | 'failed';
export type SyncBackendMode = 'supabase' | 'local_server_mirror' | 'supabase_schema_pending';

export interface OfflineSyncQueueItem {
  id: string;
  entityType: SyncEntityType;
  action: SyncActionType;
  summary: string;
  payload: unknown;
  createdAt: string;
  updatedAt: string;
  retryCount: number;
  status: SyncItemStatus;
  lastError?: string;
}

export interface SyncMetaRecord {
  key: string;
  value?: unknown;
  syncedAt?: string;
  syncedCount?: number;
  supabaseConfigured?: boolean;
  mode?: SyncBackendMode;
  details?: string;
}

export interface ErpWarehouseAuditSnapshot {
  sklad: unknown[];
  options: unknown[];
  settings?: unknown;
}

export interface ErpSyncSnapshot {
  capturedAt: string;
  appVersion: string;
  ledgerRows: unknown[];
  sizeMatrices: Record<string, unknown>;
  months: string[];
  brands: string[];
  packingRows: unknown[];
  waybills: unknown[];
  warehouseBoxes: unknown[];
  users: unknown[];
  homeConfig: unknown;
  modelImages?: Record<string, string>;
  nakladnoySignatories?: unknown;
  nakladnoyQrCounter?: string | null;
  nakladnoyIssuedQrs?: string[];
  nakladnoyLastWaybillNo?: string | null;
  hangtagProducts?: unknown[];
  hangtagFolders?: unknown[];
  hangtagTemplates?: unknown[];
  stageSheetBindings?: unknown;
  linkedGoogleSheet?: unknown;
  warehouseAudit?: ErpWarehouseAuditSnapshot | null;
}

export type SnapshotSafetyReason =
  | 'pre_pull'
  | 'pre_import'
  | 'pre_reset'
  | 'pre_sample'
  | 'pre_restore'
  | 'manual';

export interface SafetySnapshotSummary {
  id: string;
  capturedAt: string;
  reason: SnapshotSafetyReason;
  label: string;
  counts: {
    orders: number;
    packingRows: number;
    waybills: number;
    warehouseBoxes: number;
    auditSklad: number;
    auditOptions: number;
  };
}

export interface SafetySnapshotRecord extends SafetySnapshotSummary {
  snapshot: ErpSyncSnapshot;
}

export interface SupabaseSyncResponse {
  success: boolean;
  mode: SyncBackendMode;
  supabaseConfigured: boolean;
  supabaseTableMissing?: boolean;
  preservedServerSnapshot?: boolean;
  syncedCount: number;
  syncedAt: string;
  message?: string;
  error?: string;
}

interface ShogirtOfflineSyncSchema extends DBSchema {
  sync_queue: {
    key: string;
    value: OfflineSyncQueueItem;
    indexes: { 'by-updatedAt': string };
  };
  sync_meta: {
    key: string;
    value: SyncMetaRecord;
  };
  safety_snapshots: {
    key: string;
    value: SafetySnapshotRecord;
    indexes: { 'by-capturedAt': string };
  };
}

let dbPromise: Promise<IDBPDatabase<ShogirtOfflineSyncSchema>> | null = null;

function hasIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined';
}

export async function getOfflineSyncDb(): Promise<IDBPDatabase<ShogirtOfflineSyncSchema> | null> {
  if (!hasIndexedDb()) return null;
  if (!dbPromise) {
    dbPromise = openDB<ShogirtOfflineSyncSchema>(
      OFFLINE_SYNC_DB_NAME,
      OFFLINE_SYNC_DB_VERSION,
      {
        upgrade(db) {
          if (!db.objectStoreNames.contains('sync_queue')) {
            const store = db.createObjectStore('sync_queue', { keyPath: 'id' });
            store.createIndex('by-updatedAt', 'updatedAt');
          }
          if (!db.objectStoreNames.contains('sync_meta')) {
            db.createObjectStore('sync_meta', { keyPath: 'key' });
          }
          if (!db.objectStoreNames.contains('safety_snapshots')) {
            const snapStore = db.createObjectStore('safety_snapshots', { keyPath: 'id' });
            snapStore.createIndex('by-capturedAt', 'capturedAt');
          }
        },
      }
    );
  }
  return dbPromise;
}

export function broadcastSyncUpdate(detail?: Record<string, unknown>): void {
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel(SYNC_CHANNEL_NAME);
      ch.postMessage({ type: 'SYNC_STATE_UPDATED', ...(detail || {}) });
      ch.close();
    }
  } catch {
    // ignore BroadcastChannel failures in restricted contexts
  }

  try {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent(OFFLINE_SYNC_UPDATED_EVENT, { detail })
      );
    }
  } catch {
    // ignore in service worker context
  }
}

export async function setSyncAuthToken(token: string | null): Promise<void> {
  const db = await getOfflineSyncDb();
  if (!db) return;
  try {
    await db.put('sync_meta', {
      key: 'auth_token',
      value: token || null,
    });
  } catch {
    // ignore storage errors
  }
}

export async function getSyncAuthToken(): Promise<string | null> {
  const db = await getOfflineSyncDb();
  if (db) {
    try {
      const rec = await db.get('sync_meta', 'auth_token');
      if (typeof rec?.value === 'string' && rec.value.trim()) {
        return rec.value.trim();
      }
    } catch {
      // ignore
    }
  }
  try {
    if (typeof sessionStorage !== 'undefined' || typeof localStorage !== 'undefined') {
      return (
        sessionStorage.getItem('chust_erp_auth_token') ||
        localStorage.getItem('chust_erp_auth_token') ||
        null
      );
    }
  } catch {
    // ignore
  }
  return null;
}

export async function getLastSyncMeta(): Promise<SyncMetaRecord | null> {
  const db = await getOfflineSyncDb();
  if (!db) return null;
  try {
    const rec = await db.get('sync_meta', 'last_sync');
    return rec || null;
  } catch {
    return null;
  }
}

export async function saveLastSyncMeta(
  meta: Omit<SyncMetaRecord, 'key'>
): Promise<void> {
  const db = await getOfflineSyncDb();
  if (!db) return;
  await db.put('sync_meta', {
    key: 'last_sync',
    ...meta,
  });
}

export async function getPendingSyncItems(): Promise<OfflineSyncQueueItem[]> {
  const db = await getOfflineSyncDb();
  if (!db) return [];
  try {
    const all = await db.getAll('sync_queue');
    return all.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  } catch {
    return [];
  }
}

/**
 * Coalesces pending items of the same entityType/action to keep the queue clean
 * during rapid grid typing while preserving distinct operations.
 */
export function coalesceQueueItems(
  existing: OfflineSyncQueueItem[],
  incoming: {
    entityType: SyncEntityType;
    action: SyncActionType;
    summary: string;
    payload: unknown;
    nowIso?: string;
    id?: string;
  }
): OfflineSyncQueueItem {
  const now = incoming.nowIso || new Date().toISOString();
  const matching = existing.find(
    (item) =>
      item.entityType === incoming.entityType &&
      item.action === incoming.action &&
      item.status !== 'syncing'
  );
  if (matching) {
    return {
      ...matching,
      summary: incoming.summary,
      payload: incoming.payload,
      updatedAt: now,
      status: 'pending',
      lastError: undefined,
    };
  }
  return {
    id:
      incoming.id ||
      `sync-${incoming.entityType}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    entityType: incoming.entityType,
    action: incoming.action,
    summary: incoming.summary,
    payload: incoming.payload,
    createdAt: now,
    updatedAt: now,
    retryCount: 0,
    status: 'pending',
  };
}

export async function enqueueOfflineChange(input: {
  entityType: SyncEntityType;
  action: SyncActionType;
  summary: string;
  payload: unknown;
  registerBgSync?: boolean;
}): Promise<OfflineSyncQueueItem | null> {
  const db = await getOfflineSyncDb();
  if (!db) return null;

  const existing = await getPendingSyncItems();
  const nextItem = coalesceQueueItems(existing, input);
  await db.put('sync_queue', nextItem);

  broadcastSyncUpdate({
    action: 'enqueued',
    entityType: input.entityType,
    pendingCount: existing.some((i) => i.id === nextItem.id)
      ? existing.length
      : existing.length + 1,
  });

  if (input.registerBgSync !== false) {
    void registerBackgroundSyncTag();
  }

  return nextItem;
}

export async function removeSyncedItems(ids: string[]): Promise<void> {
  if (!ids.length) return;
  const db = await getOfflineSyncDb();
  if (!db) return;
  const tx = db.transaction('sync_queue', 'readwrite');
  await Promise.all(ids.map((id) => tx.store.delete(id)));
  await tx.done;
}

export async function markQueueItemsFailed(
  ids: string[],
  errorMessage: string
): Promise<void> {
  if (!ids.length) return;
  const db = await getOfflineSyncDb();
  if (!db) return;
  const tx = db.transaction('sync_queue', 'readwrite');
  for (const id of ids) {
    const item = await tx.store.get(id);
    if (item) {
      await tx.store.put({
        ...item,
        status: 'failed',
        retryCount: (item.retryCount || 0) + 1,
        lastError: errorMessage,
        updatedAt: new Date().toISOString(),
      });
    }
  }
  await tx.done;
}

export async function clearAllPendingSyncItems(): Promise<void> {
  const db = await getOfflineSyncDb();
  if (!db) return;
  await db.clear('sync_queue');
  broadcastSyncUpdate({ action: 'cleared', pendingCount: 0 });
}

function safeReadLocalJson<T>(key: string, fallback: T): T {
  try {
    if (typeof localStorage === 'undefined') return fallback;
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function buildFullErpSyncSnapshot(): ErpSyncSnapshot {
  const rawQrCounter =
    typeof localStorage !== 'undefined'
      ? localStorage.getItem('tex_erp_nakladnoy_qr_seq_v2')
      : null;
  const rawLastWb =
    typeof localStorage !== 'undefined'
      ? localStorage.getItem('tex_erp_nakladnoy_last_wb_no_v2')
      : null;

  return {
    capturedAt: new Date().toISOString(),
    appVersion: '1.2.0',
    ledgerRows: safeReadLocalJson<unknown[]>('tex_erp_factory_ledger_rows', []),
    sizeMatrices: safeReadLocalJson<Record<string, unknown>>(
      'tex_erp_order_size_matrices',
      {}
    ),
    months: safeReadLocalJson<string[]>('tex_erp_factory_months', []),
    brands: safeReadLocalJson<string[]>('tex_erp_factory_brands', []),
    packingRows: safeReadLocalJson<unknown[]>('tex_erp_nakladnoy_packing_v2', []),
    waybills: safeReadLocalJson<unknown[]>('tex_erp_nakladnoy_waybills_v2', []),
    warehouseBoxes: safeReadLocalJson<unknown[]>('tex_erp_warehouse_boxes', []),
    users: safeReadLocalJson<unknown[]>('chust_erp_users', []),
    homeConfig: safeReadLocalJson<unknown>('tex_erp_home_config_v1', null),
    modelImages: safeReadLocalJson<Record<string, string>>('tex_erp_model_images', {}),
    nakladnoySignatories: safeReadLocalJson<unknown>('tex_erp_nakladnoy_signatories_v2', null),
    nakladnoyQrCounter: rawQrCounter,
    nakladnoyIssuedQrs: safeReadLocalJson<string[]>('tex_erp_nakladnoy_issued_qrs_v2', []),
    nakladnoyLastWaybillNo: rawLastWb,
    hangtagProducts: safeReadLocalJson<unknown[]>('tex_erp_hangtag_products', []),
    hangtagFolders: safeReadLocalJson<unknown[]>('tex_erp_hangtag_folders', []),
    hangtagTemplates: safeReadLocalJson<unknown[]>('tex_erp_hangtag_templates', []),
    stageSheetBindings: safeReadLocalJson<unknown>('tex_erp_stage_sheet_bindings', null),
    linkedGoogleSheet: safeReadLocalJson<unknown>('tex_erp_linked_google_sheet', null),
  };
}

export function applyErpSyncSnapshotToLocal(snapshot: Partial<ErpSyncSnapshot>): void {
  if (typeof localStorage === 'undefined' || !snapshot) return;
  try {
    if (Array.isArray(snapshot.ledgerRows)) {
      localStorage.setItem(
        'tex_erp_factory_ledger_rows',
        JSON.stringify(snapshot.ledgerRows)
      );
    }
    if (snapshot.sizeMatrices && typeof snapshot.sizeMatrices === 'object') {
      localStorage.setItem(
        'tex_erp_order_size_matrices',
        JSON.stringify(snapshot.sizeMatrices)
      );
    }
    if (Array.isArray(snapshot.months) && snapshot.months.length > 0) {
      localStorage.setItem('tex_erp_factory_months', JSON.stringify(snapshot.months));
    }
    if (Array.isArray(snapshot.brands) && snapshot.brands.length > 0) {
      localStorage.setItem('tex_erp_factory_brands', JSON.stringify(snapshot.brands));
    }
    if (Array.isArray(snapshot.packingRows)) {
      localStorage.setItem(
        'tex_erp_nakladnoy_packing_v2',
        JSON.stringify(snapshot.packingRows)
      );
    }
    if (Array.isArray(snapshot.waybills)) {
      localStorage.setItem(
        'tex_erp_nakladnoy_waybills_v2',
        JSON.stringify(snapshot.waybills)
      );
    }
    if (Array.isArray(snapshot.warehouseBoxes)) {
      localStorage.setItem(
        'tex_erp_warehouse_boxes',
        JSON.stringify(snapshot.warehouseBoxes)
      );
    }
    if (Array.isArray(snapshot.users) && snapshot.users.length > 0) {
      localStorage.setItem('chust_erp_users', JSON.stringify(snapshot.users));
    }
    if (snapshot.homeConfig) {
      localStorage.setItem(
        'tex_erp_home_config_v1',
        JSON.stringify(snapshot.homeConfig)
      );
    }
    if (snapshot.modelImages && typeof snapshot.modelImages === 'object') {
      localStorage.setItem(
        'tex_erp_model_images',
        JSON.stringify(snapshot.modelImages)
      );
    }
    if (snapshot.nakladnoySignatories && typeof snapshot.nakladnoySignatories === 'object') {
      localStorage.setItem(
        'tex_erp_nakladnoy_signatories_v2',
        JSON.stringify(snapshot.nakladnoySignatories)
      );
    }
    if (typeof snapshot.nakladnoyQrCounter === 'string' && snapshot.nakladnoyQrCounter.trim()) {
      localStorage.setItem('tex_erp_nakladnoy_qr_seq_v2', snapshot.nakladnoyQrCounter.trim());
    }
    if (Array.isArray(snapshot.nakladnoyIssuedQrs)) {
      localStorage.setItem(
        'tex_erp_nakladnoy_issued_qrs_v2',
        JSON.stringify(snapshot.nakladnoyIssuedQrs)
      );
    }
    if (typeof snapshot.nakladnoyLastWaybillNo === 'string' && snapshot.nakladnoyLastWaybillNo.trim()) {
      localStorage.setItem(
        'tex_erp_nakladnoy_last_wb_no_v2',
        snapshot.nakladnoyLastWaybillNo.trim()
      );
    }
    if (Array.isArray(snapshot.hangtagProducts)) {
      localStorage.setItem(
        'tex_erp_hangtag_products',
        JSON.stringify(snapshot.hangtagProducts)
      );
    }
    if (Array.isArray(snapshot.hangtagFolders) && snapshot.hangtagFolders.length > 0) {
      localStorage.setItem(
        'tex_erp_hangtag_folders',
        JSON.stringify(snapshot.hangtagFolders)
      );
    }
    if (Array.isArray(snapshot.hangtagTemplates)) {
      localStorage.setItem(
        'tex_erp_hangtag_templates',
        JSON.stringify(snapshot.hangtagTemplates)
      );
    }
    if (snapshot.stageSheetBindings !== undefined && snapshot.stageSheetBindings !== null) {
      localStorage.setItem(
        'tex_erp_stage_sheet_bindings',
        JSON.stringify(snapshot.stageSheetBindings)
      );
    }
    if (snapshot.linkedGoogleSheet !== undefined && snapshot.linkedGoogleSheet !== null) {
      localStorage.setItem(
        'tex_erp_linked_google_sheet',
        JSON.stringify(snapshot.linkedGoogleSheet)
      );
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('tex-erp-orders-updated'));
      window.dispatchEvent(new CustomEvent('tex-erp-home-config-updated'));
      window.dispatchEvent(new CustomEvent(ERP_DATA_RESTORED_EVENT));
    }
  } catch (err) {
    console.warn('Failed to apply pulled snapshot to localStorage:', err);
  }
}

export async function saveSnapshotToSyncMeta(snapshot: ErpSyncSnapshot): Promise<void> {
  const db = await getOfflineSyncDb();
  if (!db) return;
  await db.put('sync_meta', {
    key: 'pending_snapshot',
    value: snapshot,
    syncedAt: snapshot.capturedAt,
  });
}

export async function getSnapshotFromSyncMeta(): Promise<ErpSyncSnapshot | null> {
  const db = await getOfflineSyncDb();
  if (!db) return null;
  const rec = await db.get('sync_meta', 'pending_snapshot');
  return (rec?.value as ErpSyncSnapshot) || null;
}

export function isBackgroundSyncSupported(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    'serviceWorker' in navigator &&
    typeof window !== 'undefined' &&
    'SyncManager' in window
  );
}

interface SyncCapableRegistration extends ServiceWorkerRegistration {
  sync?: {
    register: (tag: string) => Promise<void>;
    getTags?: () => Promise<string[]>;
  };
}

export async function registerBackgroundSyncTag(
  tag: string = BACKGROUND_SYNC_TAG
): Promise<boolean> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    return false;
  }
  try {
    const registration = (await navigator.serviceWorker.ready) as SyncCapableRegistration;
    if (registration.sync && typeof registration.sync.register === 'function') {
      await registration.sync.register(tag);
      return true;
    }
  } catch (err) {
    console.warn('Background Sync registration skipped:', err);
  }
  return false;
}

/**
 * Runs inside either Service Worker or main client context to push queued items
 * and optional snapshot to `/api/supabase/sync`.
 */
export async function executeSyncBatch(options?: {
  snapshot?: ErpSyncSnapshot | null;
  authToken?: string | null;
}): Promise<SupabaseSyncResponse> {
  const items = await getPendingSyncItems();
  const snapshot =
    options?.snapshot ||
    (typeof localStorage !== 'undefined'
      ? buildFullErpSyncSnapshot()
      : await getSnapshotFromSyncMeta());

  const token = options?.authToken ?? (await getSyncAuthToken());
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const response = await fetch('/api/supabase/sync', {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify({
      queueItems: items,
      snapshot,
      clientTime: new Date().toISOString(),
    }),
  });

  if (!response.ok) {
    let errText = `HTTP ${response.status}`;
    try {
      const errBody = await response.json();
      if (errBody?.error) errText = String(errBody.error);
    } catch {
      // ignore json parse error
    }
    await markQueueItemsFailed(
      items.map((i) => i.id),
      errText
    );
    broadcastSyncUpdate({
      type: 'SYNC_FAILED',
      error: errText,
    });
    throw new Error(errText);
  }

  const result = (await response.json()) as SupabaseSyncResponse;

  await removeSyncedItems(items.map((i) => i.id));
  await saveLastSyncMeta({
    syncedAt: result.syncedAt || new Date().toISOString(),
    syncedCount: result.syncedCount ?? items.length,
    supabaseConfigured: Boolean(result.supabaseConfigured),
    mode: result.mode,
    details: result.message,
  });

  broadcastSyncUpdate({
    type: 'SYNC_COMPLETED',
    syncedCount: result.syncedCount ?? items.length,
    syncedAt: result.syncedAt,
    mode: result.mode,
    supabaseConfigured: result.supabaseConfigured,
    supabaseTableMissing: result.supabaseTableMissing,
    message: result.message,
  });

  return result;
}
