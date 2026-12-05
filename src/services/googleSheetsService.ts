import { Language } from '../locales';
import {
  DEFAULT_BRANDS,
  DEFAULT_MONTHS,
  FactoryLedgerRow,
  OrderSizeMatrix,
  SIZE_PRESETS,
  STORAGE_BRANDS_KEY,
  STORAGE_MATRICES_KEY,
  STORAGE_MONTHS_KEY,
  STORAGE_ROWS_KEY,
  TEX_ORDERS_DRAFT_UPDATED_EVENT,
  detectSizePresetForRow,
  getPopulatedSizes,
  loadBrandsList,
  loadOrdersAndMatrices,
  loadOrdersDraft,
  notifyOrdersStoreUpdated,
  recalcLedgerRowFromMatrix,
  saveOrdersDraft,
} from '../lib/ordersSizeStore';
import { captureSafetySnapshot } from '../lib/dataProtection';
import { formatMonthLabel } from '../lib/monthFormatter';
import {
  DriveSpreadsheetSummary,
  GoogleSpreadsheetMetadata,
  WorkspaceApiError,
  appendSpreadsheetValues,
  batchUpdateSpreadsheet,
  batchUpdateSpreadsheetValues,
  clearSpreadsheetValues,
  createGoogleSpreadsheet,
  deleteGoogleSpreadsheet,
  deleteGoogleSpreadsheetsBulk,
  extractSpreadsheetId,
  formatA1Range,
  getGoogleSheetWebUrl,
  getSpreadsheetMetadata,
  getSpreadsheetValues,
  listGoogleSpreadsheets,
  updateSpreadsheetValues,
} from '../lib/workspaceApis';

export type {
  DriveSpreadsheetSummary,
  GoogleSpreadsheetMetadata,
};

export {
  WorkspaceApiError,
  extractSpreadsheetId,
  getGoogleSheetWebUrl,
  formatA1Range,
  listGoogleSpreadsheets,
  deleteGoogleSpreadsheet,
  deleteGoogleSpreadsheetsBulk,
  getSpreadsheetMetadata,
  getSpreadsheetValues,
  createGoogleSpreadsheet,
  updateSpreadsheetValues,
  batchUpdateSpreadsheetValues,
  appendSpreadsheetValues,
  clearSpreadsheetValues,
  batchUpdateSpreadsheet,
};

export type ErpSheetFieldKey =
  | 'month'
  | 'brand'
  | 'orderNo'
  | 'model'
  | 'color'
  | 'colorCode'
  | 'rost'
  | 'qtyOrder'
  | 'qtyCut'
  | 'qtyDistribution'
  | 'qtySewing'
  | 'qtyPackaging'
  | 'qtyDefect'
  | 'qtyShipped'
  | 'notes';

export type ErpColumnMapping = Partial<Record<ErpSheetFieldKey, number>>;

export interface DetectedSizeColumn {
  colIndex: number;
  sizeLabel: string;
}

export type ErpStageKey =
  | 'all'
  | 'order'
  | 'cutting'
  | 'distribution'
  | 'sewing'
  | 'packaging'
  | 'defect'
  | 'shipped';

export type ErpProductionStageKey = Exclude<ErpStageKey, 'all'>;

export const PRODUCTION_STAGE_KEYS: ErpProductionStageKey[] = [
  'order',
  'cutting',
  'distribution',
  'sewing',
  'packaging',
  'defect',
  'shipped',
];

export const TEX_SHEETS_SYNCED_EVENT = 'tex-erp-sheets-synced';

export interface ErpStageDefinition {
  key: ErpStageKey;
  orderIndex: number;
  labelUz: string;
  labelRu: string;
  tabNameUz: string;
  tabNameRu: string;
  qtyField?: ErpSheetFieldKey;
  matrixKey?: 'order' | 'cut' | 'dist' | 'sew' | 'pack';
  supportsSizes: boolean;
}

export const ERP_STAGE_DEFINITIONS: ErpStageDefinition[] = [
  {
    key: 'all',
    orderIndex: 0,
    labelUz: 'Barcha bosqichlar (Umumiy)',
    labelRu: 'Все этапы (Общий)',
    tabNameUz: 'ERP Umumiy',
    tabNameRu: 'ERP Заказы',
    supportsSizes: true,
  },
  {
    key: 'order',
    orderIndex: 1,
    labelUz: '1. Buyurtma (Zakaz)',
    labelRu: '1. Заказ (План)',
    tabNameUz: '1_Buyurtma',
    tabNameRu: '1_Заказ',
    qtyField: 'qtyOrder',
    matrixKey: 'order',
    supportsSizes: true,
  },
  {
    key: 'cutting',
    orderIndex: 2,
    labelUz: '2. Bichuv (Kroy)',
    labelRu: '2. Раскрой (Крой)',
    tabNameUz: '2_Bichuv',
    tabNameRu: '2_Крой',
    qtyField: 'qtyCut',
    matrixKey: 'cut',
    supportsSizes: true,
  },
  {
    key: 'distribution',
    orderIndex: 3,
    labelUz: '3. Taqsimot (Razdacha)',
    labelRu: '3. Раздача (Поток)',
    tabNameUz: '3_Taqsimot',
    tabNameRu: '3_Раздача',
    qtyField: 'qtyDistribution',
    matrixKey: 'dist',
    supportsSizes: true,
  },
  {
    key: 'sewing',
    orderIndex: 4,
    labelUz: '4. Tikuv (Poshiv)',
    labelRu: '4. Пошив',
    tabNameUz: '4_Tikuv',
    tabNameRu: '4_Пошив',
    qtyField: 'qtySewing',
    matrixKey: 'sew',
    supportsSizes: true,
  },
  {
    key: 'packaging',
    orderIndex: 5,
    labelUz: '5. Qadoqlash (Upakovka)',
    labelRu: '5. Упаковка',
    tabNameUz: '5_Qadoqlash',
    tabNameRu: '5_Упаковка',
    qtyField: 'qtyPackaging',
    matrixKey: 'pack',
    supportsSizes: true,
  },
  {
    key: 'defect',
    orderIndex: 6,
    labelUz: '6. Brak (OTK)',
    labelRu: '6. Брак (ОТК)',
    tabNameUz: '6_Brak',
    tabNameRu: '6_Брак',
    qtyField: 'qtyDefect',
    supportsSizes: false,
  },
  {
    key: 'shipped',
    orderIndex: 7,
    labelUz: '7. Otgruzka (Jo‘natish)',
    labelRu: '7. Отгрузка (Склад)',
    tabNameUz: '7_Otgruzka',
    tabNameRu: '7_Отгрузка',
    qtyField: 'qtyShipped',
    supportsSizes: false,
  },
];

export interface SheetHeaderAnalysis {
  headerRowIndex: number;
  headers: string[];
  mapping: ErpColumnMapping;
  sizeColumns: DetectedSizeColumn[];
  mappedFields: ErpSheetFieldKey[];
}

export interface ParsedSheetOrderRow {
  sheetRowNumber: number; // 1-indexed row number in Google Sheet
  row: FactoryLedgerRow;
  sizeValues: Record<string, number>;
  matchedExistingId?: string;
  action: 'create' | 'update' | 'invalid';
  validationError?: string;
  targetStage?: ErpStageKey;
  mappedFields?: ErpSheetFieldKey[];
}

export type SheetImportMode = 'upsert' | 'append_new' | 'replace_all';

export interface SheetImportSummary {
  createdCount: number;
  updatedCount: number;
  unchangedCount: number;
  skippedCount: number;
  totalRowsAfter: number;
  addedMonths: string[];
  addedBrands: string[];
  hasChanges: boolean;
}

export const ERP_SHEET_TEMPLATE_HEADERS_RU = [
  'Месяц',
  'Бренд',
  'Заказ№',
  'Модель',
  'Цвет',
  'Код цвета',
  'Рост',
  'Заказ кол-во',
  'Крой кол-во',
  'Раздача кол-во',
  'Пошив кол-во',
  'Упаковка кол-во',
  'Брак',
  'Отгрузка',
  'Примечание',
];

export const ERP_SHEET_TEMPLATE_HEADERS_UZ = [
  'Oy',
  'Brend',
  'Zakaz№',
  'Model',
  'Rang',
  'Rang kodi',
  'Bo‘y (Rost)',
  'Zakaz soni',
  'Bichuv (Kroy)',
  'Taqsimot',
  'Tikuv',
  'Qadoq',
  'Brak',
  'Otgruzka',
  'Izoh',
];

export const ERP_FIELD_LABELS: Record<
  ErpSheetFieldKey,
  { ru: string; uz: string; required?: boolean }
> = {
  month: { ru: 'Месяц', uz: 'Oy' },
  brand: { ru: 'Бренд', uz: 'Brend' },
  orderNo: { ru: 'Заказ№', uz: 'Zakaz№', required: true },
  model: { ru: 'Модель', uz: 'Model' },
  color: { ru: 'Цвет', uz: 'Rang' },
  colorCode: { ru: 'Код цвета', uz: 'Rang kodi' },
  rost: { ru: 'Рост', uz: 'Bo‘y (Rost)' },
  qtyOrder: { ru: 'Заказ кол-во', uz: 'Zakaz soni' },
  qtyCut: { ru: 'Крой кол-во', uz: 'Bichuv (Kroy)' },
  qtyDistribution: { ru: 'Раздача кол-во', uz: 'Taqsimot' },
  qtySewing: { ru: 'Пошив кол-во', uz: 'Tikuv' },
  qtyPackaging: { ru: 'Упаковка кол-во', uz: 'Qadoq' },
  qtyDefect: { ru: 'Брак', uz: 'Brak' },
  qtyShipped: { ru: 'Отгрузка', uz: 'Otgruzka' },
  notes: { ru: 'Примечание', uz: 'Izoh' },
};

const ALL_KNOWN_SIZE_LABELS = new Set<string>(
  Object.values(SIZE_PRESETS).flatMap((p) => p.sizes.map((s) => s.toUpperCase()))
);

