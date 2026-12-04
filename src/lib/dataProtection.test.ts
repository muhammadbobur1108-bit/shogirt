import { describe, expect, it } from 'vitest';
import {
  analyzeSnapshotOverwriteRisk,
  countSnapshotRecords,
  mergeErpSnapshots,
  parseErpBackupJson,
} from './dataProtection';
import { ErpSyncSnapshot } from './offlineSyncQueue';

function createBaseSnapshot(overrides: Partial<ErpSyncSnapshot> = {}): ErpSyncSnapshot {
  return {
    capturedAt: '2026-12-04T00:00:00.000Z',
    appVersion: '1.2.0',
    ledgerRows: [],
    sizeMatrices: {},
    months: ['Декабрь 2026'],
    brands: ['Texnoavia'],
    packingRows: [],
    waybills: [],
    warehouseBoxes: [],
    users: [{ id: 'usr-owner', username: 'admin', fullName: 'Admin', role: 'super_admin' }],
    homeConfig: null,
    ...overrides,
  };
}

describe('dataProtection', () => {
  it('merges incoming orders with existing local orders without deleting local data', () => {
    const local = createBaseSnapshot({
      ledgerRows: [
        {
          id: 'row-real-1',
          brand: 'Texnoavia',
          orderNo: 'REAL-100',
          model: 'M-1',
          color: 'Белый',
          qtyOrder: 500,
          qtyCut: 500,
          qtyDistribution: 500,
          qtySewing: 500,
          qtyPackaging: 480,
          qtyDefect: 10,
          qtyTotalPack: 490,
          difference: 10,
          qtyShipped: 0,
          qtyStock: 480,
          percent: 98,
          month: 'Декабрь 2026',
          notes: 'Real user order',
        },
      ],
      packingRows: [{ id: 'pkg-1', qrCode: 'CT-10001-AAAA', qty: 40 }],
    });

    const incoming: Partial<ErpSyncSnapshot> = {
      ledgerRows: [
        {
          id: 'row-new-2',
          brand: 'Stark Cotton',
          orderNo: 'NEW-200',
          model: 'M-2',
          color: 'Черный',
          qtyOrder: 300,
          qtyCut: 0,
          qtyDistribution: 0,
          qtySewing: 0,
          qtyPackaging: 0,
          qtyDefect: 0,
          qtyTotalPack: 0,
          difference: 0,
          qtyShipped: 0,
          qtyStock: 0,
          percent: 0,
          month: 'Январь 2027',
          notes: '',
        },
      ],
      packingRows: [{ id: 'pkg-2', qrCode: 'CT-10002-BBBB', qty: 25 }],
      nakladnoyQrCounter: '10025',
    };

    const merged = mergeErpSnapshots(local, incoming);
    expect(merged.ledgerRows).toHaveLength(2);
    expect(merged.ledgerRows.map((r: any) => r.orderNo)).toEqual(['REAL-100', 'NEW-200']);
    expect(merged.packingRows).toHaveLength(2);
    expect(merged.nakladnoyQrCounter).toBe('10025');
    expect(merged.months).toContain('Декабрь 2026');
  });

  it('flags overwrite risk when incoming snapshot is empty or contains sample orders over populated local state', () => {
    const local = createBaseSnapshot({
      ledgerRows: [
        { id: 'real-1', orderNo: 'USR-777' },
        { id: 'real-2', orderNo: 'USR-778' },
      ],
    });

    const emptyIncoming: Partial<ErpSyncSnapshot> = {
      ledgerRows: [],
      packingRows: [],
    };
    const riskEmpty = analyzeSnapshotOverwriteRisk(local, emptyIncoming);
    expect(riskEmpty.isIncomingEmpty).toBe(true);
    expect(riskEmpty.requiresConfirmation).toBe(true);
    expect(riskEmpty.missingLocalOrderCount).toBe(2);

    const sampleIncoming: Partial<ErpSyncSnapshot> = {
      ledgerRows: [
        { id: 'smp-1', orderNo: 'MOS-2610.01' },
        { id: 'smp-2', orderNo: 'TM-2609.55' },
      ],
    };
    const riskSample = analyzeSnapshotOverwriteRisk(local, sampleIncoming);
    expect(riskSample.containsSampleOrderCodes).toBe(true);
    expect(riskSample.requiresConfirmation).toBe(true);
  });

  it('parses lossless full backup JSON and counts records accurately', () => {
    const snapshot = createBaseSnapshot({
      ledgerRows: [{ id: 'ord-1', orderNo: 'Z-01' }],
      warehouseBoxes: [{ id: 'box-1' }],
      warehouseAudit: {
        sklad: [{ id: 'sk-1' }, { id: 'sk-2' }],
        options: [{ id: 'op-1' }],
      },
    });
    const raw = JSON.stringify({
      appName: 'Shogirt ERP',
      exportType: 'full_system_backup',
      exportedAt: '2026-12-04T01:00:00.000Z',
      rawSnapshot: snapshot,
    });

    const parsed = parseErpBackupJson(raw);
    expect(parsed.formatLabel).toContain('Lossless');
    expect(parsed.counts.orders).toBe(1);
    expect(parsed.counts.warehouseBoxes).toBe(1);
    expect(parsed.counts.auditSklad).toBe(2);
    expect(countSnapshotRecords(parsed.snapshot).auditOptions).toBe(1);
  });
});
