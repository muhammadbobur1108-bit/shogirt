import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  buildFormalReportConfirmationPreview,
  buildOrderProductionReportModel,
  createFormalOrderProductionGoogleDoc,
  getReportOrderChoices,
} from './orderDocReport';
import { FactoryLedgerRow, OrderSizeMatrix } from './ordersSizeStore';
import { Order } from '../types';

const sampleRows: FactoryLedgerRow[] = [
  {
    id: 'row-1',
    brand: 'Texnoavia',
    orderNo: 'MOS-539.7.1',
    model: 'SM-OW-1111',
    color: 'Т.синий',
    colorCode: 'TQ-C001',
    rost: '170-176',
    qtyOrder: 500,
    qtyCut: 500,
    qtyDistribution: 480,
    qtySewing: 460,
    qtyPackaging: 450,
    qtyDefect: 10,
    qtyTotalPack: 460,
    difference: 20,
    qtyShipped: 200,
    qtyStock: 250,
    percent: 96,
    month: 'Ноябрь 2026',
    notes: 'Основная партия',
  },
  {
    id: 'row-2',
    brand: 'Texnoavia',
    orderNo: 'mos-539.7.1',
    model: 'SM-OW-1111',
    color: 'Черный',
    colorCode: 'TQ-C002',
    rost: '182-188',
    qtyOrder: 300,
    qtyCut: 300,
    qtyDistribution: 300,
    qtySewing: 280,
    qtyPackaging: 0,
    qtyDefect: 0,
    qtyTotalPack: 0,
    difference: 300,
    qtyShipped: 0,
    qtyStock: 0,
    percent: 0,
    month: 'Ноябрь 2026',
    notes: 'Вторая партия',
  },
];

const sampleMatrices: Record<string, OrderSizeMatrix> = {
  'row-1': {
    rowId: 'row-1',
    presetId: 'alpha_xs_3xl',
    sizes: ['S', 'M', 'L', 'XL'],
    values: {
      S: { order: 100, cut: 100, dist: 95, sew: 90, pack: 90 },
      M: { order: 200, cut: 200, dist: 195, sew: 190, pack: 185 },
      L: { order: 150, cut: 150, dist: 145, sew: 140, pack: 135 },
      XL: { order: 50, cut: 50, dist: 45, sew: 40, pack: 40 },
    },
    defect: 10,
  },
  'row-2': {
    rowId: 'row-2',
    presetId: 'alpha_xs_3xl',
    sizes: ['M', 'L'],
    values: {
      M: { order: 150, cut: 150, dist: 150, sew: 140, pack: 0 },
      L: { order: 150, cut: 150, dist: 150, sew: 140, pack: 0 },
    },
    defect: 0,
  },
};

const fallbackOrder: Order = {
  id: 'ord-solo',
  orderNumber: 'ST-900',
  mosCode: 'ST-900',
  modelCode: 'JK-220',
  brandName: 'Stark Cotton',
  customerName: 'Stark Client',
  customerPhone: '',
  productType: 'Куртка',
  fabricType: 'Хлопок',
  color: 'Хаки',
  colorCode: 'HK-01',
  sizes: { M: 40, L: 60 },
  raskroySizes: { M: 40, L: 60 },
  razdachaSizes: { M: 40, L: 60 },
  poshivSizes: { M: 35, L: 50 },
  upakovkaSizes: { M: 20, L: 30 },
  totalQuantity: 100,
  priority: 'normal',
  qtyOrder: 100,
  qtyCut: 100,
  qtyPotok: 100,
  qtyPackaging: 50,
  qtyDefect: 2,
  qtyRemaining: 50,
  createdAt: '2026-11-20',
  deadline: 'Декабрь 2026',
  status: 'qadoqlash',
  notes: 'Urgent batch',
  productionLogs: [],
};