const HEADER_ALIASES: Array<{ field: ErpSheetFieldKey; patterns: RegExp[] }> = [
  {
    field: 'orderNo',
    patterns: [
      /^заказ\s*№?$/i,
      /^заказ\s*но?м/i,
      /^zakaz\s*№?$/i,
      /^buyurtma(\s*raqam|\s*№)?$/i,
      /^order\s*(no|num|number|#)?$/i,
      /^mos(\s*code)?$/i,
      /^лот$/i,
    ],
  },
  {
    field: 'colorCode',
    patterns: [
      /код\s*цвета/i,
      /rang\s*kodi/i,
      /color\s*code/i,
    ],
  },
  {
    field: 'brand',
    patterns: [
      /^бренд$/i,
      /^brand$/i,
      /^brend$/i,
      /^заказчик$/i,
      /^клиент$/i,
      /^mijoz$/i,
      /^customer$/i,
    ],
  },
  {
    field: 'model',
    patterns: [
      /^модель$/i,
      /^model(\s*code)?$/i,
      /^артикул$/i,
      /^artikul$/i,
      /^изделие$/i,
      /^mahsulot$/i,
      /^product$/i,
    ],
  },
  {
    field: 'color',
    patterns: [/^цвет$/i, /^rang$/i, /^color$/i],
  },
  {
    field: 'rost',
    patterns: [/^рост$/i, /^ростовка$/i, /^bo['’`]?y(\s*\(rost\))?$/i, /^height$/i, /^rost$/i],
  },
  {
    field: 'month',
    patterns: [/^месяц$/i, /^oy$/i, /^month$/i, /^период$/i, /^срок$/i, /^muddat$/i, /^deadline$/i],
  },
  {
    field: 'qtyOrder',
    patterns: [
      /заказ\s*кол/i,
      /заказ\s*шт/i,
      /zakaz\s*soni/i,
      /buyurtma\s*soni/i,
      /^кол-?во(\s*заказ)?$/i,
      /^количество$/i,
      /^план$/i,
      /^qty(\s*order)?$/i,
      /^soni$/i,
    ],
  },
  {
    field: 'qtyCut',
    patterns: [/^крой(\s*кол-?во)?$/i, /^раскрой/i, /^bichuv/i, /^kroy/i, /^cut$/i, /^qty\s*cut$/i],
  },
  {
    field: 'qtyDistribution',
    patterns: [/^раздача/i, /^taqsimot/i, /^razdacha/i, /^поток$/i, /^distribution$/i],
  },
  {
    field: 'qtySewing',
    patterns: [/^пошив/i, /^tikuv/i, /^poshiv/i, /^sewing$/i, /^qty\s*sew/i],
  },
  {
    field: 'qtyPackaging',
    patterns: [/^упаковка/i, /^qadoq(lash)?$/i, /^upakovka/i, /^pack(aging)?$/i, /^qty\s*pack/i],
  },
  {
    field: 'qtyDefect',
    patterns: [/^брак$/i, /^brak$/i, /^defect/i],
  },
  {
    field: 'qtyShipped',
    patterns: [/^отгрузка/i, /^otgruzka/i, /^ship(ped)?$/i],
  },
  {
    field: 'notes',
    patterns: [/^примечани/i, /^izoh$/i, /^коммент/i, /^notes?$/i, /^remark/i],
  },
];

function normalizeHeaderCell(raw: unknown): string {
  return String(raw ?? '')
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isKnownSizeHeader(header: string): boolean {
  const clean = normalizeHeaderCell(header).toUpperCase();
  if (!clean) return false;
  if (ALL_KNOWN_SIZE_LABELS.has(clean)) return true;
  if (/^(XS|S|M|L|XL|[2-9]XL|1[0-2]XL)$/i.test(clean)) return true;
  if (/^(24-26|28-30|32-34|36-38|40-42)$/.test(clean)) return true;
  if (/^(158-164|170-176|182-188|194-200)$/.test(clean)) return true;
  return false;
}

export function detectHeaderRowIndex(values: any[][]): number {
  if (!Array.isArray(values) || values.length === 0) return 0;

  let bestIndex = 0;
  let bestScore = -1;
  const maxInspect = Math.min(10, values.length);

  for (let r = 0; r < maxInspect; r++) {
    const row = values[r] || [];
    const nonEmpty = row.map(normalizeHeaderCell).filter(Boolean);
    if (nonEmpty.length === 0) continue;

    let aliasHits = 0;
    for (const cell of nonEmpty) {
      if (HEADER_ALIASES.some((a) => a.patterns.some((p) => p.test(cell)))) {
        aliasHits += 1;
      }
    }

    const score = aliasHits * 10 + nonEmpty.length;
    if (score > bestScore) {
      bestScore = score;
      bestIndex = r;
    }
  }

  return bestIndex;
}

export function getErpStageDefinition(stage: ErpStageKey): ErpStageDefinition {
  return (
    ERP_STAGE_DEFINITIONS.find((s) => s.key === stage) || ERP_STAGE_DEFINITIONS[0]
  );
}

export function detectStageFromTabTitle(tabTitle: string): ErpStageKey {
  const clean = (tabTitle || '').trim().toLowerCase();
  if (!clean) return 'all';
  if (/(^|[\s_-])(umumiy|общ|erp\s*orders|erp\s*заказ|свод)/.test(clean)) return 'all';
  if (/(bichuv|kroy|крой|раскрой|cutting)/.test(clean)) return 'cutting';
  if (/(taqsimot|razdacha|раздач|поток|distribution)/.test(clean)) return 'distribution';
  if (/(tikuv|poshiv|пошив|sewing)/.test(clean)) return 'sewing';
  if (/(qadoq|upakov|упаков|packag)/.test(clean)) return 'packaging';
  if (/(brak|брак|отк|otk|defect)/.test(clean)) return 'defect';
  if (/(otgruz|jo['’`]?nat|отгруз|ship)/.test(clean)) return 'shipped';
  if (/(^|[\s_-])(1_)?(buyurtma|zakaz|заказ|order)s?($|[\s_-])/.test(clean)) return 'order';
  return 'all';
}

export function analyzeSheetHeaders(
  values: any[][],
  explicitHeaderRowIndex?: number,
  targetStage: ErpStageKey = 'all'
): SheetHeaderAnalysis {
  if (!Array.isArray(values) || values.length === 0) {
    return {
      headerRowIndex: 0,
      headers: [],
      mapping: {},
      sizeColumns: [],
      mappedFields: [],
    };
  }

  const headerRowIndex =
    typeof explicitHeaderRowIndex === 'number' &&
    explicitHeaderRowIndex >= 0 &&
    explicitHeaderRowIndex < values.length
      ? explicitHeaderRowIndex
      : detectHeaderRowIndex(values);

  const rawHeaderRow = values[headerRowIndex] || [];
  const headers = rawHeaderRow.map(normalizeHeaderCell);
  const mapping: ErpColumnMapping = {};
  const sizeColumns: DetectedSizeColumn[] = [];
  const usedCols = new Set<number>();

  // 1. Strict alias pass
  for (const alias of HEADER_ALIASES) {
    for (let colIdx = 0; colIdx < headers.length; colIdx++) {
      if (usedCols.has(colIdx)) continue;
      const cell = headers[colIdx];
      if (!cell) continue;
      if (alias.patterns.some((pat) => pat.test(cell))) {
        mapping[alias.field] = colIdx;
        usedCols.add(colIdx);
        break;
      }
    }
  }

  // 2. Fuzzy fallback pass for unmapped fields
  const fuzzyMatchers: Array<{ field: ErpSheetFieldKey; check: (s: string) => boolean }> = [
    { field: 'orderNo', check: (s) => s.includes('заказ№') || s.includes('zakaz') || s.includes('buyurtma') || s === 'order' },
    { field: 'colorCode', check: (s) => s.includes('код цвета') || s.includes('rang kodi') },
    { field: 'brand', check: (s) => s.includes('бренд') || s.includes('brand') || s.includes('brend') },
    { field: 'model', check: (s) => s.includes('модел') || s.includes('model') || s.includes('артикул') },
    { field: 'color', check: (s) => (s.includes('цвет') || s.includes('rang') || s.includes('color')) && !s.includes('код') },
    { field: 'rost', check: (s) => s.includes('рост') || s.includes('rost') || s.includes('bo‘y') || s.includes("bo'y") },
    { field: 'month', check: (s) => s.includes('месяц') || s.includes('month') || s === 'oy' },
    { field: 'qtyOrder', check: (s) => (s.includes('заказ') || s.includes('zakaz')) && (s.includes('кол') || s.includes('шт') || s.includes('soni')) },
    { field: 'qtyCut', check: (s) => (s.includes('крой') || s.includes('bichuv') || s.includes('kroy')) && !s.includes('%') },
    { field: 'qtyDistribution', check: (s) => (s.includes('раздач') || s.includes('taqsimot')) && !s.includes('%') },
    { field: 'qtySewing', check: (s) => (s.includes('пошив') || s.includes('tikuv')) && !s.includes('%') },
    { field: 'qtyPackaging', check: (s) => (s.includes('упаков') || s.includes('qadoq')) && !s.includes('%') && !s.includes('общ') },
    { field: 'qtyDefect', check: (s) => (s.includes('брак') || s.includes('brak')) && !s.includes('%') },
    { field: 'qtyShipped', check: (s) => (s.includes('отгруз') || s.includes('otgruz')) && !s.includes('%') },
    { field: 'notes', check: (s) => s.includes('примеч') || s.includes('izoh') || s.includes('note') },
  ];

  for (const matcher of fuzzyMatchers) {
    if (mapping[matcher.field] !== undefined) continue;
    for (let colIdx = 0; colIdx < headers.length; colIdx++) {
      if (usedCols.has(colIdx)) continue;
      const lower = headers[colIdx].toLowerCase();
      if (!lower) continue;
      if (matcher.check(lower)) {
        mapping[matcher.field] = colIdx;
        usedCols.add(colIdx);
        break;
      }
    }
  }

  // 2b. Stage-specific generic quantity mapping:
  // If user is importing a stage tab (e.g. Sewing / Cutting) whose generic column is labeled "Кол-во" / "Soni" / "Qty" / "Факт",
  // route that column to the active stage's quantity field instead of qtyOrder.
  const stageDef = getErpStageDefinition(targetStage);
  if (stageDef.key !== 'all' && stageDef.qtyField && mapping[stageDef.qtyField] === undefined) {
    const genericIdx = headers.findIndex((h, idx) => {
      if (!h) return false;
      const lower = h.toLowerCase();
      const isGenericQty = /^(кол-?во|количество|soni|qty|fact|факт|jami|итого|всего)$/i.test(lower);
      if (!isGenericQty) return false;
      return !usedCols.has(idx) || mapping.qtyOrder === idx;
    });
    if (genericIdx >= 0) {
      if (mapping.qtyOrder === genericIdx) {
        delete mapping.qtyOrder;
      }
      mapping[stageDef.qtyField] = genericIdx;
      usedCols.add(genericIdx);
    }
  }

  // 3. Detect unmapped size columns (e.g., XS, S, M, L, XL, 2XL, 44, 46...)
  for (let colIdx = 0; colIdx < headers.length; colIdx++) {
    if (usedCols.has(colIdx)) continue;
    const h = headers[colIdx];
    if (isKnownSizeHeader(h)) {
      sizeColumns.push({
        colIndex: colIdx,
        sizeLabel: h.toUpperCase() === h ? h : h,
      });
    }
  }

  const mappedFields = (Object.keys(mapping) as ErpSheetFieldKey[]).filter(
    (k) => typeof mapping[k] === 'number' && (mapping[k] as number) >= 0
  );

  return {
    headerRowIndex,
    headers,
    mapping,
    sizeColumns,
    mappedFields,
  };
}

export function parseSheetNumber(raw: unknown): number {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? Math.max(0, Math.round(raw)) : 0;
  }
  const str = String(raw ?? '')
    .replace(/\u00a0/g, '')
    .replace(/\s+/g, '')
    .replace(/,/g, '.')
    .replace(/[^\d.-]/g, '');
  if (!str) return 0;
  const num = Number(str);
  return Number.isFinite(num) ? Math.max(0, Math.round(num)) : 0;
}

function buildRowIdentityKey(row: Pick<FactoryLedgerRow, 'orderNo' | 'model' | 'color' | 'rost'>): string {
  return [
    (row.orderNo || '').trim().toUpperCase(),
    (row.model || '').trim().toUpperCase(),
    (row.color || '').trim().toUpperCase(),
    (row.rost || '').trim().toUpperCase(),
  ].join('||');
}

function buildFallbackIdentityKey(row: Pick<FactoryLedgerRow, 'orderNo' | 'color' | 'rost'>): string {
  return [
    (row.orderNo || '').trim().toUpperCase(),
    (row.color || '').trim().toUpperCase(),
    (row.rost || '').trim().toUpperCase(),
  ].join('||');
}

export function parseSheetRowsToErpOrders(params: {
  values: any[][];
  headerRowIndex: number;
  mapping: ErpColumnMapping;
  sizeColumns?: DetectedSizeColumn[];
  existingRows: FactoryLedgerRow[];
  lang?: Language;
  targetStage?: ErpStageKey;
  mappedFields?: ErpSheetFieldKey[];
}): ParsedSheetOrderRow[] {
  const {
    values,
    headerRowIndex,
    mapping,
    sizeColumns = [],
    existingRows,
    lang = 'uz',
    targetStage = 'all',
  } = params;

  const isUz = lang === 'uz';
  const existingByFullKey = new Map<string, FactoryLedgerRow>();
  const existingByFallbackKey = new Map<string, FactoryLedgerRow>();
  const existingByOrderColor = new Map<string, FactoryLedgerRow[]>();
  const existingByOrderNo = new Map<string, FactoryLedgerRow[]>();

  for (const r of existingRows) {
    existingByFullKey.set(buildRowIdentityKey(r), r);
    existingByFallbackKey.set(buildFallbackIdentityKey(r), r);
    const ocKey = `${(r.orderNo || '').trim().toUpperCase()}||${(r.color || '').trim().toUpperCase()}`;
    const ocList = existingByOrderColor.get(ocKey) || [];
    ocList.push(r);
    existingByOrderColor.set(ocKey, ocList);

    const ordKey = (r.orderNo || '').trim().toUpperCase();
    const ordList = existingByOrderNo.get(ordKey) || [];
    ordList.push(r);
    existingByOrderNo.set(ordKey, ordList);
  }

  const effectiveMappedFields: ErpSheetFieldKey[] =
    params.mappedFields ||
    (Object.keys(mapping) as ErpSheetFieldKey[]).filter(
      (k) => typeof mapping[k] === 'number' && (mapping[k] as number) >= 0
    );

  const stageDef = getErpStageDefinition(targetStage);
  const parsed: ParsedSheetOrderRow[] = [];

  for (let rIdx = headerRowIndex + 1; rIdx < values.length; rIdx++) {
    const rawRow = values[rIdx] || [];
    const hasAnyCell = rawRow.some((c) => normalizeHeaderCell(c) !== '');
    if (!hasAnyCell) continue;

    const readStr = (field: ErpSheetFieldKey): string => {
      const col = mapping[field];
      if (col === undefined || col < 0) return '';
      return normalizeHeaderCell(rawRow[col]);
    };

    const readNum = (field: ErpSheetFieldKey): number => {
      const col = mapping[field];
      if (col === undefined || col < 0) return 0;
      return parseSheetNumber(rawRow[col]);
    };

    const orderNo = readStr('orderNo');
    const brand = readStr('brand');
    const model = readStr('model');
    const color = readStr('color');
    const colorCode = readStr('colorCode');
    const rost = readStr('rost');
    const rawMonthStr = readStr('month');
    const month = rawMonthStr ? formatMonthLabel(rawMonthStr) : '';
    const notes = readStr('notes');

    // Skip summary/total rows commonly placed at bottom of spreadsheets
    const joinedLabels = `${month} ${brand} ${orderNo} ${model}`.toLowerCase();
    if (
      /(?:^|[\s:.,;-])(итого|жами|total|всего)(?:$|[\s:.,;-])/i.test(joinedLabels) &&
      !orderNo.match(/\d/)
    ) {
      continue;
    }

    const sizeValues: Record<string, number> = {};
    let sizeSum = 0;
    for (const sc of sizeColumns) {
      const v = parseSheetNumber(rawRow[sc.colIndex]);
      if (v > 0) {
        sizeValues[sc.sizeLabel] = v;
        sizeSum += v;
      }
    }

    let qtyOrder = readNum('qtyOrder');
    let qtyCut = readNum('qtyCut');
    let qtyDistribution = readNum('qtyDistribution');
    let qtySewing = readNum('qtySewing');
    let qtyPackaging = readNum('qtyPackaging');
    const qtyDefect = readNum('qtyDefect');
    const qtyShipped = readNum('qtyShipped');

    // Route size column sums to the target stage when the stage's explicit total isn't entered
    if (sizeSum > 0) {
      if ((targetStage === 'all' || targetStage === 'order') && qtyOrder === 0) {
        qtyOrder = sizeSum;
      } else if (targetStage === 'cutting' && qtyCut === 0) {
        qtyCut = sizeSum;
      } else if (targetStage === 'distribution' && qtyDistribution === 0) {
        qtyDistribution = sizeSum;
      } else if (targetStage === 'sewing' && qtySewing === 0) {
        qtySewing = sizeSum;
      } else if (targetStage === 'packaging' && qtyPackaging === 0) {
        qtyPackaging = sizeSum;
      }
    }

    const rowFieldsForSizeInference = new Set<ErpSheetFieldKey>(effectiveMappedFields);
    if (sizeSum > 0 && stageDef.qtyField) {
      rowFieldsForSizeInference.add(stageDef.qtyField);
    }

    const baseRow: FactoryLedgerRow = recalcLedgerRowFromMatrix({
      id: `gs-${Date.now()}-${rIdx}-${Math.random().toString(36).slice(2, 6)}`,
      brand,
      orderNo,
      model,
      color: color || '—',
      colorCode,
      rost,
      qtyOrder,
      qtyCut,
      qtyDistribution,
      qtySewing,
      qtyPackaging,
      qtyDefect,
      qtyTotalPack: 0,
      difference: 0,
      qtyShipped,
      qtyStock: 0,
      percent: 0,
      month: month || '',
      notes,
    });

    if (!orderNo) {
      parsed.push({
        sheetRowNumber: rIdx + 1,
        row: baseRow,
        sizeValues,
        action: 'invalid',
        validationError: isUz
          ? 'Zakaz№ ko‘rsatilmagan'
          : 'Не указан Заказ№',
        targetStage,
        mappedFields: Array.from(rowFieldsForSizeInference),
      });
      continue;
    }

    const fullMatch = existingByFullKey.get(buildRowIdentityKey(baseRow));
    const fallbackMatch = !fullMatch
      ? existingByFallbackKey.get(buildFallbackIdentityKey(baseRow))
      : undefined;
    let colorOnlyMatch: FactoryLedgerRow | undefined;
    if (!fullMatch && !fallbackMatch && !baseRow.rost && color) {
      const candidates =
        existingByOrderColor.get(
          `${baseRow.orderNo.trim().toUpperCase()}||${baseRow.color.trim().toUpperCase()}`
        ) || [];
      if (candidates.length === 1) {
        colorOnlyMatch = candidates[0];
      }
    }
    let orderOnlyMatch: FactoryLedgerRow | undefined;
    if (!fullMatch && !fallbackMatch && !colorOnlyMatch && !color) {
      const candidates = existingByOrderNo.get(baseRow.orderNo.trim().toUpperCase()) || [];
      if (candidates.length === 1) {
        orderOnlyMatch = candidates[0];
      }
    }
    const matched = fullMatch || fallbackMatch || colorOnlyMatch || orderOnlyMatch;

    if (matched) {
      baseRow.id = matched.id;
    }

    parsed.push({
      sheetRowNumber: rIdx + 1,
      row: baseRow,
      sizeValues,
      matchedExistingId: matched?.id,
      action: matched ? 'update' : 'create',
      targetStage,
      mappedFields: Array.from(rowFieldsForSizeInference),
    });
  }

  return parsed;
}

function distributeStageTotalAcrossMatrix(
  matrix: OrderSizeMatrix,
  matrixKey: 'order' | 'cut' | 'dist' | 'sew' | 'pack',
  totalQty: number
): { matrix: OrderSizeMatrix; changed: boolean } {
  const sizes = matrix.sizes || [];
  if (sizes.length === 0) return { matrix, changed: false };

  const currentSum = sizes.reduce((sum, sz) => sum + (Number(matrix.values?.[sz]?.[matrixKey]) || 0), 0);
  if (currentSum === totalQty) {
    return { matrix, changed: false };
  }

  // Use existing order weights (or current stage weights, or equal weights) so integer sum matches totalQty exactly
  const weights = sizes.map((sz) => {
    const c = matrix.values?.[sz];
    return Math.max(0, Number(c?.order) || Number(c?.[matrixKey]) || 0);
  });
  const totalWeight = weights.reduce((a, b) => a + b, 0);

  const allocations = new Array<number>(sizes.length).fill(0);
  if (totalQty > 0) {
    const effectiveWeights = totalWeight > 0 ? weights : sizes.map(() => 1);
    const denom = effectiveWeights.reduce((a, b) => a + b, 0);
    const remainders = effectiveWeights.map((w, idx) => {
      const exact = (totalQty * w) / denom;
      const floored = Math.floor(exact);
      allocations[idx] = floored;
      return { idx, rem: exact - floored };
    });
    let leftover = totalQty - allocations.reduce((a, b) => a + b, 0);
    remainders.sort((a, b) => b.rem - a.rem);
    for (let i = 0; i < remainders.length && leftover > 0; i++) {
      allocations[remainders[i].idx] += 1;
      leftover -= 1;
    }
  }

  const nextValues = { ...(matrix.values || {}) };
  sizes.forEach((sz, idx) => {
    const prevCell = nextValues[sz] || {
      order: 0,
      cut: 0,
      dist: 0,
      sew: 0,
      pack: 0,
    };
    nextValues[sz] = {
      ...prevCell,
      [matrixKey]: allocations[idx],
    };
  });

  return {
    changed: true,
    matrix: {
      ...matrix,
      values: nextValues,
    },
  };
}

export function importSheetRowsIntoErpStore(
  parsedRows: ParsedSheetOrderRow[],
  mode: SheetImportMode,
  defaultStage: ErpStageKey = 'all',
  options?: { saveTarget?: 'committed' | 'draft' }
): SheetImportSummary {
  const saveTarget = options?.saveTarget || 'committed';
  const validRows = parsedRows.filter((item) => item.action !== 'invalid');
  const draftState = saveTarget === 'draft' ? loadOrdersDraft() : null;
  const currentStore =
    draftState && draftState.hasDraft
      ? { rows: draftState.rows, matrices: draftState.matrices }
      : loadOrdersAndMatrices();

  const nextRows: FactoryLedgerRow[] =
    mode === 'replace_all' ? [] : [...currentStore.rows];
  const nextMatrices: Record<string, OrderSizeMatrix> =
    mode === 'replace_all' ? {} : { ...currentStore.matrices };

  let createdCount = 0;
  let updatedCount = 0;
  let unchangedCount = 0;
  let skippedCount = parsedRows.length - validRows.length;

  const hasLedgerRowChanged = (
    prevRow: FactoryLedgerRow,
    nextRow: FactoryLedgerRow
  ): boolean =>
    (prevRow.brand || '') !== (nextRow.brand || '') ||
    (prevRow.orderNo || '') !== (nextRow.orderNo || '') ||
    (prevRow.model || '') !== (nextRow.model || '') ||
    (prevRow.color || '') !== (nextRow.color || '') ||
    (prevRow.colorCode || '') !== (nextRow.colorCode || '') ||
    (prevRow.rost || '') !== (nextRow.rost || '') ||
    (prevRow.month || '') !== (nextRow.month || '') ||
    (prevRow.notes || '') !== (nextRow.notes || '') ||
    (prevRow.qtyOrder || 0) !== (nextRow.qtyOrder || 0) ||
    (prevRow.qtyCut || 0) !== (nextRow.qtyCut || 0) ||
    (prevRow.qtyDistribution || 0) !== (nextRow.qtyDistribution || 0) ||
    (prevRow.qtySewing || 0) !== (nextRow.qtySewing || 0) ||
    (prevRow.qtyPackaging || 0) !== (nextRow.qtyPackaging || 0) ||
    (prevRow.qtyDefect || 0) !== (nextRow.qtyDefect || 0) ||
    (prevRow.qtyShipped || 0) !== (nextRow.qtyShipped || 0);

  for (const item of validRows) {
    const itemStage = item.targetStage || defaultStage || 'all';
    const stageDef = getErpStageDefinition(itemStage);
    const mappedSet = new Set<ErpSheetFieldKey>(item.mappedFields || []);
    const hasSizes = Object.keys(item.sizeValues).length > 0;
    const targetMatrixKey: 'order' | 'cut' | 'dist' | 'sew' | 'pack' =
      stageDef.matrixKey || 'order';

    const existingIdx =
      mode === 'replace_all'
        ? -1
        : nextRows.findIndex((r) => r.id === item.matchedExistingId);

    if (existingIdx >= 0) {
      if (mode === 'append_new') {
        skippedCount += 1;
        continue;
      }
      const prevRow = nextRows[existingIdx];
      const targetId = prevRow.id;
      const prevMatrix = nextMatrices[targetId];
      let matrix = prevMatrix;
      let matrixChanged = false;

      const shouldUpdateField = (field: ErpSheetFieldKey): boolean => {
        if (itemStage === 'all') {
          return (
            mappedSet.size === 0 ||
            mappedSet.has(field) ||
            (field === 'qtyOrder' && hasSizes)
          );
        }
        if (stageDef.qtyField === field) {
          return mappedSet.has(field) || hasSizes || mappedSet.size === 0;
        }
        return false;
      };

      const nextQtyOrder = shouldUpdateField('qtyOrder') ? item.row.qtyOrder : prevRow.qtyOrder;
      const nextQtyCut = shouldUpdateField('qtyCut') ? item.row.qtyCut : prevRow.qtyCut;
      const nextQtyDist = shouldUpdateField('qtyDistribution')
        ? item.row.qtyDistribution
        : prevRow.qtyDistribution;
      const nextQtySew = shouldUpdateField('qtySewing') ? item.row.qtySewing : prevRow.qtySewing;
      const nextQtyPack = shouldUpdateField('qtyPackaging')
        ? item.row.qtyPackaging
        : prevRow.qtyPackaging;
      const nextQtyDefect = shouldUpdateField('qtyDefect')
        ? item.row.qtyDefect
        : prevRow.qtyDefect;
      const nextQtyShipped = shouldUpdateField('qtyShipped')
        ? item.row.qtyShipped
        : prevRow.qtyShipped;

      if (hasSizes && (itemStage === 'all' || stageDef.supportsSizes)) {
        const sizeKeys = Array.from(
          new Set([...(matrix?.sizes || []), ...Object.keys(item.sizeValues)])
        );
        const values = { ...(matrix?.values || {}) };
        for (const sz of sizeKeys) {
          const prevCell = values[sz] || {
            order: 0,
            cut: 0,
            dist: 0,
            sew: 0,
            pack: 0,
          };
          const nextStageSizeVal = item.sizeValues[sz] ?? prevCell[targetMatrixKey];
          if (nextStageSizeVal !== prevCell[targetMatrixKey] || !values[sz]) {
            matrixChanged = true;
          }
          values[sz] = {
            ...prevCell,
            [targetMatrixKey]: nextStageSizeVal,
          };
        }
        const resolvedDefect = shouldUpdateField('qtyDefect')
          ? nextQtyDefect
          : matrix?.defect || 0;
        if (resolvedDefect !== (matrix?.defect || 0) || !prevMatrix) {
          matrixChanged = true;
        }
        matrix = {
          rowId: targetId,
          presetId: matrix?.presetId || detectSizePresetForRow(item.row),
          sizes: sizeKeys,
          values,
          defect: resolvedDefect,
        };
        nextMatrices[targetId] = matrix;
      } else if (matrix && Array.isArray(matrix.sizes) && matrix.sizes.length > 0) {
        // Keep OrderSizeMatrix synchronized when importing total stage counts without size columns
        let updatedMat = matrix;
        const stageUpdates: Array<{
          field: ErpSheetFieldKey;
          mKey: 'order' | 'cut' | 'dist' | 'sew' | 'pack';
          val: number;
        }> = [
          { field: 'qtyOrder', mKey: 'order', val: nextQtyOrder },
          { field: 'qtyCut', mKey: 'cut', val: nextQtyCut },
          { field: 'qtyDistribution', mKey: 'dist', val: nextQtyDist },
          { field: 'qtySewing', mKey: 'sew', val: nextQtySew },
          { field: 'qtyPackaging', mKey: 'pack', val: nextQtyPack },
        ];
        for (const su of stageUpdates) {
          if (shouldUpdateField(su.field)) {
            const distRes = distributeStageTotalAcrossMatrix(updatedMat, su.mKey, su.val);
            if (distRes.changed) {
              updatedMat = distRes.matrix;
              matrixChanged = true;
            }
          }
        }
        if (shouldUpdateField('qtyDefect') && nextQtyDefect !== (updatedMat.defect || 0)) {
          updatedMat = { ...updatedMat, defect: nextQtyDefect };
          matrixChanged = true;
        }
        if (matrixChanged) {
          matrix = updatedMat;
          nextMatrices[targetId] = updatedMat;
        }
      }

      const mergedRow: FactoryLedgerRow = recalcLedgerRowFromMatrix(
        {
          ...prevRow,
          brand: mappedSet.has('brand') && item.row.brand ? item.row.brand : prevRow.brand,
          orderNo: item.row.orderNo || prevRow.orderNo,
          model: mappedSet.has('model') && item.row.model ? item.row.model : prevRow.model,
          color:
            mappedSet.has('color') && item.row.color && item.row.color !== '—'
              ? item.row.color
              : prevRow.color,
          colorCode:
            mappedSet.has('colorCode') && item.row.colorCode
              ? item.row.colorCode
              : prevRow.colorCode,
          rost: mappedSet.has('rost') && item.row.rost ? item.row.rost : prevRow.rost,
          month: mappedSet.has('month') && item.row.month ? item.row.month : prevRow.month,
          notes: mappedSet.has('notes') && item.row.notes ? item.row.notes : prevRow.notes,
          qtyOrder: nextQtyOrder,
          qtyCut: nextQtyCut,
          qtyDistribution: nextQtyDist,
          qtySewing: nextQtySew,
          qtyPackaging: nextQtyPack,
          qtyDefect: nextQtyDefect,
          qtyShipped: nextQtyShipped,
          id: targetId,
        },
        matrix
      );

      if (hasLedgerRowChanged(prevRow, mergedRow) || matrixChanged) {
        nextRows[existingIdx] = mergedRow;
        updatedCount += 1;
      } else {
        unchangedCount += 1;
      }
    } else {
      const newId = item.row.id;
      let createdMatrix: OrderSizeMatrix | undefined;

      if (hasSizes) {
        const sizeKeys = Object.keys(item.sizeValues);
        const values: OrderSizeMatrix['values'] = {};
        for (const sz of sizeKeys) {
          values[sz] = {
            order: targetMatrixKey === 'order' ? item.sizeValues[sz] || 0 : 0,
            cut: targetMatrixKey === 'cut' ? item.sizeValues[sz] || 0 : 0,
            dist: targetMatrixKey === 'dist' ? item.sizeValues[sz] || 0 : 0,
            sew: targetMatrixKey === 'sew' ? item.sizeValues[sz] || 0 : 0,
            pack: targetMatrixKey === 'pack' ? item.sizeValues[sz] || 0 : 0,
          };
        }
        createdMatrix = {
          rowId: newId,
          presetId: detectSizePresetForRow(item.row),
          sizes: sizeKeys,
          values,
          defect: item.row.qtyDefect || 0,
        };
        nextMatrices[newId] = createdMatrix;
      }

      nextRows.push(
        recalcLedgerRowFromMatrix(
          {
            ...item.row,
            id: newId,
          },
          createdMatrix
        )
      );
      createdCount += 1;
    }
  }

  // Ensure any new months & brands appear cleanly in ERP folders & dropdowns
  let savedMonths: string[] = [...DEFAULT_MONTHS];
  try {
    const rawM = localStorage.getItem(STORAGE_MONTHS_KEY);
    if (rawM) {
      const parsedM = JSON.parse(rawM);
      if (Array.isArray(parsedM) && parsedM.length > 0) {
        savedMonths = parsedM.map(String).filter(Boolean);
      }
    }
  } catch {
    // ignore storage read error
  }

  const savedBrands = loadBrandsList();
  const addedMonths: string[] = [];
  const addedBrands: string[] = [];

  for (const r of nextRows) {
    const m = (r.month || '').trim();
    if (m && !savedMonths.includes(m)) {
      savedMonths.push(m);
      addedMonths.push(m);
    }
    const b = (r.brand || '').trim();
    if (b && !savedBrands.includes(b)) {
      savedBrands.push(b);
      addedBrands.push(b);
    }
  }

  const hasChanges =
    createdCount > 0 || updatedCount > 0 || mode === 'replace_all';

  if (hasChanges) {
    try {
      if (saveTarget === 'draft') {
        saveOrdersDraft(nextRows, nextMatrices, undefined, true);
      } else {
        void captureSafetySnapshot(
          'pre_import',
          `Google Sheets importidan oldin (${mode === 'replace_all' ? 'to‘liq almashtirish' : 'yangilash'})`
        );
        localStorage.setItem(STORAGE_ROWS_KEY, JSON.stringify(nextRows));
        localStorage.setItem(STORAGE_MATRICES_KEY, JSON.stringify(nextMatrices));
      }
      if (addedMonths.length > 0) {
        localStorage.setItem(STORAGE_MONTHS_KEY, JSON.stringify(savedMonths));
      }
      if (addedBrands.length > 0) {
        localStorage.setItem(
          STORAGE_BRANDS_KEY,
          JSON.stringify(Array.from(new Set([...DEFAULT_BRANDS, ...savedBrands])))
        );
      }
    } catch (err) {
      console.warn('Error saving imported Google Sheet orders:', err);
    }

    if (saveTarget === 'draft') {
      if (typeof window !== 'undefined') {
        try {
          window.dispatchEvent(
            new CustomEvent(TEX_ORDERS_DRAFT_UPDATED_EVENT, {
              detail: { createdCount, updatedCount, totalRowsAfter: nextRows.length },
            })
          );
        } catch {
          // ignore event dispatch errors
        }
      }
    } else {
      notifyOrdersStoreUpdated();
      if (typeof window !== 'undefined') {
        try {
          window.dispatchEvent(
            new CustomEvent(TEX_SHEETS_SYNCED_EVENT, {
              detail: { createdCount, updatedCount, totalRowsAfter: nextRows.length },
            })
          );
        } catch {
          // ignore event dispatch errors in non-DOM test runtimes
        }
      }
    }
  }

  return {
    createdCount,
    updatedCount,
    unchangedCount,
    skippedCount,
    totalRowsAfter: nextRows.length,
    addedMonths,
    addedBrands,
    hasChanges,
  };
}

export const CREATED_SHEETS_STORAGE_KEY = 'tex_erp_created_google_sheets';

export function loadCreatedSpreadsheetIds(): string[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(CREATED_SHEETS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(String).filter(Boolean) : [];
  } catch {
    return [];
  }
}

export function registerCreatedSpreadsheetId(spreadsheetId: string): void {
  const clean = (spreadsheetId || '').trim();
  if (!clean) return;
  try {
    if (typeof localStorage === 'undefined') return;
    const prev = loadCreatedSpreadsheetIds();
    if (!prev.includes(clean)) {
      localStorage.setItem(
        CREATED_SHEETS_STORAGE_KEY,
        JSON.stringify([clean, ...prev].slice(0, 200))
      );
    }
  } catch {
    // ignore storage failures
  }
}

export function unregisterDeletedSpreadsheetIds(spreadsheetIds: string[]): void {
  const removeSet = new Set(spreadsheetIds.map((s) => s.trim()).filter(Boolean));
  if (removeSet.size === 0) return;
  try {
    if (typeof localStorage === 'undefined') return;
    const prev = loadCreatedSpreadsheetIds();
    const next = prev.filter((id) => !removeSet.has(id));
    localStorage.setItem(CREATED_SHEETS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage failures
  }
}

export function buildErpSheetExportMatrix(
  ledgerRows: FactoryLedgerRow[],
  lang: Language = 'uz',
  includeSampleWhenEmpty = true,
  stage: ErpStageKey = 'all',
  matrices: Record<string, OrderSizeMatrix> = {}
): any[][] {
  if (stage === 'all') {
    const headers =
      lang === 'uz' ? ERP_SHEET_TEMPLATE_HEADERS_UZ : ERP_SHEET_TEMPLATE_HEADERS_RU;

    if (ledgerRows.length === 0) {
      if (!includeSampleWhenEmpty) return [headers];
      return [
        headers,
        [
          DEFAULT_MONTHS[2] || 'Ноябрь 2026',
          'Texnoavia',
          'MOS-701',
          'Куртка Рабочая',
          'Т.синий',
          'TQ-001',
          '170-176',
          500,
          500,
          450,
          320,
          200,
          2,
          0,
          lang === 'uz' ? 'Namuna qator (o‘zgartiring)' : 'Пример строки (отредактируйте)',
        ],
      ];
    }

    const rows = ledgerRows.map((r) => [
      r.month || '',
      r.brand || '',
      r.orderNo || '',
      r.model || '',
      r.color || '',
      r.colorCode || '',
      r.rost || '',
      r.qtyOrder || 0,
      r.qtyCut || 0,
      r.qtyDistribution || 0,
      r.qtySewing || 0,
      r.qtyPackaging || 0,
      r.qtyDefect || 0,
      r.qtyShipped || 0,
      r.notes || '',
    ]);

    return [headers, ...rows];
  }

  const stageDef = getErpStageDefinition(stage);
  const stageField = stageDef.qtyField || 'qtyOrder';
  const stageLabel = lang === 'uz' ? ERP_FIELD_LABELS[stageField].uz : ERP_FIELD_LABELS[stageField].ru;

  // Determine size columns if this stage supports size matrices
  let sizeCols: string[] = [];
  if (stageDef.supportsSizes) {
    const collected = new Set<string>();
    for (const r of ledgerRows) {
      const m = matrices[r.id];
      if (m && Array.isArray(m.sizes)) {
        m.sizes.forEach((s) => collected.add(s));
      }
    }
    sizeCols = collected.size > 0 ? Array.from(collected) : ['XS', 'S', 'M', 'L', 'XL', '2XL', '3XL'];
  }

  const baseHeaders =
    lang === 'uz'
      ? ['Oy', 'Brend', 'Zakaz№', 'Model', 'Rang', 'Bo‘y (Rost)', stageLabel]
      : ['Месяц', 'Бренд', 'Заказ№', 'Модель', 'Цвет', 'Рост', stageLabel];
  const noteHeader = lang === 'uz' ? 'Izoh' : 'Примечание';
  const headers = [...baseHeaders, ...sizeCols, noteHeader];

  if (ledgerRows.length === 0) {
    if (!includeSampleWhenEmpty) return [headers];
    const sampleStageQty = stage === 'defect' ? 2 : stage === 'shipped' ? 100 : 350;
    const sampleSizeVals = sizeCols.map((_, idx) => (idx < 5 ? 70 : 0));
    return [
      headers,
      [
        DEFAULT_MONTHS[2] || 'Ноябрь 2026',
        'Texnoavia',
        'MOS-701',
        'Куртка Рабочая',
        'Т.синий',
        '170-176',
        sampleStageQty,
        ...sampleSizeVals,
        lang === 'uz'
          ? `${stageDef.labelUz} uchun namuna`
          : `Пример для этапа «${stageDef.labelRu}»`,
      ],
    ];
  }

  const rows = ledgerRows.map((r) => {
    const val = Number((r as unknown as Record<string, unknown>)[stageField]) || 0;
    const m = matrices[r.id];
    const sizeCells = sizeCols.map((sz) => {
      if (!stageDef.matrixKey || !m?.values?.[sz]) return 0;
      return Number(m.values[sz][stageDef.matrixKey]) || 0;
    });
    return [
      r.month || '',
      r.brand || '',
      r.orderNo || '',
      r.model || '',
      r.color || '',
      r.rost || '',
      val,
      ...sizeCells,
      r.notes || '',
    ];
  });

  return [headers, ...rows];
}

function buildHeaderStyleRequests(sheetId: number, colCount: number): any[] {
  return [
    {
      updateSheetProperties: {
        properties: {
          sheetId,
          gridProperties: { frozenRowCount: 1 },
        },
        fields: 'gridProperties.frozenRowCount',
      },
    },
    {
      repeatCell: {
        range: {
          sheetId,
          startRowIndex: 0,
          endRowIndex: 1,
          startColumnIndex: 0,
          endColumnIndex: colCount,
        },
        cell: {
          userEnteredFormat: {
            backgroundColor: { red: 0.06, green: 0.09, blue: 0.16 },
            textFormat: {
              foregroundColor: { red: 1, green: 1, blue: 1 },
              bold: true,
              fontSize: 10,
            },
            horizontalAlignment: 'CENTER',
            verticalAlignment: 'MIDDLE',
          },
        },
        fields:
          'userEnteredFormat(backgroundColor,textFormat,horizontalAlignment,verticalAlignment)',
      },
    },
    {
      autoResizeDimensions: {
        dimensions: {
          sheetId,
          dimension: 'COLUMNS',
          startIndex: 0,
          endIndex: colCount,
        },
      },
    },
  ];
}

export async function createErpOrdersTemplateSheet(
  accessToken: string,
  params: {
    title: string;
    sheetTabName?: string;
    templateMode?: 'multi_stage' | ErpStageKey;
    ledgerRows?: FactoryLedgerRow[];
    matrices?: Record<string, OrderSizeMatrix>;
    lang: Language;
  }
): Promise<{
  metadata: GoogleSpreadsheetMetadata;
  sheetUrl: string;
  rowCountWritten: number;
}> {
  const mode = params.templateMode || 'all';
  const matrices = params.matrices || {};
  const ledgerRows = params.ledgerRows || [];

  if (mode === 'multi_stage') {
    const tabDefs = ERP_STAGE_DEFINITIONS;
    const tabTitles = tabDefs.map((d) =>
      params.lang === 'uz' ? d.tabNameUz : d.tabNameRu
    );
    const metadata = await createGoogleSpreadsheet(
      accessToken,
      params.title,
      tabTitles
    );
    registerCreatedSpreadsheetId(metadata.spreadsheetId);

    const valueUpdates: Array<{ range: string; values: any[][] }> = [];
    const styleRequests: any[] = [];
    let totalRowsWritten = 0;

    metadata.sheets.forEach((sh, idx) => {
      const def = tabDefs[idx] || tabDefs[0];
      const shTitle = sh.properties.title;
      const shId = sh.properties.sheetId;
      const matrix = buildErpSheetExportMatrix(
        ledgerRows,
        params.lang,
        true,
        def.key,
        matrices
      );
      valueUpdates.push({
        range: formatA1Range(shTitle, 'A1'),
        values: matrix,
      });
      styleRequests.push(...buildHeaderStyleRequests(shId, matrix[0].length));
      if (idx === 0) totalRowsWritten = Math.max(0, matrix.length - 1);
    });

    await batchUpdateSpreadsheetValues(
      accessToken,
      metadata.spreadsheetId,
      valueUpdates,
      'USER_ENTERED'
    );

    try {
      await batchUpdateSpreadsheet(
        accessToken,
        metadata.spreadsheetId,
        styleRequests
      );
    } catch (err) {
      console.warn('Spreadsheet styling warning:', err);
    }

    return {
      metadata,
      sheetUrl: metadata.spreadsheetUrl || getGoogleSheetWebUrl(metadata.spreadsheetId),
      rowCountWritten: totalRowsWritten,
    };
  }

  const stageDef = getErpStageDefinition(mode);
  const tabName = (
    params.sheetTabName ||
    (params.lang === 'uz' ? stageDef.tabNameUz : stageDef.tabNameRu)
  ).trim();
  const metadata = await createGoogleSpreadsheet(accessToken, params.title, [tabName]);
  registerCreatedSpreadsheetId(metadata.spreadsheetId);
  const actualTab = metadata.sheets[0];
  const actualTabTitle = actualTab?.properties?.title || tabName;
  const actualSheetId = actualTab?.properties?.sheetId ?? 0;

  const matrix = buildErpSheetExportMatrix(
    ledgerRows,
    params.lang,
    true,
    mode,
    matrices
  );

  await updateSpreadsheetValues(
    accessToken,
    metadata.spreadsheetId,
    formatA1Range(actualTabTitle, 'A1'),
    matrix,
    'USER_ENTERED'
  );

  try {
    await batchUpdateSpreadsheet(
      accessToken,
      metadata.spreadsheetId,
      buildHeaderStyleRequests(actualSheetId, matrix[0].length)
    );
  } catch (err) {
    console.warn('Spreadsheet styling warning:', err);
  }

  return {
    metadata,
    sheetUrl: metadata.spreadsheetUrl || getGoogleSheetWebUrl(metadata.spreadsheetId),
    rowCountWritten: matrix.length - 1,
  };
}

export async function exportErpOrdersToSheetTab(
  accessToken: string,
  params: {
    spreadsheetId: string;
    sheetTitle: string;
    ledgerRows: FactoryLedgerRow[];
    lang: Language;
    stage?: ErpStageKey;
    matrices?: Record<string, OrderSizeMatrix>;
  }
): Promise<{ rowCountWritten: number; sheetUrl: string }> {
  const matrix = buildErpSheetExportMatrix(
    params.ledgerRows,
    params.lang,
    false,
    params.stage || 'all',
    params.matrices || {}
  );
  await clearSpreadsheetValues(
    accessToken,
    params.spreadsheetId,
    formatA1Range(params.sheetTitle)
  );
  await updateSpreadsheetValues(
    accessToken,
    params.spreadsheetId,
    formatA1Range(params.sheetTitle, 'A1'),
    matrix,
    'USER_ENTERED'
  );
  return {
    rowCountWritten: Math.max(0, matrix.length - 1),
    sheetUrl: getGoogleSheetWebUrl(params.spreadsheetId),
  };
}

export async function pullAllStageTabsFromSpreadsheet(
  accessToken: string,
  params: {
    spreadsheetId: string;
    mode: SheetImportMode;
    lang: Language;
  }
): Promise<{
  tabsProcessed: Array<{ tabTitle: string; stage: ErpStageKey; created: number; updated: number }>;
  totalCreated: number;
  totalUpdated: number;
  totalRowsAfter: number;
}> {
  const meta = await getSpreadsheetMetadata(accessToken, params.spreadsheetId);
  const stageTabs = meta.sheets
    .map((s) => ({
      title: s.properties.title,
      stage: detectStageFromTabTitle(s.properties.title),
    }))
    .filter((entry) => entry.stage !== 'all' || meta.sheets.length === 1);

  const tabsToPull =
    stageTabs.length > 0
      ? stageTabs
      : [{ title: meta.sheets[0]?.properties?.title || 'ERP Orders', stage: 'all' as ErpStageKey }];

  // Import order -> cutting -> distribution -> sewing -> packaging -> defect -> shipped
  const orderPriority: Record<ErpStageKey, number> = {
    all: 0,
    order: 1,
    cutting: 2,
    distribution: 3,
    sewing: 4,
    packaging: 5,
    defect: 6,
    shipped: 7,
  };
  tabsToPull.sort((a, b) => orderPriority[a.stage] - orderPriority[b.stage]);

  let totalCreated = 0;
  let totalUpdated = 0;
  let totalRowsAfter = loadOrdersAndMatrices().rows.length;
  const tabsProcessed: Array<{
    tabTitle: string;
    stage: ErpStageKey;
    created: number;
    updated: number;
  }> = [];

  for (let i = 0; i < tabsToPull.length; i++) {
    const tab = tabsToPull[i];
    const values = await getSpreadsheetValues(
      accessToken,
      meta.spreadsheetId,
      formatA1Range(tab.title, 'A1:AZ500')
    );
    if (!values || values.length <= 1) continue;

    const currentLedger = loadOrdersAndMatrices().rows;
    const analysis = analyzeSheetHeaders(values, undefined, tab.stage);
    const parsed = parseSheetRowsToErpOrders({
      values,
      headerRowIndex: analysis.headerRowIndex,
      mapping: analysis.mapping,
      sizeColumns: analysis.sizeColumns,
      existingRows: currentLedger,
      lang: params.lang,
      targetStage: tab.stage,
      mappedFields: analysis.mappedFields,
    });

    if (parsed.every((p) => p.action === 'invalid')) continue;

    // Only apply replace_all on the very first tab; subsequent stage tabs merge via upsert
    const tabMode: SheetImportMode =
      i === 0 ? params.mode : params.mode === 'replace_all' ? 'upsert' : params.mode;

    const res = importSheetRowsIntoErpStore(parsed, tabMode, tab.stage);
    totalCreated += res.createdCount;
    totalUpdated += res.updatedCount;
    totalRowsAfter = res.totalRowsAfter;
    tabsProcessed.push({
      tabTitle: tab.title,
      stage: tab.stage,
      created: res.createdCount,
      updated: res.updatedCount,
    });
  }

  return {
    tabsProcessed,
    totalCreated,
    totalUpdated,
    totalRowsAfter,
  };
}

export interface LinkedGoogleSheetSource {
  sourceType: 'sheet' | 'csv';
  spreadsheetId?: string;
  spreadsheetTitle?: string;
  sheetTitle?: string;
  csvUrl?: string;
  lastPulledAt?: string;
  lastPulledCount?: number;
}

export const LINKED_SHEET_STORAGE_KEY = 'tex_erp_linked_google_sheet';
export const TEX_LINKED_SHEET_UPDATED_EVENT = 'tex-erp-linked-sheet-updated';

export function loadLinkedSheetSource(): LinkedGoogleSheetSource | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(LINKED_SHEET_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      return parsed as LinkedGoogleSheetSource;
    }
  } catch {
    // ignore storage failures
  }
  return null;
}

export function saveLinkedSheetSource(source: LinkedGoogleSheetSource): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(LINKED_SHEET_STORAGE_KEY, JSON.stringify(source));
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(TEX_LINKED_SHEET_UPDATED_EVENT));
    }
  } catch {
    // ignore storage failures
  }
}

export function clearLinkedSheetSource(): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(LINKED_SHEET_STORAGE_KEY);
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(TEX_LINKED_SHEET_UPDATED_EVENT));
    }
  } catch {
    // ignore storage failures
  }
}

