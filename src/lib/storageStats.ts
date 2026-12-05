export type StorageCategoryKey =
  | 'orders'
  | 'images'
  | 'warehouseAndWaybills'
  | 'usersAndSystem'
  | 'other';

export interface StorageCategoryStats {
  key: StorageCategoryKey;
  bytes: number;
  keysCount: number;
}

export interface LocalStorageMeasurement {
  totalBytes: number;
  quotaBytes: number;
  percentUsed: number;
  keysCount: number;
  categories: StorageCategoryStats[];
}

export interface BrowserOriginQuotaMeasurement {
  supported: boolean;
  usageBytes: number;
  quotaBytes: number;
  percentUsed: number;
  indexedDbBytes: number | null;
}

export const LOCAL_STORAGE_DEFAULT_QUOTA_BYTES = 5 * 1024 * 1024; // 5 MB standard browser cap

export function utf8ByteLength(text: string): number {
  if (!text) return 0;
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(text).length;
  }
  return text.length * 2;
}

export function formatBytes(bytes: number, decimals = 1): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const k = 1024;
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(k)));
  const value = bytes / Math.pow(k, i);
  const precision = i === 1 && value >= 100 ? 0 : decimals;
  return `${value.toFixed(precision)} ${units[i]}`;
}

export function calculateUsagePercent(usedBytes: number, quotaBytes: number): number {
  if (!Number.isFinite(usedBytes) || !Number.isFinite(quotaBytes) || quotaBytes <= 0 || usedBytes <= 0) {
    return 0;
  }
  const pct = (usedBytes / quotaBytes) * 100;
  return Math.min(100, Math.max(0, Number(pct.toFixed(2))));
}

export function categorizeStorageKey(key: string): StorageCategoryKey {
  if (key === 'tex_erp_model_images') {
    return 'images';
  }
  if (
    key.startsWith('tex_erp_factory_') ||
    key.startsWith('tex_erp_order') ||
    key.startsWith('tex_erp_stage_sheet') ||
    key.startsWith('tex_erp_linked_google')
  ) {
    return 'orders';
  }
  if (
    key.startsWith('tex_erp_nakladnoy_') ||
    key.startsWith('tex_erp_warehouse_') ||
    key.startsWith('tex_erp_hangtag_') ||
    key.startsWith('tex_erp_printer_')
  ) {
    return 'warehouseAndWaybills';
  }
  if (
    key.startsWith('chust_erp_') ||
    key.startsWith('shogirt_') ||
    key.startsWith('tex_erp_home_') ||
    key.startsWith('tex_erp_')
  ) {
    return 'usersAndSystem';
  }
  return 'other';
}

export function measureLocalStorageFromEntries(
  entries: Array<[string, string]>,
  quotaBytes: number = LOCAL_STORAGE_DEFAULT_QUOTA_BYTES
): LocalStorageMeasurement {
  const buckets: Record<StorageCategoryKey, StorageCategoryStats> = {
    orders: { key: 'orders', bytes: 0, keysCount: 0 },
    images: { key: 'images', bytes: 0, keysCount: 0 },
    warehouseAndWaybills: { key: 'warehouseAndWaybills', bytes: 0, keysCount: 0 },
    usersAndSystem: { key: 'usersAndSystem', bytes: 0, keysCount: 0 },
    other: { key: 'other', bytes: 0, keysCount: 0 },
  };

  let totalBytes = 0;
  for (const [key, value] of entries) {
    const entryBytes = utf8ByteLength(key) + utf8ByteLength(value);
    totalBytes += entryBytes;
    const category = categorizeStorageKey(key);
    buckets[category].bytes += entryBytes;
    buckets[category].keysCount += 1;
  }

  return {
    totalBytes,
    quotaBytes,
    percentUsed: calculateUsagePercent(totalBytes, quotaBytes),
    keysCount: entries.length,
    categories: Object.values(buckets).sort((a, b) => b.bytes - a.bytes),
  };
}

export function measureLocalStorageStats(
  quotaBytes: number = LOCAL_STORAGE_DEFAULT_QUOTA_BYTES
): LocalStorageMeasurement {
  if (typeof localStorage === 'undefined') {
    return measureLocalStorageFromEntries([], quotaBytes);
  }
  const entries: Array<[string, string]> = [];
  try {
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (key !== null) {
        const val = localStorage.getItem(key) || '';
        entries.push([key, val]);
      }
    }
  } catch {
    // ignore storage access issues
  }
  return measureLocalStorageFromEntries(entries, quotaBytes);
}

export async function measureBrowserStorageQuota(): Promise<BrowserOriginQuotaMeasurement> {
  if (
    typeof navigator === 'undefined' ||
    !navigator.storage ||
    typeof navigator.storage.estimate !== 'function'
  ) {
    return {
      supported: false,
      usageBytes: 0,
      quotaBytes: 0,
      percentUsed: 0,
      indexedDbBytes: null,
    };
  }

  try {
    const estimate = (await navigator.storage.estimate()) as StorageEstimate & {
      usageDetails?: { indexedDB?: number };
    };
    const usageBytes = Number(estimate.usage) || 0;
    const quotaBytes = Number(estimate.quota) || 0;
    const indexedDbBytes =
      estimate.usageDetails && typeof estimate.usageDetails.indexedDB === 'number'
        ? estimate.usageDetails.indexedDB
        : null;

    return {
      supported: true,
      usageBytes,
      quotaBytes,
      percentUsed: calculateUsagePercent(usageBytes, quotaBytes),
      indexedDbBytes,
    };
  } catch {
    return {
      supported: false,
      usageBytes: 0,
      quotaBytes: 0,
      percentUsed: 0,
      indexedDbBytes: null,
    };
  }
}
