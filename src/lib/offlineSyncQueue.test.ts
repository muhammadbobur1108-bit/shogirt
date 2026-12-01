import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import {
  OfflineSyncQueueItem,
  coalesceQueueItems,
  executeSyncBatch,
} from './offlineSyncQueue';

describe('offlineSyncQueue', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('coalesces pending queue items for the same entityType and action', () => {
    const existing: OfflineSyncQueueItem[] = [
      {
        id: 'sync-orders-1',
        entityType: 'orders',
        action: 'upsert',
        summary: 'Old summary',
        payload: { rowsCount: 1 },
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
        retryCount: 0,
        status: 'pending',
      },
    ];

    const updated = coalesceQueueItems(existing, {
      entityType: 'orders',
      action: 'upsert',
      summary: 'New summary (4 rows)',
      payload: { rowsCount: 4 },
      nowIso: '2026-12-01T00:05:00.000Z',
    });

    expect(updated.id).toBe('sync-orders-1');
    expect(updated.summary).toBe('New summary (4 rows)');
    expect(updated.updatedAt).toBe('2026-12-01T00:05:00.000Z');
    expect(updated.status).toBe('pending');
  });

  it('creates a separate queue item when entityType differs', () => {
    const existing: OfflineSyncQueueItem[] = [
      {
        id: 'sync-orders-1',
        entityType: 'orders',
        action: 'upsert',
        summary: 'Orders',
        payload: {},
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
        retryCount: 0,
        status: 'pending',
      },
    ];

    const created = coalesceQueueItems(existing, {
      entityType: 'nakladnoy',
      action: 'upsert',
      summary: 'Nakladnoy (3 ta)',
      payload: { packingCount: 3 },
      nowIso: '2026-12-01T00:02:00.000Z',
    });

    expect(created.id).not.toBe('sync-orders-1');
    expect(created.entityType).toBe('nakladnoy');
    expect(created.summary).toBe('Nakladnoy (3 ta)');
  });

  it('sends POST /api/supabase/sync with Authorization header and returns sync response', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        success: true,
        mode: 'supabase',
        supabaseConfigured: true,
        syncedCount: 0,
        syncedAt: '2026-12-01T01:00:00.000Z',
        message: 'Supabase bilan sinxronlandi',
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const res = await executeSyncBatch({
      authToken: 'test-token-123',
      snapshot: {
        capturedAt: '2026-12-01T01:00:00.000Z',
        appVersion: '1.2.0',
        ledgerRows: [],
        sizeMatrices: {},
        months: [],
        brands: [],
        packingRows: [],
        waybills: [],
        warehouseBoxes: [],
        users: [],
        homeConfig: null,
      },
    });

    expect(res.success).toBe(true);
    expect(res.mode).toBe('supabase');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/supabase/sync');
    expect(init.method).toBe('POST');
    expect(init.headers.Authorization).toBe('Bearer test-token-123');
  });

  it('throws on failed HTTP sync response so Service Worker retries Background Sync', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 503,
      json: async () => ({ error: 'Service unavailable' }),
    });
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      executeSyncBatch({
        authToken: 'test-token',
        snapshot: {
          capturedAt: '2026-12-01T01:00:00.000Z',
          appVersion: '1.2.0',
          ledgerRows: [],
          sizeMatrices: {},
          months: [],
          brands: [],
          packingRows: [],
          waybills: [],
          warehouseBoxes: [],
          users: [],
          homeConfig: null,
        },
      })
    ).rejects.toThrow('Service unavailable');
  });
});