export function isCsvSourceUrl(input: string): boolean {
  const clean = (input || '').trim().toLowerCase();
  if (!clean.startsWith('http://') && !clean.startsWith('https://')) return false;
  return (
    clean.includes('output=csv') ||
    clean.includes('format=csv') ||
    clean.includes('tqx=out:csv') ||
    /\.csv($|\?)/i.test(clean)
  );
}

export function parseCsvTextToGrid(csvText: string): string[][] {
  const cleaned = (csvText || '').replace(/^\uFEFF/, '');
  if (!cleaned.trim()) return [];

  // Auto-detect delimiter from first non-empty line (comma vs semicolon vs tab)
  const firstLine = cleaned.split(/\r?\n/).find((l) => l.trim().length > 0) || '';
  let delimiter = ',';
  const commaCount = (firstLine.match(/,/g) || []).length;
  const semiCount = (firstLine.match(/;/g) || []).length;
  const tabCount = (firstLine.match(/\t/g) || []).length;
  if (tabCount > commaCount && tabCount > semiCount) delimiter = '\t';
  else if (semiCount > commaCount) delimiter = ';';

  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentCell = '';
  let inQuotes = false;

  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    const next = cleaned[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        currentCell += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        currentCell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      currentRow.push(currentCell.trim());
      currentCell = '';
    } else if (ch === '\r' && next === '\n') {
      currentRow.push(currentCell.trim());
      if (currentRow.some((cell) => cell !== '')) {
        rows.push(currentRow);
      }
      currentRow = [];
      currentCell = '';
      i += 1;
    } else if (ch === '\n' || ch === '\r') {
      currentRow.push(currentCell.trim());
      if (currentRow.some((cell) => cell !== '')) {
        rows.push(currentRow);
      }
      currentRow = [];
      currentCell = '';
    } else {
      currentCell += ch;
    }
  }

  if (currentCell.length > 0 || currentRow.length > 0) {
    currentRow.push(currentCell.trim());
    if (currentRow.some((cell) => cell !== '')) {
      rows.push(currentRow);
    }
  }

  return rows;
}

