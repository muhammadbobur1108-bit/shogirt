import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  TEX_SHEETS_SYNCED_EVENT,
  analyzeSheetHeaders,
  buildErpSheetExportMatrix,
  buildFiveStageExcelExportMatrix,
  detectStageFromTabTitle,
  extractSpreadsheetId,
  importSheetRowsIntoErpStore,
  isCsvSourceUrl,
  loadCreatedSpreadsheetIds,
  loadStageSheetBindings,
  parseCsvTextToGrid,
  parseSheetRowsToErpOrders,
  pullAndSyncFromGoogleSheets,
  registerCreatedSpreadsheetId,
  saveStageSheetBindings,
  syncAllConfiguredStageSheets,
  unregisterDeletedSpreadsheetIds,
} from './googleSheetsService';
import {
  FactoryLedgerRow,
  STORAGE_MATRICES_KEY,
  STORAGE_ROWS_KEY,
  TEX_ORDERS_DRAFT_UPDATED_EVENT,
  TEX_ORDERS_UPDATED_EVENT,
  loadOrdersDraft,
} from '../lib/ordersSizeStore';

function installMockStorage() {
  const store = new Map<string, string>();
  const mockLocalStorage = {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => {
      store.set(k, String(v));
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
  };
  vi.stubGlobal('localStorage', mockLocalStorage);
  return store;
}

describe('googleSheetsService', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('extracts spreadsheet ID from full Google Sheets URLs and raw IDs', () => {
    expect(
      extractSpreadsheetId(
        'https://docs.google.com/spreadsheets/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms/edit#gid=0'
      )
    ).toBe('1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms');
    expect(extractSpreadsheetId('1AbC_Def-98765')).toBe('1AbC_Def-98765');
  });

  it('auto-detects header row, Uzbek/Russian columns, and apparel size columns', () => {
    const sheetValues = [
      ['Tex ERP Buyurtmalar jadvali'],
      ['Oy', 'Brend', 'Zakaz№', 'Model', 'Rang', 'Tikuv', 'Qadoq', 'S', 'M', 'L'],
      ['Ноябрь 2026', 'Texnoavia', 'MOS-800', 'Polo Shirt', 'Черный', 120, 80, 30, 50, 40],
    ];

    const analysis = analyzeSheetHeaders(sheetValues);
    expect(analysis.headerRowIndex).toBe(1);
    expect(analysis.mapping.month).toBe(0);
    expect(analysis.mapping.brand).toBe(1);
    expect(analysis.mapping.orderNo).toBe(2);
    expect(analysis.mapping.model).toBe(3);
    expect(analysis.mapping.color).toBe(4);
    expect(analysis.mapping.qtySewing).toBe(5);
    expect(analysis.mapping.qtyPackaging).toBe(6);
    expect(analysis.sizeColumns.map((s) => s.sizeLabel)).toEqual(['S', 'M', 'L']);
  });

  it('parses rows, computes totals from size columns, detects updates, and skips summary rows', () => {
    const existingRows: FactoryLedgerRow[] = [
      {
        id: 'existing-row-1',
        brand: 'Texnoavia',
        orderNo: 'MOS-800',
        model: 'Polo Shirt',
        color: 'Черный',
        colorCode: '',
        rost: '',
        qtyOrder: 100,
        qtyCut: 100,
        qtyDistribution: 100,
        qtySewing: 50,
        qtyPackaging: 0,
        qtyDefect: 0,
        qtyTotalPack: 0,
        difference: 100,
        qtyShipped: 0,
        qtyStock: 0,
        percent: 0,
        month: 'Ноябрь 2026',
        notes: '',
      },
    ];

    const values = [
      ['Месяц', 'Бренд', 'Заказ№', 'Модель', 'Цвет', 'Крой кол-во', 'Пошив кол-во', 'XS', 'S', 'M'],
      ['Ноябрь 2026', 'Texnoavia', 'MOS-800', 'Polo Shirt', 'Черный', 120, 90, 20, 50, 50],
      ['Ноябрь 2026', 'Stark Cotton', 'MOS-801', 'Hoodie', 'Белый', 200, 0, 50, 100, 50],
      ['Ноябрь 2026', 'Sab collection', '', 'Bad Row', 'Серый', 10, 0, 0, 0, 0],
      ['Итого', '', '', '', '', 320, 90, 70, 150, 100],
    ];

    const analysis = analyzeSheetHeaders(values);
    const parsed = parseSheetRowsToErpOrders({
      values,
      headerRowIndex: analysis.headerRowIndex,
      mapping: analysis.mapping,
      sizeColumns: analysis.sizeColumns,
      existingRows,
      lang: 'uz',
    });

    expect(parsed).toHaveLength(3); // summary "Итого" row excluded

    expect(parsed[0].action).toBe('update');
    expect(parsed[0].matchedExistingId).toBe('existing-row-1');
    expect(parsed[0].row.qtyOrder).toBe(120); // summed from XS+S+M when Заказ кол-во not specified
    expect(parsed[0].sizeValues).toEqual({ XS: 20, S: 50, M: 50 });

    expect(parsed[1].action).toBe('create');
    expect(parsed[1].row.orderNo).toBe('MOS-801');
    expect(parsed[1].row.qtyOrder).toBe(200);

    expect(parsed[2].action).toBe('invalid');
    expect(parsed[2].validationError).toBeTruthy();
  });

  it('builds a template export matrix with headers and sample row when ledger is empty', () => {
    const matrix = buildErpSheetExportMatrix([], 'uz', true);
    expect(matrix).toHaveLength(2);
    expect(matrix[0]).toContain('Zakaz№');
    expect(matrix[1][2]).toBe('MOS-701');
  });

  it('detects production stage keys from Uzbek and Russian Google Sheet tab names', () => {
    expect(detectStageFromTabTitle('ERP Umumiy')).toBe('all');
    expect(detectStageFromTabTitle('1_Buyurtma')).toBe('order');
    expect(detectStageFromTabTitle('1_Заказ')).toBe('order');
    expect(detectStageFromTabTitle('2_Bichuv')).toBe('cutting');
    expect(detectStageFromTabTitle('2_Крой')).toBe('cutting');
    expect(detectStageFromTabTitle('3_Taqsimot')).toBe('distribution');
    expect(detectStageFromTabTitle('4_Tikuv')).toBe('sewing');
    expect(detectStageFromTabTitle('4_Пошив')).toBe('sewing');
    expect(detectStageFromTabTitle('5_Qadoqlash')).toBe('packaging');
    expect(detectStageFromTabTitle('6_Brak')).toBe('defect');
    expect(detectStageFromTabTitle('7_Otgruzka')).toBe('shipped');
  });

  it('imports each production stage non-destructively and preserves earlier stage counts and size matrices', () => {
    const store = installMockStorage();
    vi.stubGlobal('window', { dispatchEvent: vi.fn() });
    vi.stubGlobal(
      'CustomEvent',
      class {
        type: string;
        constructor(type: string) {
          this.type = type;
        }
      }
    );

    // Step 1: Import initial Order stage with S/M/L sizes
    const orderSheet = [
      ['Oy', 'Brend', 'Zakaz№', 'Model', 'Rang', 'S', 'M', 'L'],
      ['Ноябрь 2026', 'Texnoavia', 'MOS-901', 'Kurtka', 'Kok', 100, 150, 50],
    ];
    const orderAnalysis = analyzeSheetHeaders(orderSheet, undefined, 'order');
    const orderParsed = parseSheetRowsToErpOrders({
      values: orderSheet,
      headerRowIndex: orderAnalysis.headerRowIndex,
      mapping: orderAnalysis.mapping,
      sizeColumns: orderAnalysis.sizeColumns,
      existingRows: [],
      lang: 'uz',
      targetStage: 'order',
      mappedFields: orderAnalysis.mappedFields,
    });
    const orderSummary = importSheetRowsIntoErpStore(orderParsed, 'upsert', 'order');
    expect(orderSummary.createdCount).toBe(1);

    let savedRows: FactoryLedgerRow[] = JSON.parse(store.get(STORAGE_ROWS_KEY) || '[]');
    expect(savedRows[0].qtyOrder).toBe(300);

    // Step 2: Import Cutting (Bichuv) stage with per-size breakdown
    const cutSheet = [
      ['Zakaz№', 'Model', 'Rang', 'S', 'M', 'L'],
      ['MOS-901', 'Kurtka', 'Kok', 90, 140, 50],
    ];
    const cutAnalysis = analyzeSheetHeaders(cutSheet, undefined, 'cutting');
    const cutParsed = parseSheetRowsToErpOrders({
      values: cutSheet,
      headerRowIndex: cutAnalysis.headerRowIndex,
      mapping: cutAnalysis.mapping,
      sizeColumns: cutAnalysis.sizeColumns,
      existingRows: savedRows,
      lang: 'uz',
      targetStage: 'cutting',
      mappedFields: cutAnalysis.mappedFields,
    });
    importSheetRowsIntoErpStore(cutParsed, 'upsert', 'cutting');

    savedRows = JSON.parse(store.get(STORAGE_ROWS_KEY) || '[]');
    expect(savedRows[0].qtyOrder).toBe(300); // preserved!
    expect(savedRows[0].qtyCut).toBe(280);

    // Step 3: Import Sewing (Tikuv) stage with generic "Soni" column (no sizes)
    const sewSheet = [
      ['Zakaz№', 'Model', 'Rang', 'Soni'],
      ['MOS-901', 'Kurtka', 'Kok', 180],
    ];
    const sewAnalysis = analyzeSheetHeaders(sewSheet, undefined, 'sewing');
    expect(sewAnalysis.mapping.qtySewing).toBe(3);
    expect(sewAnalysis.mapping.qtyOrder).toBeUndefined();

    const sewParsed = parseSheetRowsToErpOrders({
      values: sewSheet,
      headerRowIndex: sewAnalysis.headerRowIndex,
      mapping: sewAnalysis.mapping,
      sizeColumns: sewAnalysis.sizeColumns,
      existingRows: savedRows,
      lang: 'uz',
      targetStage: 'sewing',
      mappedFields: sewAnalysis.mappedFields,
    });
    importSheetRowsIntoErpStore(sewParsed, 'upsert', 'sewing');

    savedRows = JSON.parse(store.get(STORAGE_ROWS_KEY) || '[]');
    const savedMatrices = JSON.parse(store.get(STORAGE_MATRICES_KEY) || '{}');
    expect(savedRows[0].qtyOrder).toBe(300);
    expect(savedRows[0].qtyCut).toBe(280);
    expect(savedRows[0].qtySewing).toBe(180);
    const rowMatrix = savedMatrices[savedRows[0].id];
    expect(
      rowMatrix.values.S.sew + rowMatrix.values.M.sew + rowMatrix.values.L.sew
    ).toBe(180);

    // Step 4: Import Defect & Shipped stages
    const defectSheet = [
      ['Zakaz№', 'Model', 'Rang', 'Brak'],
      ['MOS-901', 'Kurtka', 'Kok', 5],
    ];
    const defAnalysis = analyzeSheetHeaders(defectSheet, undefined, 'defect');
    const defParsed = parseSheetRowsToErpOrders({
      values: defectSheet,
      headerRowIndex: defAnalysis.headerRowIndex,
      mapping: defAnalysis.mapping,
      sizeColumns: [],
      existingRows: savedRows,
      lang: 'uz',
      targetStage: 'defect',
      mappedFields: defAnalysis.mappedFields,
    });
    importSheetRowsIntoErpStore(defParsed, 'upsert', 'defect');

    savedRows = JSON.parse(store.get(STORAGE_ROWS_KEY) || '[]');
    expect(savedRows[0].qtyDefect).toBe(5);
    expect(savedRows[0].qtySewing).toBe(180);
    expect(savedRows[0].qtyOrder).toBe(300);

    const stageExport = buildErpSheetExportMatrix(savedRows, 'uz', false, 'cutting', savedMatrices);
    expect(stageExport[0]).toContain('Bichuv (Kroy)');
    expect(stageExport[0]).toContain('S');
    expect(stageExport[1]).toContain(280);
  });

  it('tracks and cleans up ERP-created spreadsheet IDs in storage', () => {
    installMockStorage();
    registerCreatedSpreadsheetId('sheet-a');
    registerCreatedSpreadsheetId('sheet-b');
    registerCreatedSpreadsheetId('sheet-a');
    expect(loadCreatedSpreadsheetIds()).toEqual(['sheet-b', 'sheet-a']);

    unregisterDeletedSpreadsheetIds(['sheet-b']);
    expect(loadCreatedSpreadsheetIds()).toEqual(['sheet-a']);
  });

  it('automatically reads separate Google Sheets per stage and synchronizes matching ERP orders', async () => {
    const store = installMockStorage();
    const dispatchedEvents: string[] = [];
    vi.stubGlobal('window', {
      dispatchEvent: (ev: Event) => {
        dispatchedEvents.push(ev.type);
        return true;
      },
    });
    vi.stubGlobal(
      'CustomEvent',
      class {
        type: string;
        constructor(type: string) {
          this.type = type;
        }
      }
    );

    const csvByUrl: Record<string, string> = {
      'https://sheets.example/order.csv':
        'Oy,Brend,Zakaz№,Model,Rang,S,M,L\nДекабрь 2026,Texnoavia,MOS-500,Kurtka,Qora,100,200,100',
      'https://sheets.example/cutting.csv':
        'Zakaz№,Rang,S,M,L\nMOS-500,Qora,95,190,100',
      'https://sheets.example/sewing.csv':
        'Zakaz№,Soni\nMOS-500,260',
      'https://sheets.example/defect.csv':
        'Zakaz№,Brak\nMOS-500,4',
      'https://sheets.example/shipped.csv':
        'Zakaz№,Otgruzka\nMOS-500,150',
    };

    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (url: string) => ({
        ok: true,
        status: 200,
        statusText: 'OK',
        text: async () => csvByUrl[url] || '',
      }))
    );

    saveStageSheetBindings({
      order: {
        stage: 'order',
        enabled: true,
        sourceType: 'csv',
        csvUrl: 'https://sheets.example/order.csv',
        spreadsheetTitle: '1_Buyurtma',
      },
      cutting: {
        stage: 'cutting',
        enabled: true,
        sourceType: 'csv',
        csvUrl: 'https://sheets.example/cutting.csv',
        spreadsheetTitle: '2_Bichuv',
      },
      sewing: {
        stage: 'sewing',
        enabled: true,
        sourceType: 'csv',
        csvUrl: 'https://sheets.example/sewing.csv',
        spreadsheetTitle: '4_Tikuv',
      },
      defect: {
        stage: 'defect',
        enabled: true,
        sourceType: 'csv',
        csvUrl: 'https://sheets.example/defect.csv',
        spreadsheetTitle: '6_Brak',
      },
      shipped: {
        stage: 'shipped',
        enabled: true,
        sourceType: 'csv',
        csvUrl: 'https://sheets.example/shipped.csv',
        spreadsheetTitle: '7_Otgruzka',
      },
    });

    const report = await syncAllConfiguredStageSheets({
      bindings: loadStageSheetBindings(),
      mode: 'upsert',
      lang: 'uz',
    });

    expect(report.results).toHaveLength(5);
    expect(report.totalCreated).toBe(1);
    expect(report.totalUpdated).toBe(4);
    expect(report.hasChanges).toBe(true);
    expect(dispatchedEvents).toContain(TEX_SHEETS_SYNCED_EVENT);

    const savedRows: FactoryLedgerRow[] = JSON.parse(store.get(STORAGE_ROWS_KEY) || '[]');
    expect(savedRows).toHaveLength(1);
    expect(savedRows[0].orderNo).toBe('MOS-500');
    expect(savedRows[0].qtyOrder).toBe(400);
    expect(savedRows[0].qtyCut).toBe(385);
    expect(savedRows[0].qtySewing).toBe(260);
    expect(savedRows[0].qtyDefect).toBe(4);
    expect(savedRows[0].qtyShipped).toBe(150);

    const savedMatrices = JSON.parse(store.get(STORAGE_MATRICES_KEY) || '{}');
    expect(savedMatrices[savedRows[0].id].values.M.cut).toBe(190);
    expect(savedMatrices[savedRows[0].id].defect).toBe(4);
  });

  it('parses RFC-4180 CSV text including quotes, BOM, and semicolons', () => {
    const csv =
      '\uFEFFOy,Brend,Zakaz№,Model,Rang,Zakaz soni,Izoh\r\n' +
      'Ноябрь 2026,"Texnoavia, LLC",MOS-910,"Kurtka ""Pro""",T.ko\'k,300,"Line 1, urgent"';
    const grid = parseCsvTextToGrid(csv);
    expect(grid).toHaveLength(2);
    expect(grid[0]).toEqual(['Oy', 'Brend', 'Zakaz№', 'Model', 'Rang', 'Zakaz soni', 'Izoh']);
    expect(grid[1]).toEqual([
      'Ноябрь 2026',
      'Texnoavia, LLC',
      'MOS-910',
      'Kurtka "Pro"',
      "T.ko'k",
      '300',
      'Line 1, urgent',
    ]);

    expect(
      isCsvSourceUrl('https://docs.google.com/spreadsheets/d/e/2PACX-abc/pub?output=csv')
    ).toBe(true);
    expect(isCsvSourceUrl('https://docs.google.com/spreadsheets/d/12345/edit')).toBe(false);
  });

  it('fetches CSV in the background and automatically updates ledger and orders store', async () => {
    const store = installMockStorage();
    const dispatchedEvents: string[] = [];
    vi.stubGlobal('window', {
      dispatchEvent: (ev: Event) => {
        dispatchedEvents.push(ev.type);
        return true;
      },
    });
    vi.stubGlobal('CustomEvent', class {
      type: string;
      constructor(type: string) {
        this.type = type;
      }
    });

    const csvBody = [
      'Oy,Brend,Zakaz№,Model,Rang,Zakaz soni,Tikuv,Qadoq',
      'Декабрь 2026,Stark Cotton,MOS-950,Futbolka Polo,Oq,400,250,100',
    ].join('\n');

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        statusText: 'OK',
        text: async () => csvBody,
      })
    );

    const res = await pullAndSyncFromGoogleSheets({
      source: {
        sourceType: 'csv',
        csvUrl: 'https://docs.google.com/spreadsheets/d/e/2PACX-test/pub?output=csv',
      },
      lang: 'uz',
    });

    expect(res.summary.createdCount).toBe(1);
    expect(res.summary.hasChanges).toBe(true);
    expect(res.summary.totalRowsAfter).toBe(1);
    const savedRows = JSON.parse(store.get(STORAGE_ROWS_KEY) || '[]');
    expect(savedRows).toHaveLength(1);
    expect(savedRows[0].orderNo).toBe('MOS-950');
    expect(savedRows[0].qtySewing).toBe(250);
    expect(dispatchedEvents).toContain(TEX_ORDERS_UPDATED_EVENT);

    // Second background poll with identical sheet content reports no changes
    const prevEventCount = dispatchedEvents.filter((e) => e === TEX_ORDERS_UPDATED_EVENT).length;
    const resUnchanged = await pullAndSyncFromGoogleSheets({
      source: {
        sourceType: 'csv',
        csvUrl: 'https://docs.google.com/spreadsheets/d/e/2PACX-test/pub?output=csv',
      },
      lang: 'uz',
    });
    expect(resUnchanged.summary.hasChanges).toBe(false);
    expect(resUnchanged.summary.unchangedCount).toBe(1);
    expect(resUnchanged.summary.updatedCount).toBe(0);
    expect(dispatchedEvents.filter((e) => e === TEX_ORDERS_UPDATED_EVENT)).toHaveLength(
      prevEventCount
    );

    // Third poll with modified quantity detects change and notifies store
    const updatedCsvBody = [
      'Oy,Brend,Zakaz№,Model,Rang,Zakaz soni,Tikuv,Qadoq',
      'Декабрь 2026,Stark Cotton,MOS-950,Futbolka Polo,Oq,400,320,180',
    ].join('\n');
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        statusText: 'OK',
        text: async () => updatedCsvBody,
      })
    );

    const resUpdated = await pullAndSyncFromGoogleSheets({
      source: {
        sourceType: 'csv',
        csvUrl: 'https://docs.google.com/spreadsheets/d/e/2PACX-test/pub?output=csv',
      },
      lang: 'uz',
    });
    expect(resUpdated.summary.hasChanges).toBe(true);
    expect(resUpdated.summary.updatedCount).toBe(1);
    expect(dispatchedEvents.filter((e) => e === TEX_ORDERS_UPDATED_EVENT).length).toBeGreaterThan(
      prevEventCount
    );
  });

  it('writes to browser draft without touching committed database when saveTarget is draft, and builds 5-stage export matrix', () => {
    const store = installMockStorage();
    const dispatchedEvents: string[] = [];
    vi.stubGlobal('window', {
      dispatchEvent: (ev: Event) => {
        dispatchedEvents.push(ev.type);
        return true;
      },
    });
    vi.stubGlobal('CustomEvent', class {
      type: string;
      constructor(type: string) {
        this.type = type;
      }
    });

    const sheet = [
      ['Oy', 'Brend', 'Zakaz№', 'Model', 'Rang', 'S', 'M'],
      ['', 'Gloria', 'MOS-777', 'Polo Shirt', 'Oq', '50', '70'],
    ];
    const analysis = analyzeSheetHeaders(sheet);
    const parsed = parseSheetRowsToErpOrders({
      values: sheet,
      headerRowIndex: analysis.headerRowIndex,
      mapping: analysis.mapping,
      sizeColumns: analysis.sizeColumns,
      existingRows: [],
      lang: 'uz',
    });

    expect(parsed[0].row.month).toBe('');
    const summary = importSheetRowsIntoErpStore(parsed, 'replace_all', undefined, {
      saveTarget: 'draft',
    });

    expect(summary.createdCount).toBe(1);
    expect(store.get(STORAGE_ROWS_KEY)).toBeUndefined();
    expect(store.get(STORAGE_MATRICES_KEY)).toBeUndefined();
    expect(dispatchedEvents).toContain(TEX_ORDERS_DRAFT_UPDATED_EVENT);

    const draft = loadOrdersDraft();
    expect(draft.hasDraft).toBe(true);
    expect(draft.rows).toHaveLength(1);
    expect(draft.rows[0].orderNo).toBe('MOS-777');

    const { aoa } = buildFiveStageExcelExportMatrix(draft.rows, draft.matrices, 'ru');
    expect(aoa.length).toBe(6); // 1 header + 5 stages for 1 order
    expect(aoa[1]).toContain('Заказ');
    expect(aoa[5]).toContain('Упаковка');
  });

  it('excludes zero-only unpopulated sizes and avoids XS-3XL fallback in buildFiveStageExcelExportMatrix', () => {
    const rows = [
      {
        id: 'row-ru44',
        brand: 'Texnoavia',
        orderNo: 'MOS-100',
        model: 'Jacket',
        color: 'Синий',
        colorCode: '',
        rost: '170-176',
        qtyOrder: 120,
        qtyCut: 120,
        qtyDistribution: 100,
        qtySewing: 80,
        qtyPackaging: 60,
        qtyDefect: 0,
        qtyTotalPack: 60,
        difference: 40,
        qtyShipped: 0,
        qtyStock: 60,
        percent: 60,
        month: 'Январь 2027',
        notes: '',
      },
    ];
    const matrices = {
      'row-ru44': {
        rowId: 'row-ru44',
        presetId: 'ru_44' as const,
        sizes: ['XS', 'S', 'M', '44', '46', '48'],
        values: {
          XS: { order: 0, cut: 0, dist: 0, sew: 0, pack: 0 },
          S: { order: 0, cut: 0, dist: 0, sew: 0, pack: 0 },
          M: { order: 0, cut: 0, dist: 0, sew: 0, pack: 0 },
          '44': { order: 50, cut: 50, dist: 40, sew: 30, pack: 20 },
          '46': { order: 70, cut: 70, dist: 60, sew: 50, pack: 40 },
          '48': { order: 0, cut: 0, dist: 0, sew: 0, pack: 0 },
        },
        defect: 0,
      },
    };

    const { aoa, sizes } = buildFiveStageExcelExportMatrix(rows, matrices, 'ru');
    expect(sizes).toEqual(['44', '46']);
    expect(aoa[0]).toContain('44');
    expect(aoa[0]).toContain('46');
    expect(aoa[0]).not.toContain('XS');
    expect(aoa[0]).not.toContain('48');

    const emptyMatrixRes = buildFiveStageExcelExportMatrix(
      rows,
      {
        'row-ru44': {
          rowId: 'row-ru44',
          presetId: 'custom',
          sizes: [],
          values: {},
          defect: 0,
        },
      },
      'uz'
    );
    expect(emptyMatrixRes.sizes).toEqual([]);
    expect(emptyMatrixRes.aoa[0]).not.toContain('XS');
  });
});



