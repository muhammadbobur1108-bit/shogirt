import { describe, expect, it } from 'vitest';
import {
  LOCAL_STORAGE_DEFAULT_QUOTA_BYTES,
  calculateUsagePercent,
  categorizeStorageKey,
  formatBytes,
  measureLocalStorageFromEntries,
} from './storageStats';

describe('storageStats', () => {
  it('formats byte sizes cleanly into B, KB, MB, GB', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(250 * 1024)).toBe('250 KB');
    expect(formatBytes(5.25 * 1024 * 1024, 2)).toBe('5.25 MB');
    expect(formatBytes(8 * 1024 * 1024 * 1024, 1)).toBe('8.0 GB');
  });

  it('calculates clamped usage percentages safely', () => {
    expect(calculateUsagePercent(0, 500)).toBe(0);
    expect(calculateUsagePercent(250, 0)).toBe(0);
    expect(calculateUsagePercent(250, 1000)).toBe(25);
    expect(calculateUsagePercent(1500, 1000)).toBe(100);
  });

  it('categorizes ERP localStorage keys accurately and sums bytes', () => {
    const entries: Array<[string, string]> = [
      ['tex_erp_factory_ledger_rows', '[{"id":1}]'],
      ['tex_erp_order_size_matrices', '{"XS":10}'],
      ['tex_erp_model_images', 'data:image/png;base64,AAAA'],
      ['tex_erp_nakladnoy_waybills_v2', '[]'],
      ['chust_erp_users', '[{"id":"usr-1"}]'],
      ['misc_flag', '1'],
    ];

    const res = measureLocalStorageFromEntries(entries, LOCAL_STORAGE_DEFAULT_QUOTA_BYTES);

    expect(res.keysCount).toBe(6);
    expect(res.totalBytes).toBeGreaterThan(0);

    const byKey = Object.fromEntries(res.categories.map((c) => [c.key, c]));
    expect(byKey.orders.keysCount).toBe(2);
    expect(byKey.images.keysCount).toBe(1);
    expect(byKey.warehouseAndWaybills.keysCount).toBe(1);
    expect(byKey.usersAndSystem.keysCount).toBe(1);
    expect(byKey.other.keysCount).toBe(1);

    const categorySum = res.categories.reduce((acc, c) => acc + c.bytes, 0);
    expect(categorySum).toBe(res.totalBytes);
    expect(categorizeStorageKey('tex_erp_model_images')).toBe('images');
    expect(categorizeStorageKey('tex_erp_hangtag_templates')).toBe('warehouseAndWaybills');
  });
});