export async function fetchCsvValuesFromUrl(csvUrl: string): Promise<string[][]> {
  const res = await fetch(csvUrl.trim(), {
    method: 'GET',
    headers: {
      Accept: 'text/csv,text/plain,*/*',
    },
  });
  if (!res.ok) {
    throw new WorkspaceApiError(
      `Failed to fetch CSV (${res.status} ${res.statusText})`,
      res.status
    );
  }
  const text = await res.text();
  if (/^\s*<!doctype html/i.test(text) || /^\s*<html/i.test(text)) {
    throw new WorkspaceApiError(
      'Received HTML instead of CSV. Publish the sheet to web as CSV or use Google Sheets API sign-in.',
      400
    );
  }
  return parseCsvTextToGrid(text);
}

export interface BackgroundSheetPullParams {
  accessToken?: string | null;
  source?: Partial<LinkedGoogleSheetSource> | null;
  existingRows?: FactoryLedgerRow[];
  mode?: SheetImportMode;
  lang?: Language;
  saveTarget?: 'committed' | 'draft';
}

export interface BackgroundSheetPullResult {
  source: LinkedGoogleSheetSource;
  sourceTitle: string;
  tabTitle: string;
  values: any[][];
  parsedRows: ParsedSheetOrderRow[];
  summary: SheetImportSummary;
  syncedAt: string;
}