describe('orderDocReport', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('aggregates multi-color ledger rows and size matrices for an order', () => {
    const model = buildOrderProductionReportModel(
      'MOS-539.7.1',
      [],
      sampleRows,
      sampleMatrices,
      'uz',
      new Date('2026-11-25T10:00:00Z')
    );

    expect(model).not.toBeNull();
    expect(model!.orderNo).toBe('MOS-539.7.1');
    expect(model!.brand).toBe('Texnoavia');
    expect(model!.model).toBe('SM-OW-1111');
    expect(model!.variants).toHaveLength(2);
    expect(model!.totals.qtyOrder).toBe(800);
    expect(model!.totals.qtyCut).toBe(800);
    expect(model!.totals.qtyDistribution).toBe(780);
    expect(model!.totals.qtySewing).toBe(740);
    expect(model!.totals.qtyPackaging).toBe(450);
    expect(model!.totals.qtyDefect).toBe(10);
    expect(model!.totals.qtyShipped).toBe(200);
    expect(model!.totals.qtyStock).toBe(250);
    expect(model!.status).toBe('qadoqlash');

    expect(model!.sizeMatrices).toHaveLength(2);
    expect(model!.sizeMatrices[0].sizes).toEqual(['S', 'M', 'L', 'XL']);
    const packStage = model!.sizeMatrices[0].stages.find((s) => s.key === 'pack');
    expect(packStage?.total).toBe(450);
    expect(packStage?.bySize.M).toBe(185);
  });

  it('deduplicates choices across ledger rows and fallback orders', () => {
    const choices = getReportOrderChoices([fallbackOrder], sampleRows);
    expect(choices).toHaveLength(2);
    expect(choices.map((c) => c.orderNo)).toEqual(['MOS-539.7.1', 'ST-900']);
    expect(choices[0].variantCount).toBe(2);
    expect(choices[0].qtyOrder).toBe(800);
  });

  it('builds a fallback model directly from standalone Order objects', () => {
    const model = buildOrderProductionReportModel(
      'ST-900',
      [fallbackOrder],
      [],
      {},
      'ru',
      new Date('2026-11-25T10:00:00Z')
    );

    expect(model).not.toBeNull();
    expect(model!.brand).toBe('Stark Cotton');
    expect(model!.sizeMatrices).toHaveLength(1);
    expect(model!.sizeMatrices[0].sizes).toEqual(['M', 'L']);
    expect(model!.sizeMatrices[0].stages.find((s) => s.key === 'pack')?.total).toBe(50);

    const preview = buildFormalReportConfirmationPreview(model!, 'ru');
    expect(preview).toContain('ST-900');
    expect(preview).toContain('Stark Cotton');
  });

  it('creates and formats a Google Doc report with descending cell insertions', async () => {
    const model = buildOrderProductionReportModel(
      'MOS-539.7.1',
      [],
      sampleRows,
      sampleMatrices,
      'uz',
      new Date('2026-11-25T10:00:00Z')
    )!;

    const batchPayloads: any[] = [];
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === 'https://docs.googleapis.com/v1/documents' && init?.method === 'POST') {
        return new Response(
          JSON.stringify({ documentId: 'doc-123', title: model.documentTitle }),
          { status: 200 }
        );
      }
      if (url.endsWith(':batchUpdate')) {
        batchPayloads.push(JSON.parse(String(init?.body || '{}')));
        return new Response(JSON.stringify({ documentId: 'doc-123' }), { status: 200 });
      }
      if (url.endsWith('/doc-123')) {
        // Return realistic skeleton on first GET and styled doc afterward
        const skeletonBody = [
          {
            startIndex: 1,
            endIndex: 40,
            paragraph: {
              elements: [{ textRun: { content: 'TEX ERP — ISHLAB CHIQARISH HISOBOTI\n' } }],
            },
          },
          // Minimal table skeletons matching first two tables
          {
            startIndex: 50,
            endIndex: 100,
            table: {
              tableRows: [
                {
                  tableCells: [
                    { content: [{ startIndex: 52, endIndex: 53, paragraph: { elements: [] } }] },
                    { content: [{ startIndex: 55, endIndex: 56, paragraph: { elements: [] } }] },
                  ],
                },
              ],
            },
          },
        ];
        return new Response(
          JSON.stringify({
            documentId: 'doc-123',
            title: model.documentTitle,
            body: { content: skeletonBody },
          }),
          { status: 200 }
        );
      }
      return new Response('{}', { status: 200 });
    });

    vi.stubGlobal('fetch', fetchMock);

    const res = await createFormalOrderProductionGoogleDoc('token-abc', model, 'uz');
    expect(res.docUrl).toBe('https://docs.google.com/document/d/doc-123/edit');
    expect(batchPayloads.length).toBeGreaterThanOrEqual(2);

    // Verify descending index sort in cell insertion batch
    const cellBatch = batchPayloads[1].requests;
    const indices = cellBatch.map((r: any) => r.insertText.location.index);
    for (let i = 1; i < indices.length; i++) {
      expect(indices[i - 1]).toBeGreaterThanOrEqual(indices[i]);
    }
  });
});
