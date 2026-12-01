import { describe, expect, it } from 'vitest';
import { runDeterministicErpAudit } from './erpDataAudit';
import { FactoryLedgerRow, OrderSizeMatrix } from './ordersSizeStore';
import { PackingListRow } from './nakladnoyStore';
import { SkladRow, OptionRow } from '../warehouse-audit/types';

function makeLedgerRow(overrides: Partial<FactoryLedgerRow> = {}): FactoryLedgerRow {
  return {
    id: 'row-1',
    brand: 'Texnoavia',
    orderNo: 'MOS-545.4',
    model: 'SM-OW-1111',
    color: 'Белый',
    qtyOrder: 100,
    qtyCut: 100,
    qtyDistribution: 100,
    qtySewing: 80,
    qtyPackaging: 80,
    qtyDefect: 5,
    qtyTotalPack: 85,
    difference: 15,
    qtyShipped: 50,
    qtyStock: 30,
    percent: 85,
    month: 'Ноябрь 2026',
    notes: '',
    ...overrides,
  };
}

describe('runDeterministicErpAudit', () => {
  it('detects clean consistent data without critical findings', () => {
    const row = makeLedgerRow();
    const matrix: OrderSizeMatrix = {
      rowId: row.id,
      presetId: 'alpha_xs_3xl',
      sizes: ['M', 'L'],
      values: {
        M: { order: 60, cut: 60, dist: 60, sew: 50, pack: 50 },
        L: { order: 40, cut: 40, dist: 40, sew: 30, pack: 30 },
      },
      defect: 5,
    };

    const report = runDeterministicErpAudit(
      {
        orders: [],
        ledgerRows: [row],
        sizeMatrices: { [row.id]: matrix },
        packingRows: [],
        waybills: [],
        skladRows: [],
        optionRows: [],
        inventory: [],
        boxes: [],
        defects: [],
        printTasks: [],
        customers: [],
        users: [
          {
            id: 'u1',
            username: 'owner',
            fullName: 'Owner',
            role: 'super_admin',
            phone: '+998901112233',
            activeStatus: true,
            pin: '1108',
          },
        ],
        auditLogs: [],
      },
      'uz'
    );

    expect(report.summaryStats.distinctOrdersCount).toBe(1);
    expect(report.findings.filter(f => f.severity === 'critical')).toHaveLength(0);
    expect(report.compactSnapshot.topOrdersSummary).toHaveLength(1);
  });

  it('flags stage overflow, shipped > packaging, matrix mismatch, and duplicate rows', () => {
    const rowA = makeLedgerRow({
      id: 'r1',
      qtyOrder: 100,
      qtyCut: 130,
      qtyDistribution: 100,
      qtyPackaging: 95,
      qtyDefect: 10, // 95 + 10 = 105 > 100
      qtyShipped: 110, // 110 > 95
    });
    const rowB = makeLedgerRow({ id: 'r2', qtyPackaging: 20, qtyDefect: 0, qtyShipped: 0 });
    const badMatrix: OrderSizeMatrix = {
      rowId: 'r1',
      presetId: 'alpha_xs_3xl',
      sizes: ['M'],
      values: { M: { order: 50, cut: 50, dist: 50, sew: 40, pack: 40 } },
      defect: 10,
    };

    const report = runDeterministicErpAudit(
      {
        orders: [],
        ledgerRows: [rowA, rowB],
        sizeMatrices: { r1: badMatrix },
        packingRows: [],
        waybills: [],
        skladRows: [],
        optionRows: [],
        inventory: [],
        boxes: [],
        defects: [],
        printTasks: [],
        customers: [],
        users: [],
        auditLogs: [],
      },
      'uz'
    );

    const titles = report.findings.map(f => f.title);
    expect(titles.some(t => t.includes('Qadoqlash + Brak'))).toBe(true);
    expect(titles.some(t => t.includes('Otgruzka qadoqlangan'))).toBe(true);
    expect(titles.some(t => t.includes("O'lcham matritsasi"))).toBe(true);
    expect(titles.some(t => t.includes('Takrorlangan'))).toBe(true);
  });

  it('flags blocked packing rows, duplicate QR codes, low/negative inventory, warehouse audit errors, and duplicate PINs', () => {
    const row = makeLedgerRow({
      qtyDistribution: 50,
      qtyPackaging: 45,
      qtyDefect: 0,
    });
    const packingRows: PackingListRow[] = [
      {
        id: 'p1',
        bagUid: 'bag-1',
        qrCode: 'CT-10001-AAA',
        taraNo: '1',
        orderNo: 'MOS-545.4',
        model: 'SM-OW-1111',
        productName: 'Фуфайка',
        color: 'Белый',
        qty: 10, // 45 + 10 = 55 > 50 -> blocked
        weightKg: '',
        selectedForShipment: true,
        shipmentNo: '',
        createdAt: '2026-11-30',
      },
      {
        id: 'p2',
        bagUid: 'bag-2',
        qrCode: 'CT-10001-AAA', // duplicate QR on different bagUid
        taraNo: '2',
        orderNo: 'MOS-545.4',
        model: 'SM-OW-1111',
        productName: 'Фуфайка',
        color: 'Белый',
        qty: 2,
        weightKg: 14,
        selectedForShipment: false,
        shipmentNo: '',
        createdAt: '2026-11-30',
      },
    ];

    const optionRows: OptionRow[] = [
      {
        id: 'opt-1',
        updatedAt: 1,
        Заказ: 'MOS-545.4',
        Этикетка: 'ET',
        Модель: 'SM-OW-1111',
        Наименование: 'Футболка',
        Описание: '',
        Группа: '',
        Документ: '',
        Цвет: 'Белый',
        'Кол.кор.': '',
        Фабрика: '',
        Упаковка: '',
        'Цвет бирки': '',
        Надпись: '',
        Примечание: '',
      },
    ];

    const skladRows: SkladRow[] = [
      {
        id: 'sk-1',
        updatedAt: 1,
        Выд: 'Да',
        '№ тары': '1',
        Сорт: '1-сорт',
        Заказ: 'MOS-545.4',
        Этикетка: 'ET',
        Модель: 'SM-OW-1111 ', // trailing space + wrong date
        Наименование: 'Футболка',
        Описание: '',
        Группа: '',
        Документ: '',
        Цвет: 'Белый',
        '2XS': '',
        XS: '',
        S: '',
        M: '',
        L: '',
        XL: '',
        '2XL': '',
        '3XL': '',
        '4XL': '',
        '5XL': '',
        '6XL': '',
        '7XL': '',
        '8XL': '',
        '9XL': '',
        '10XL': '',
        '11XL': '',
        '12XL': '',
        Всего: '10',
        'Кол.кор.': '',
        Фабрика: '',
        Упаковка: '',
        'Куб.м.': '',
        'Цвет бирки': '',
        Надпись: '',
        'Вес нетто': '',
        'Вес брутто': '',
        'Дата упак.': 'bad-date',
        'Дата склад.': 'bad-date',
        '№ отгруз.': '',
        Примечание: '',
      },
    ];

    const report = runDeterministicErpAudit(
      {
        orders: [],
        ledgerRows: [row],
        sizeMatrices: {},
        packingRows,
        waybills: [],
        skladRows,
        optionRows,
        warehouseExpectedDate: '29.11.2026',
        inventory: [
          {
            id: 'inv-1',
            name: 'Suprem 160g',
            category: 'fabric',
            quantity: -5,
            unit: 'kg',
            minThreshold: 50,
          },
        ],
        boxes: [],
        defects: [],
        printTasks: [],
        customers: [],
        users: [
          {
            id: 'u1',
            username: 'a',
            fullName: 'User A',
            role: 'admin',
            phone: '1',
            activeStatus: true,
            pin: '1234',
          },
          {
            id: 'u2',
            username: 'b',
            fullName: 'User B',
            role: 'bichuvchi',
            phone: '2',
            activeStatus: true,
            pin: '1234',
          },
        ],
        auditLogs: [],
      },
      'ru'
    );

    expect(report.summaryStats.blockedPackingCount).toBe(2);
    expect(report.summaryStats.warehouseAuditErrorRows).toBe(1);
    expect(report.summaryStats.lowStockCount).toBe(1);
    expect(report.findings.some(f => f.module === 'nakladnoy' && f.severity === 'critical')).toBe(true);
    expect(report.findings.some(f => f.module === 'warehouse_audit' && f.severity === 'critical')).toBe(true);
    expect(report.findings.some(f => f.module === 'inventory' && f.severity === 'critical')).toBe(true);
    expect(report.findings.some(f => f.module === 'users' && f.severity === 'critical')).toBe(true);
  });
});