export async function pullAndSyncFromGoogleSheets(
  params: BackgroundSheetPullParams
): Promise<BackgroundSheetPullResult> {
  const {
    accessToken,
    source,
    mode = 'upsert',
    lang = 'uz',
    saveTarget = 'committed',
  } = params;

  const storedSource = loadLinkedSheetSource();
  const effectiveCsvUrl = source?.csvUrl || (source?.spreadsheetId ? undefined : storedSource?.csvUrl);
  let values: any[][] = [];
  let resolvedSource: LinkedGoogleSheetSource;
  let sourceTitle = '';
  let tabTitle = '';

  if (effectiveCsvUrl && isCsvSourceUrl(effectiveCsvUrl)) {
    values = await fetchCsvValuesFromUrl(effectiveCsvUrl);
    sourceTitle = source?.spreadsheetTitle || storedSource?.spreadsheetTitle || 'Published CSV Sheet';
    tabTitle = 'CSV';
    resolvedSource = {
      sourceType: 'csv',
      csvUrl: effectiveCsvUrl,
      spreadsheetTitle: sourceTitle,
      sheetTitle: tabTitle,
    };
  } else {
    if (!accessToken || !accessToken.trim()) {
      throw new WorkspaceApiError(
        'Google Workspace sign-in is required to fetch private Google Sheets.',
        401,
        'UNAUTHENTICATED'
      );
    }

    let targetId = (source?.spreadsheetId || storedSource?.spreadsheetId || '').trim();
    let preferredTab = (source?.sheetTitle || storedSource?.sheetTitle || '').trim();

    if (!targetId) {
      const driveList = await listGoogleSpreadsheets(accessToken);
      if (driveList.length === 0) {
        throw new WorkspaceApiError(
          lang === 'uz'
            ? 'Google Drive da jadval topilmadi. Avval "ERP Shablon Sheet yaratish" orqali jadval yarating yoki havola kiriting.'
            : 'В Google Drive не найдено таблиц. Создайте шаблон Google Sheet или укажите ссылку.',
          404,
          'NO_SPREADSHEET_FOUND'
        );
      }
      const preferred =
        driveList.find((s) =>
          /tex\s*erp|erp\s*orders|buyurtma|заказ/i.test(s.name || '')
        ) || driveList[0];
      targetId = preferred.id;
    }

    const meta = await getSpreadsheetMetadata(accessToken, targetId);
    const matchingTab =
      meta.sheets.find((s) => s.properties.title === preferredTab) ||
      meta.sheets[0];

    if (!matchingTab) {
      throw new WorkspaceApiError(
        'Spreadsheet has no sheets/tabs.',
        404,
        'NO_SHEET_TABS'
      );
    }

    tabTitle = matchingTab.properties.title;
    sourceTitle = meta.properties.title;
    values = await getSpreadsheetValues(
      accessToken,
      meta.spreadsheetId,
      formatA1Range(tabTitle, 'A1:AZ500')
    );

    resolvedSource = {
      sourceType: 'sheet',
      spreadsheetId: meta.spreadsheetId,
      spreadsheetTitle: sourceTitle,
      sheetTitle: tabTitle,
    };
  }

  const stageFromTab = detectStageFromTabTitle(tabTitle);
  const currentLedger =
    params.existingRows ??
    (saveTarget === 'draft' && loadOrdersDraft().hasDraft
      ? loadOrdersDraft().rows
      : loadOrdersAndMatrices().rows);
  const headerAnalysis = analyzeSheetHeaders(values, undefined, stageFromTab);
  const parsedRows = parseSheetRowsToErpOrders({
    values,
    headerRowIndex: headerAnalysis.headerRowIndex,
    mapping: headerAnalysis.mapping,
    sizeColumns: headerAnalysis.sizeColumns,
    existingRows: currentLedger,
    lang,
    targetStage: stageFromTab,
    mappedFields: headerAnalysis.mappedFields,
  });

  const summary = importSheetRowsIntoErpStore(parsedRows, mode, stageFromTab, { saveTarget });
  const syncedAt = new Date().toISOString();

  const savedSource: LinkedGoogleSheetSource = {
    ...resolvedSource,
    lastPulledAt: syncedAt,
    lastPulledCount: summary.createdCount + summary.updatedCount,
  };
  saveLinkedSheetSource(savedSource);

  return {
    source: savedSource,
    sourceTitle,
    tabTitle,
    values,
    parsedRows,
    summary,
    syncedAt,
  };
}

