import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  googleDocsService,
  previewOrderProductionReport,
  generateProductionReportFromOrder,
  getGoogleDocWebUrl,
  WorkspaceApiError,
} from './googleDocsService';
import { FactoryLedgerRow, OrderSizeMatrix } from '../lib/ordersSizeStore';
import { Order } from '../types';

const rows: FactoryLedgerRow[] = [
  {
    id: 'r-101',
    brand: 'Stark Cotton',
    orderNo: 'MOS-700',
    model: 'HD-404',
    color: 'Белый',
    colorCode: 'WHT-01',
    rost: '170-176',
    qtyOrder: 200,
    qtyCut: 200,
    qtyDistribution: 180,
    qtySewing: 150,
    qtyPackaging: 120,
    qtyDefect: 5,
    qtyTotalPack: 125,
    difference: 55,
    qtyShipped: 40,
    qtyStock: 80,
    percent: 69,
    month: 'Ноябрь 2026',
    notes: 'Export lot',
  },
];

const matrices: Record<string, OrderSizeMatrix> = {
  'r-101': {
    rowId: 'r-101',
    presetId: 'alpha_xs_3xl',
    sizes: ['M', 'L', 'XL'],
    values: {
      M: { order: 60, cut: 60, dist: 50, sew: 40, pack: 35 },
      L: { order: 80, cut: 80, dist: 75, sew: 65, pack: 50 },
      XL: { order: 60, cut: 60, dist: 55, sew: 45, pack: 35 },
    },
    defect: 5,
  },
};

const emptyOrders: Order[] = [];

describe('googleDocsService', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('builds preview model with custom title override and order details', () => {
    const model = previewOrderProductionReport({
      orderNoOrId: 'MOS-700',
      orders: emptyOrders,
      ledgerRows: rows,
      sizeMatrices: matrices,
      lang: 'uz',
      customTitle: 'Custom MOS-700 Executive Report',
    });

    expect(model).not.toBeNull();
    expect(model!.documentTitle).toBe('Custom MOS-700 Executive Report');
    expect(model!.orderNo).toBe('MOS-700');
    expect(model!.brand).toBe('Stark Cotton');
    expect(model!.sizeMatrices).toHaveLength(1);
    expect(model!.sizeMatrices[0].sizes).toEqual(['M', 'L', 'XL']);
  });

  it('rejects empty access token or missing order cleanly', async () => {
    await expect(
      generateProductionReportFromOrder('', {
        orderNoOrId: 'MOS-700',
        orders: emptyOrders,
        ledgerRows: rows,
        sizeMatrices: matrices,
        lang: 'uz',
      })
    ).rejects.toBeInstanceOf(WorkspaceApiError);

    await expect(
      generateProductionReportFromOrder('token-xyz', {
        orderNoOrId: 'NON-EXISTENT',
        orders: emptyOrders,
        ledgerRows: rows,
        sizeMatrices: matrices,
        lang: 'ru',
      })
    ).rejects.toMatchObject({ status: 404 });
  });

  it('generates a formal Google Doc and returns summary, url, and model', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === 'https://docs.googleapis.com/v1/documents' && init?.method === 'POST') {
        return new Response(
          JSON.stringify({ documentId: 'doc-700', title: 'MOS-700 Report' }),
          { status: 200 }
        );
      }
      if (url.endsWith(':batchUpdate')) {
        return new Response(JSON.stringify({ documentId: 'doc-700' }), { status: 200 });
      }
      if (url.endsWith('/doc-700')) {
        return new Response(
          JSON.stringify({
            documentId: 'doc-700',
            title: 'MOS-700 Report',
            body: { content: [] },
          }),
          { status: 200 }
        );
      }
      return new Response('{}', { status: 200 });
    });

    vi.stubGlobal('fetch', fetchMock);

    const result = await googleDocsService.generateProductionReportFromOrder('token-xyz', {
      orderNoOrId: 'MOS-700',
      orders: emptyOrders,
      ledgerRows: rows,
      sizeMatrices: matrices,
      lang: 'ru',
      customTitle: 'MOS-700 Report',
    });

    expect(result.document.documentId).toBe('doc-700');
    expect(result.summary).toEqual({
      id: 'doc-700',
      name: 'MOS-700 Report',
      webViewLink: getGoogleDocWebUrl('doc-700'),
    });
    expect(result.model.orderNo).toBe('MOS-700');
    expect(fetchMock).toHaveBeenCalled();
  });
});