export const SHEETS_AUTO_SYNC_INTERVAL_MINUTES = 30;
export const SHEETS_AUTO_SYNC_INTERVAL_MS = SHEETS_AUTO_SYNC_INTERVAL_MINUTES * 60 * 1000;
export const SHEETS_AUTO_SYNC_STORAGE_KEY = 'tex_erp_sheets_auto_sync_config';

export interface SheetsAutoSyncConfig {
  enabled: boolean;
  intervalMinutes: number;
  lastSyncAt?: string;
  lastChangeAt?: string;
  lastResultLabel?: string;
}

export function loadSheetsAutoSyncConfig(): SheetsAutoSyncConfig {
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(SHEETS_AUTO_SYNC_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          return {
            enabled: parsed.enabled !== false,
            intervalMinutes:
              Number(parsed.intervalMinutes) > 0
                ? Number(parsed.intervalMinutes)
                : SHEETS_AUTO_SYNC_INTERVAL_MINUTES,
            lastSyncAt: typeof parsed.lastSyncAt === 'string' ? parsed.lastSyncAt : undefined,
            lastChangeAt:
              typeof parsed.lastChangeAt === 'string' ? parsed.lastChangeAt : undefined,
            lastResultLabel:
              typeof parsed.lastResultLabel === 'string' ? parsed.lastResultLabel : undefined,
          };
        }
      }
    }
  } catch {
    // ignore storage failures
  }
  return {
    enabled: true,
    intervalMinutes: SHEETS_AUTO_SYNC_INTERVAL_MINUTES,
  };
}

export function saveSheetsAutoSyncConfig(config: SheetsAutoSyncConfig): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(SHEETS_AUTO_SYNC_STORAGE_KEY, JSON.stringify(config));
    }
  } catch {
    // ignore storage failures
  }
}

export interface StageSheetBinding {
  stage: ErpProductionStageKey;
  enabled: boolean;
  sourceType: 'sheet' | 'csv';
  spreadsheetId?: string;
  spreadsheetTitle?: string;
  sheetTitle?: string;
  csvUrl?: string;
  lastSyncedAt?: string;
  lastSummary?: string;
}

export type StageSheetBindingsMap = Partial<Record<ErpProductionStageKey, StageSheetBinding>>;

export const STAGE_SHEET_BINDINGS_KEY = 'tex_erp_stage_sheet_bindings';
export const TEX_STAGE_BINDINGS_UPDATED_EVENT = 'tex-erp-stage-bindings-updated';

export function loadStageSheetBindings(): StageSheetBindingsMap {
  try {
    if (typeof localStorage === 'undefined') return {};
    const raw = localStorage.getItem(STAGE_SHEET_BINDINGS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      return parsed as StageSheetBindingsMap;
    }
  } catch {
    // ignore storage failures
  }
  return {};
}

export function saveStageSheetBindings(bindings: StageSheetBindingsMap): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STAGE_SHEET_BINDINGS_KEY, JSON.stringify(bindings));
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(TEX_STAGE_BINDINGS_UPDATED_EVENT));
    }
  } catch {
    // ignore storage failures
  }
}

export async function autoMatchStageSpreadsheets(
  accessToken: string,
  existingBindings: StageSheetBindingsMap = {}
): Promise<StageSheetBindingsMap> {
  const spreadsheets = await listGoogleSpreadsheets(accessToken);
  const next: StageSheetBindingsMap = { ...existingBindings };
  const metaCache = new Map<string, GoogleSpreadsheetMetadata>();

  const loadMetaCached = async (id: string): Promise<GoogleSpreadsheetMetadata> => {
    const cached = metaCache.get(id);
    if (cached) return cached;
    const fetched = await getSpreadsheetMetadata(accessToken, id);
    metaCache.set(id, fetched);
    return fetched;
  };

  // 1. First look for dedicated spreadsheets whose filename matches each stage
  for (const stage of PRODUCTION_STAGE_KEYS) {
    const nameMatch = spreadsheets.find(
      (sp) => detectStageFromTabTitle(sp.name || '') === stage
    );
    if (nameMatch) {
      const meta = await loadMetaCached(nameMatch.id);
      const matchingTab =
        meta.sheets.find((s) => detectStageFromTabTitle(s.properties.title) === stage) ||
        meta.sheets[0];
      if (matchingTab) {
        next[stage] = {
          stage,
          enabled: true,
          sourceType: 'sheet',
          spreadsheetId: meta.spreadsheetId,
          spreadsheetTitle: meta.properties.title,
          sheetTitle: matchingTab.properties.title,
        };
      }
    }
  }

  // 2. For any remaining unbound stages, inspect multi-tab ERP workbooks
  const candidateMultiBooks = spreadsheets.filter((sp) =>
    /tex\s*erp|erp|zakaz|buyurtma|заказ|bosqich|этап|производ/i.test(sp.name || '')
  );
  const toInspect = (candidateMultiBooks.length > 0 ? candidateMultiBooks : spreadsheets).slice(
    0,
    6
  );

  for (const book of toInspect) {
    const missingStages = PRODUCTION_STAGE_KEYS.filter((st) => !next[st]?.spreadsheetId && !next[st]?.csvUrl);
    if (missingStages.length === 0) break;

    const meta = await loadMetaCached(book.id);
    for (const stage of missingStages) {
      const tab = meta.sheets.find(
        (s) => detectStageFromTabTitle(s.properties.title) === stage
      );
      if (tab) {
        next[stage] = {
          stage,
          enabled: true,
          sourceType: 'sheet',
          spreadsheetId: meta.spreadsheetId,
          spreadsheetTitle: meta.properties.title,
          sheetTitle: tab.properties.title,
        };
      }
    }
  }

  saveStageSheetBindings(next);
  return next;
}

export interface StageSyncItemResult {
  stage: ErpProductionStageKey;
  sourceTitle: string;
  tabTitle: string;
  status: 'synced' | 'unchanged' | 'skipped' | 'error';
  createdCount: number;
  updatedCount: number;
  unchangedCount: number;
  skippedCount: number;
  syncedOrderNos: string[];
  error?: string;
}

export interface AllStagesSyncReport {
  results: StageSyncItemResult[];
  totalCreated: number;
  totalUpdated: number;
  totalRowsAfter: number;
  hasChanges: boolean;
  syncedAt: string;
}

export async function syncAllConfiguredStageSheets(params: {
  accessToken?: string | null;
  bindings: StageSheetBindingsMap;
  mode?: SheetImportMode;
  lang?: Language;
  onlyStages?: ErpProductionStageKey[];
  saveTarget?: 'committed' | 'draft';
}): Promise<AllStagesSyncReport> {
  const {
    accessToken,
    bindings,
    mode = 'upsert',
    lang = 'uz',
    onlyStages,
    saveTarget = 'committed',
  } = params;

  const effectiveMode: SheetImportMode = mode === 'replace_all' ? 'upsert' : mode;
  const targetStages = (onlyStages && onlyStages.length > 0
    ? PRODUCTION_STAGE_KEYS.filter((s) => onlyStages.includes(s))
    : PRODUCTION_STAGE_KEYS
  ).filter((stage) => {
    const b = bindings[stage];
    return Boolean(b && b.enabled && (b.csvUrl || b.spreadsheetId));
  });

  const results: StageSyncItemResult[] = [];
  const nextBindings: StageSheetBindingsMap = { ...bindings };
  const syncedAt = new Date().toISOString();
  let totalCreated = 0;
  let totalUpdated = 0;
  let totalRowsAfter = loadOrdersAndMatrices().rows.length;

  for (const stage of targetStages) {
    const binding = bindings[stage];
    if (!binding) continue;

    let values: any[][] = [];
    let sourceTitle = binding.spreadsheetTitle || 'Google Sheet';
    let tabTitle = binding.sheetTitle || '';

    try {
      if (binding.sourceType === 'csv' && binding.csvUrl) {
        values = await fetchCsvValuesFromUrl(binding.csvUrl);
        sourceTitle = binding.spreadsheetTitle || 'CSV Sheet';
        tabTitle = 'CSV';
      } else if (binding.spreadsheetId) {
        if (!accessToken || !accessToken.trim()) {
          throw new WorkspaceApiError(
            lang === 'uz'
              ? 'Google Sheets fayllarini o‘qish uchun Google hisobiga kiring.'
              : 'Для чтения Google Sheets войдите в аккаунт Google.',
            401,
            'UNAUTHENTICATED'
          );
        }
        const meta = await getSpreadsheetMetadata(accessToken, binding.spreadsheetId);
        sourceTitle = meta.properties.title;
        const matchedTab =
          (tabTitle
            ? meta.sheets.find((s) => s.properties.title === tabTitle)
            : undefined) ||
          meta.sheets.find((s) => detectStageFromTabTitle(s.properties.title) === stage) ||
          meta.sheets[0];
        if (!matchedTab) {
          results.push({
            stage,
            sourceTitle,
            tabTitle: '',
            status: 'skipped',
            createdCount: 0,
            updatedCount: 0,
            unchangedCount: 0,
            skippedCount: 0,
            syncedOrderNos: [],
          });
          continue;
        }
        tabTitle = matchedTab.properties.title;
        values = await getSpreadsheetValues(
          accessToken,
          meta.spreadsheetId,
          formatA1Range(tabTitle, 'A1:AZ500')
        );
      } else {
        continue;
      }

      if (!values || values.length <= 1) {
        results.push({
          stage,
          sourceTitle,
          tabTitle,
          status: 'skipped',
          createdCount: 0,
          updatedCount: 0,
          unchangedCount: 0,
          skippedCount: 0,
          syncedOrderNos: [],
        });
        continue;
      }

      const draftStore = saveTarget === 'draft' ? loadOrdersDraft() : null;
      const currentRows =
        draftStore && draftStore.hasDraft ? draftStore.rows : loadOrdersAndMatrices().rows;
      const analysis = analyzeSheetHeaders(values, undefined, stage);
      const parsed = parseSheetRowsToErpOrders({
        values,
        headerRowIndex: analysis.headerRowIndex,
        mapping: analysis.mapping,
        sizeColumns: analysis.sizeColumns,
        existingRows: currentRows,
        lang,
        targetStage: stage,
        mappedFields: analysis.mappedFields,
      });

      const summary = importSheetRowsIntoErpStore(parsed, effectiveMode, stage, { saveTarget });
      totalCreated += summary.createdCount;
      totalUpdated += summary.updatedCount;
      totalRowsAfter = summary.totalRowsAfter;

      const syncedOrderNos = Array.from(
        new Set(
          parsed
            .filter((p) => p.action !== 'invalid' && p.row.orderNo)
            .map((p) => p.row.orderNo)
        )
      );

      const status = summary.hasChanges ? 'synced' : 'unchanged';
      const summaryLabel = summary.hasChanges
        ? `+${summary.createdCount} / ~${summary.updatedCount}`
        : lang === 'uz'
          ? 'Dolzarb'
          : 'Актуально';

      nextBindings[stage] = {
        ...binding,
        spreadsheetTitle: sourceTitle,
        sheetTitle: tabTitle,
        lastSyncedAt: syncedAt,
        lastSummary: summaryLabel,
      };

      results.push({
        stage,
        sourceTitle,
        tabTitle,
        status,
        createdCount: summary.createdCount,
        updatedCount: summary.updatedCount,
        unchangedCount: summary.unchangedCount,
        skippedCount: summary.skippedCount,
        syncedOrderNos,
      });
    } catch (err: any) {
      if (err?.isUnauthorized) {
        throw err;
      }
      results.push({
        stage,
        sourceTitle,
        tabTitle,
        status: 'error',
        createdCount: 0,
        updatedCount: 0,
        unchangedCount: 0,
        skippedCount: 0,
        syncedOrderNos: [],
        error: err?.message || 'Unknown error',
      });
    }
  }

  saveStageSheetBindings(nextBindings);

  return {
    results,
    totalCreated,
    totalUpdated,
    totalRowsAfter,
    hasChanges: totalCreated > 0 || totalUpdated > 0,
    syncedAt,
  };
}

export function buildFiveStageExcelExportMatrix(
  ledgerRows: FactoryLedgerRow[],
  matrices: Record<string, OrderSizeMatrix>,
  lang: Language = 'ru',
  stages?: Array<'order' | 'cut' | 'dist' | 'sew' | 'pack'>,
  explicitSizes?: string[]
): { aoa: any[][]; sizes: string[] } {
  const isUz = lang === 'uz';
  const activeStages: Array<'order' | 'cut' | 'dist' | 'sew' | 'pack'> =
    stages && stages.length > 0 ? stages : ['order', 'cut', 'dist', 'sew', 'pack'];
  const stageLabels: Record<'order' | 'cut' | 'dist' | 'sew' | 'pack', string> = {
    order: isUz ? 'Zakaz' : 'Заказ',
    cut: isUz ? 'Bichuv' : 'Крой',
    dist: isUz ? 'Taqsimot' : 'Раздача',
    sew: isUz ? 'Tikuv' : 'Пошив',
    pack: isUz ? 'Qadoqlash' : 'Упаковка',
  };

  const populatedSet = new Set<string>();
  const fallbackMatrixSet = new Set<string>();
  ledgerRows.forEach((r) => {
    const m = matrices[r.id];
    if (!m) return;
    getPopulatedSizes(m).forEach((s) => populatedSet.add(s));
    if (Array.isArray(m.sizes)) {
      m.sizes.forEach((s) => {
        const clean = String(s || '').trim();
        if (clean) fallbackMatrixSet.add(clean);
      });
    }
  });
  const sizes =
    populatedSet.size > 0
      ? Array.from(populatedSet)
      : explicitSizes && explicitSizes.length > 0
      ? Array.from(new Set(explicitSizes.map((s) => s.trim()).filter(Boolean)))
      : Array.from(fallbackMatrixSet);

  const headers = [
    '№',
    isUz ? 'Oy' : 'Месяц',
    isUz ? 'Brend' : 'Бренд',
    isUz ? 'Zakaz №' : 'Заказ №',
    isUz ? 'Model' : 'Модель',
    isUz ? 'Rang' : 'Цвет',
    isUz ? 'Artikul' : 'Артикул',
    isUz ? 'Rost' : 'Рост',
    isUz ? 'Bosqich' : 'Этап',
    ...sizes,
    isUz ? 'JAMI' : 'ВСЕГО',
    isUz ? 'Brak' : 'Брак',
    isUz ? "Jo'nat." : 'Отгр.',
    isUz ? 'Qoldiq' : 'Остаток',
    'Закр%',
    isUz ? 'Izoh' : 'Примечание',
  ];

  const body: any[][] = [];
  ledgerRows.forEach((r, idx) => {
    const m = matrices[r.id];
    const closePct =
      r.qtyDistribution > 0
        ? Math.round((r.qtyTotalPack / r.qtyDistribution) * 100)
        : r.qtyOrder > 0
          ? Math.round((r.qtyPackaging / r.qtyOrder) * 100)
          : 0;

    activeStages.forEach((st, stIdx) => {
      const sizeCells = sizes.map((sz) => Number(m?.values?.[sz]?.[st]) || 0);
      const rowTotal = sizeCells.reduce((a, b) => a + b, 0);
      body.push([
        stIdx === 0 ? idx + 1 : '',
        stIdx === 0 ? r.month || '' : '',
        stIdx === 0 ? r.brand || '' : '',
        stIdx === 0 ? r.orderNo || '' : '',
        stIdx === 0 ? r.model || '' : '',
        stIdx === 0 ? r.color || '' : '',
        stIdx === 0 ? r.colorCode || '' : '',
        stIdx === 0 ? r.rost || '' : '',
        stageLabels[st],
        ...sizeCells,
        rowTotal,
        stIdx === 0 ? r.qtyDefect || 0 : '',
        stIdx === 0 ? r.qtyShipped || 0 : '',
        stIdx === 0 ? r.qtyStock || 0 : '',
        stIdx === 0 ? `${closePct}%` : '',
        stIdx === 0 ? r.notes || '' : '',
      ]);
    });
  });

  return { aoa: [headers, ...body], sizes };
}

export async function pushErpSelectedTableToGoogleSheets(
  accessToken: string,
  params: {
    title: string;
    ledgerRows: FactoryLedgerRow[];
    matrices: Record<string, OrderSizeMatrix>;
    lang: Language;
    stages?: Array<'order' | 'cut' | 'dist' | 'sew' | 'pack'>;
    sizes?: string[];
  }
): Promise<{
  metadata: GoogleSpreadsheetMetadata;
  sheetUrl: string;
  rowCountWritten: number;
}> {
  const { aoa } = buildFiveStageExcelExportMatrix(
    params.ledgerRows,
    params.matrices,
    params.lang,
    params.stages,
    params.sizes
  );
  const tabTitle = params.lang === 'uz' ? 'Zakazlar_5_Bosqich' : 'Заказы_5_Этапов';
  const metadata = await createGoogleSpreadsheet(accessToken, params.title, [tabTitle]);
  registerCreatedSpreadsheetId(metadata.spreadsheetId);

  const actualTab = metadata.sheets[0];
  const actualTabTitle = actualTab?.properties?.title || tabTitle;
  const actualSheetId = actualTab?.properties?.sheetId ?? 0;

  await updateSpreadsheetValues(
    accessToken,
    metadata.spreadsheetId,
    formatA1Range(actualTabTitle, 'A1'),
    aoa,
    'USER_ENTERED'
  );

  try {
    await batchUpdateSpreadsheet(
      accessToken,
      metadata.spreadsheetId,
      buildHeaderStyleRequests(actualSheetId, aoa[0].length)
    );
  } catch (err) {
    console.warn('Spreadsheet styling warning:', err);
  }

  return {
    metadata,
    sheetUrl: metadata.spreadsheetUrl || getGoogleSheetWebUrl(metadata.spreadsheetId),
    rowCountWritten: Math.max(0, aoa.length - 1),
  };
}

export const googleSheetsService = {
  extractSpreadsheetId,
  getGoogleSheetWebUrl,
  isCsvSourceUrl,
  parseCsvTextToGrid,
  fetchCsvValuesFromUrl,
  loadLinkedSheetSource,
  saveLinkedSheetSource,
  clearLinkedSheetSource,
  loadStageSheetBindings,
  saveStageSheetBindings,
  autoMatchStageSpreadsheets,
  syncAllConfiguredStageSheets,
  loadCreatedSpreadsheetIds,
  registerCreatedSpreadsheetId,
  unregisterDeletedSpreadsheetIds,
  loadSheetsAutoSyncConfig,
  saveSheetsAutoSyncConfig,
  pullAndSyncFromGoogleSheets,
  pullAllStageTabsFromSpreadsheet,
  listSpreadsheets: listGoogleSpreadsheets,
  deleteSpreadsheet: deleteGoogleSpreadsheet,
  deleteSpreadsheetsBulk: deleteGoogleSpreadsheetsBulk,
  getMetadata: getSpreadsheetMetadata,
  getValues: getSpreadsheetValues,
  createSpreadsheet: createGoogleSpreadsheet,
  createErpTemplate: createErpOrdersTemplateSheet,
  exportErpOrdersToSheetTab,
  buildFiveStageExcelExportMatrix,
  pushErpSelectedTableToGoogleSheets,
  detectStageFromTabTitle,
  analyzeHeaders: analyzeSheetHeaders,
  parseRows: parseSheetRowsToErpOrders,
  importIntoErpStore: importSheetRowsIntoErpStore,
  buildExportMatrix: buildErpSheetExportMatrix,
};

export default googleSheetsService;

