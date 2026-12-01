import { Language } from '../locales';
import { Order, OrderStatus } from '../types';
import {
  FactoryLedgerRow,
  OrderSizeMatrix,
  SIZE_PRESETS,
  SizeCellValues,
  getEffectiveDisplaySizes,
  normalizePresetId,
} from './ordersSizeStore';
import {
  GoogleDocDetail,
  batchUpdateGoogleDoc,
  createGoogleDoc,
  getGoogleDoc,
} from './workspaceApis';

export interface ReportOrderChoice {
  orderKey: string;
  orderNo: string;
  brand: string;
  model: string;
  month: string;
  variantCount: number;
  qtyOrder: number;
  qtyPackaging: number;
  status: OrderStatus;
}

export interface OrderVariantReportRow {
  rowId: string;
  color: string;
  colorCode: string;
  rost: string;
  status: OrderStatus;
  qtyOrder: number;
  qtyCut: number;
  qtyDistribution: number;
  qtySewing: number;
  qtyPackaging: number;
  qtyDefect: number;
  qtyTotalPack: number;
  difference: number;
  qtyShipped: number;
  qtyStock: number;
  percent: number;
  notes: string;
}

export interface SizeMatrixStageRow {
  key: keyof SizeCellValues;
  label: string;
  bySize: Record<string, number>;
  total: number;
}

export interface SizeMatrixReportBlock {
  rowId: string;
  title: string;
  presetLabel: string;
  sizes: string[];
  stages: SizeMatrixStageRow[];
  defect: number;
}

export interface OrderProductionReportModel {
  orderNo: string;
  model: string;
  brand: string;
  month: string;
  customerName: string;
  deadline: string;
  status: OrderStatus;
  statusLabel: string;
  reportDate: string;
  reportTimestamp: string;
  notes: string;
  documentTitle: string;
  totals: {
    qtyOrder: number;
    qtyCut: number;
    qtyDistribution: number;
    qtySewing: number;
    qtyPackaging: number;
    qtyDefect: number;
    qtyTotalPack: number;
    difference: number;
    qtyShipped: number;
    qtyStock: number;
    cutPercent: number;
    completionPercent: number;
    defectPercent: number;
  };
  variants: OrderVariantReportRow[];
  sizeMatrices: SizeMatrixReportBlock[];
}

export function getStatusLabel(status: OrderStatus, lang: Language): string {
  const isUz = lang === 'uz';
  switch (status) {
    case 'yangi':
      return isUz ? 'Yangi (Kutilmoqda)' : 'Новый (Ожидание)';
    case 'bichuv':
      return isUz ? 'Bichuv (Kroy)' : 'Крой (Раскрой)';
    case 'tikuv':
      return isUz ? 'Tikuv (Poshiv)' : 'Пошив (Швейный цех)';
    case 'qadoqlash':
      return isUz ? 'Qadoqlash (Upakovka)' : 'Упаковка и ОТК';
    case 'yakunlandi':
      return isUz ? 'Yakunlandi (Otgruzka)' : 'Завершён (Отгружен)';
    case 'bekor_qilindi':
      return isUz ? 'Bekor qilindi' : 'Отменён';
    default:
      return String(status);
  }
}

export function inferStatusFromQuantities(metrics: {
  qtyOrder: number;
  qtyCut: number;
  qtyDistribution: number;
  qtySewing: number;
  qtyPackaging: number;
  qtyShipped: number;
}): OrderStatus {
  if (metrics.qtyOrder > 0 && metrics.qtyShipped >= metrics.qtyOrder) {
    return 'yakunlandi';
  }
  if (metrics.qtyPackaging > 0) return 'qadoqlash';
  if (metrics.qtySewing > 0 || metrics.qtyDistribution > 0) return 'tikuv';
  if (metrics.qtyCut > 0) return 'bichuv';
  return 'yangi';
}

function fmtNum(n: number): string {
  return Math.round(n || 0)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
}

export function getReportOrderChoices(
  orders: Order[],
  ledgerRows: FactoryLedgerRow[]
): ReportOrderChoice[] {
  const grouped = new Map<string, ReportOrderChoice>();

  for (const row of ledgerRows) {
    const rawOrderNo = (row.orderNo || '').trim();
    if (!rawOrderNo) continue;
    const key = rawOrderNo.toUpperCase();
    const existing = grouped.get(key);
    if (!existing) {
      grouped.set(key, {
        orderKey: rawOrderNo,
        orderNo: rawOrderNo,
        brand: (row.brand || '').trim(),
        model: (row.model || '').trim(),
        month: (row.month || '').trim(),
        variantCount: 1,
        qtyOrder: Number(row.qtyOrder) || 0,
        qtyPackaging: Number(row.qtyPackaging) || 0,
        status: inferStatusFromQuantities({
          qtyOrder: Number(row.qtyOrder) || 0,
          qtyCut: Number(row.qtyCut) || 0,
          qtyDistribution: Number(row.qtyDistribution) || 0,
          qtySewing: Number(row.qtySewing) || 0,
          qtyPackaging: Number(row.qtyPackaging) || 0,
          qtyShipped: Number(row.qtyShipped) || 0,
        }),
      });
    } else {
      existing.variantCount += 1;
      existing.qtyOrder += Number(row.qtyOrder) || 0;
      existing.qtyPackaging += Number(row.qtyPackaging) || 0;
      if (!existing.brand && row.brand) existing.brand = row.brand.trim();
      if (!existing.model && row.model) existing.model = row.model.trim();
      if (!existing.month && row.month) existing.month = row.month.trim();
    }
  }

  // Re-evaluate aggregate status for ledger groups
  for (const [key, choice] of grouped.entries()) {
    const groupRows = ledgerRows.filter(
      (r) => (r.orderNo || '').trim().toUpperCase() === key
    );
    const agg = groupRows.reduce(
      (acc, r) => ({
        qtyOrder: acc.qtyOrder + (Number(r.qtyOrder) || 0),
        qtyCut: acc.qtyCut + (Number(r.qtyCut) || 0),
        qtyDistribution: acc.qtyDistribution + (Number(r.qtyDistribution) || 0),
        qtySewing: acc.qtySewing + (Number(r.qtySewing) || 0),
        qtyPackaging: acc.qtyPackaging + (Number(r.qtyPackaging) || 0),
        qtyShipped: acc.qtyShipped + (Number(r.qtyShipped) || 0),
      }),
      {
        qtyOrder: 0,
        qtyCut: 0,
        qtyDistribution: 0,
        qtySewing: 0,
        qtyPackaging: 0,
        qtyShipped: 0,
      }
    );
    choice.status = inferStatusFromQuantities(agg);
  }

  // Fallback for standalone Orders not present in ledgerRows
  for (const ord of orders) {
    const rawOrderNo = (ord.mosCode || ord.orderNumber || '').trim();
    if (!rawOrderNo) continue;
    const key = rawOrderNo.toUpperCase();
    if (grouped.has(key)) continue;
    grouped.set(key, {
      orderKey: ord.id || rawOrderNo,
      orderNo: rawOrderNo,
      brand: (ord.brandName || '').trim(),
      model: (ord.modelCode || ord.productType || '').trim(),
      month: (ord.deadline || ord.customerName || '').trim(),
      variantCount: ord.colorVariants?.length || 1,
      qtyOrder: Number(ord.qtyOrder) || 0,
      qtyPackaging: Number(ord.qtyPackaging) || 0,
      status: ord.status,
    });
  }

  return Array.from(grouped.values()).sort((a, b) =>
    a.orderNo.localeCompare(b.orderNo)
  );
}

function getStageLabels(lang: Language): Record<keyof SizeCellValues, string> {
  if (lang === 'uz') {
    return {
      order: 'Buyurtma',
      cut: 'Kroy (Bichuv)',
      dist: 'Taqsimot',
      sew: 'Tikuv',
      pack: 'Qadoq (1-nav)',
    };
  }
  return {
    order: 'Заказ',
    cut: 'Крой',
    dist: 'Раздача',
    sew: 'Пошив',
    pack: 'Упаковка',
  };
}

function buildMatrixBlockFromStore(
  row: FactoryLedgerRow,
  matrix: OrderSizeMatrix | undefined,
  lang: Language
): SizeMatrixReportBlock | null {
  if (!matrix || !Array.isArray(matrix.sizes) || matrix.sizes.length === 0) {
    return null;
  }

  const effectiveSizes = getEffectiveDisplaySizes(matrix);
  const sizes = effectiveSizes.length > 0 ? effectiveSizes : matrix.sizes;
  const stageLabels = getStageLabels(lang);
  const stageOrder: Array<keyof SizeCellValues> = ['order', 'cut', 'dist', 'sew', 'pack'];

  const stages: SizeMatrixStageRow[] = stageOrder.map((key) => {
    const bySize: Record<string, number> = {};
    let total = 0;
    for (const sz of sizes) {
      const val = Number(matrix.values?.[sz]?.[key]) || 0;
      bySize[sz] = val;
      total += val;
    }
    return {
      key,
      label: stageLabels[key],
      bySize,
      total,
    };
  });

  const normalizedPreset = normalizePresetId(matrix.presetId);
  const presetLabel =
    normalizedPreset === 'custom'
      ? lang === 'uz'
        ? 'Maxsus o‘lchamlar'
        : 'Свои размеры'
      : SIZE_PRESETS[normalizedPreset]?.shortLabel || normalizedPreset;

  const colorName =
    (row.color || '').trim() || (lang === 'uz' ? 'Rangsiz' : 'Без цвета');
  const titleParts = [
    row.colorCode ? `${colorName} (${row.colorCode})` : colorName,
    row.rost
      ? `${lang === 'uz' ? 'Bo‘y' : 'Рост'}: ${row.rost}`
      : '',
  ].filter(Boolean);

  return {
    rowId: row.id,
    title: titleParts.join(' • '),
    presetLabel,
    sizes,
    stages,
    defect: Number(matrix.defect ?? row.qtyDefect) || 0,
  };
}

function buildMatrixBlockFromOrderFallback(
  order: Order,
  lang: Language
): SizeMatrixReportBlock[] {
  const stageLabels = getStageLabels(lang);

  if (Array.isArray(order.colorVariants) && order.colorVariants.length > 0) {
    return order.colorVariants
      .map((variant, idx) => {
        const sizeSet = new Set<string>([
          ...Object.keys(variant.sizes || {}),
          ...Object.keys(variant.raskroySizes || {}),
          ...Object.keys(variant.razdachaSizes || {}),
          ...Object.keys(variant.poshivSizes || {}),
          ...Object.keys(variant.upakovkaSizes || {}),
        ]);
        const sizes = Array.from(sizeSet);
        if (sizes.length === 0) return null;

        const mapForStage = (key: keyof SizeCellValues): Record<string, number> => {
          switch (key) {
            case 'order':
              return variant.sizes || {};
            case 'cut':
              return variant.raskroySizes || {};
            case 'dist':
              return variant.razdachaSizes || {};
            case 'sew':
              return variant.poshivSizes || {};
            case 'pack':
              return variant.upakovkaSizes || {};
          }
        };

        const stages: SizeMatrixStageRow[] = (
          ['order', 'cut', 'dist', 'sew', 'pack'] as Array<keyof SizeCellValues>
        ).map((key) => {
          const src = mapForStage(key);
          const bySize: Record<string, number> = {};
          let total = 0;
          for (const sz of sizes) {
            const v = Number(src[sz]) || 0;
            bySize[sz] = v;
            total += v;
          }
          return { key, label: stageLabels[key], bySize, total };
        });

        return {
          rowId: `${order.id}-v-${idx}`,
          title: variant.colorCode
            ? `${variant.color} (${variant.colorCode})`
            : variant.color,
          presetLabel: lang === 'uz' ? 'Buyurtma o‘lchamlari' : 'Размерная сетка',
          sizes,
          stages,
          defect: Number(variant.brakQty) || 0,
        };
      })
      .filter((x): x is SizeMatrixReportBlock => Boolean(x));
  }

  const sizeSet = new Set<string>([
    ...Object.keys(order.sizes || {}),
    ...Object.keys(order.raskroySizes || {}),
    ...Object.keys(order.razdachaSizes || {}),
    ...Object.keys(order.poshivSizes || {}),
    ...Object.keys(order.upakovkaSizes || {}),
  ]);
  const sizes = Array.from(sizeSet);
  if (sizes.length === 0) return [];

  const stages: SizeMatrixStageRow[] = (
    ['order', 'cut', 'dist', 'sew', 'pack'] as Array<keyof SizeCellValues>
  ).map((key) => {
    const src =
      key === 'order'
        ? order.sizes || {}
        : key === 'cut'
          ? order.raskroySizes || {}
          : key === 'dist'
            ? order.razdachaSizes || {}
            : key === 'sew'
              ? order.poshivSizes || {}
              : order.upakovkaSizes || {};
    const bySize: Record<string, number> = {};
    let total = 0;
    for (const sz of sizes) {
      const v = Number(src[sz]) || 0;
      bySize[sz] = v;
      total += v;
    }
    return { key, label: stageLabels[key], bySize, total };
  });

  return [
    {
      rowId: order.id,
      title: order.colorCode ? `${order.color} (${order.colorCode})` : order.color || order.mosCode,
      presetLabel: lang === 'uz' ? 'Buyurtma o‘lchamlari' : 'Размерная сетка',
      sizes,
      stages,
      defect: Number(order.qtyDefect) || 0,
    },
  ];
}

export function buildOrderProductionReportModel(
  orderNoOrId: string,
  orders: Order[],
  ledgerRows: FactoryLedgerRow[],
  sizeMatrices: Record<string, OrderSizeMatrix>,
  lang: Language,
  now: Date = new Date()
): OrderProductionReportModel | null {
  const needle = orderNoOrId.trim();
  if (!needle) return null;
  const upperNeedle = needle.toUpperCase();

  let matchedRows = ledgerRows.filter(
    (r) =>
      r.id === needle || (r.orderNo || '').trim().toUpperCase() === upperNeedle
  );

  const directOrderMatch =
    orders.find(
      (o) =>
        o.id === needle ||
        (o.mosCode || '').trim().toUpperCase() === upperNeedle ||
        (o.orderNumber || '').trim().toUpperCase() === upperNeedle
    ) || null;

  // If matched by a row id, pull sibling color rows with same orderNo
  if (matchedRows.length === 1) {
    const siblingOrderNo = (matchedRows[0].orderNo || '').trim().toUpperCase();
    if (siblingOrderNo) {
      const allSameOrder = ledgerRows.filter(
        (r) => (r.orderNo || '').trim().toUpperCase() === siblingOrderNo
      );
      if (allSameOrder.length > 1) {
        matchedRows = allSameOrder;
      }
    }
  } else if (matchedRows.length === 0 && directOrderMatch) {
    const key = (directOrderMatch.mosCode || directOrderMatch.orderNumber || '')
      .trim()
      .toUpperCase();
    if (key) {
      matchedRows = ledgerRows.filter(
        (r) => (r.orderNo || '').trim().toUpperCase() === key
      );
    }
  }

  if (matchedRows.length === 0 && !directOrderMatch) {
    return null;
  }

  const locale = lang === 'uz' ? 'uz-UZ' : 'ru-RU';
  const reportDate = now.toLocaleDateString(locale);
  const reportTimestamp = now.toLocaleString(locale);

  if (matchedRows.length > 0) {
    const head = matchedRows[0];
    const orderNo = (head.orderNo || directOrderMatch?.mosCode || directOrderMatch?.orderNumber || needle).trim();
    const model =
      matchedRows.find((r) => r.model?.trim())?.model.trim() ||
      directOrderMatch?.modelCode ||
      '—';
    const brand =
      matchedRows.find((r) => r.brand?.trim())?.brand?.trim() ||
      directOrderMatch?.brandName ||
      '—';
    const month =
      matchedRows.find((r) => r.month?.trim())?.month?.trim() ||
      directOrderMatch?.deadline ||
      '—';
    const uniqueNotes = Array.from(
      new Set(
        matchedRows
          .map((r) => (r.notes || '').trim())
          .concat(directOrderMatch?.notes?.trim() || '')
          .filter(Boolean)
      )
    );

    const variants: OrderVariantReportRow[] = matchedRows.map((row) => {
      const qtyOrder = Number(row.qtyOrder) || 0;
      const qtyCut = Number(row.qtyCut) || 0;
      const qtyDistribution = Number(row.qtyDistribution) || 0;
      const qtySewing = Number(row.qtySewing) || 0;
      const qtyPackaging = Number(row.qtyPackaging) || 0;
      const qtyDefect = Number(row.qtyDefect) || 0;
      const qtyTotalPack = qtyPackaging + qtyDefect;
      const difference = qtyDistribution - qtyTotalPack;
      const qtyShipped = Number(row.qtyShipped) || 0;
      const qtyStock = Math.max(0, qtyPackaging - qtyShipped);
      const percent =
        qtyDistribution > 0
          ? Math.round((qtyTotalPack / qtyDistribution) * 100)
          : qtyOrder > 0
            ? Math.round((qtyPackaging / qtyOrder) * 100)
            : 0;
      return {
        rowId: row.id,
        color: row.color || (lang === 'uz' ? 'Rangsiz' : 'Без цвета'),
        colorCode: row.colorCode || '',
        rost: row.rost || '',
        status: inferStatusFromQuantities({
          qtyOrder,
          qtyCut,
          qtyDistribution,
          qtySewing,
          qtyPackaging,
          qtyShipped,
        }),
        qtyOrder,
        qtyCut,
        qtyDistribution,
        qtySewing,
        qtyPackaging,
        qtyDefect,
        qtyTotalPack,
        difference,
        qtyShipped,
        qtyStock,
        percent,
        notes: row.notes || '',
      };
    });

    const totalsAcc = variants.reduce(
      (acc, v) => ({
        qtyOrder: acc.qtyOrder + v.qtyOrder,
        qtyCut: acc.qtyCut + v.qtyCut,
        qtyDistribution: acc.qtyDistribution + v.qtyDistribution,
        qtySewing: acc.qtySewing + v.qtySewing,
        qtyPackaging: acc.qtyPackaging + v.qtyPackaging,
        qtyDefect: acc.qtyDefect + v.qtyDefect,
        qtyTotalPack: acc.qtyTotalPack + v.qtyTotalPack,
        difference: acc.difference + v.difference,
        qtyShipped: acc.qtyShipped + v.qtyShipped,
        qtyStock: acc.qtyStock + v.qtyStock,
      }),
      {
        qtyOrder: 0,
        qtyCut: 0,
        qtyDistribution: 0,
        qtySewing: 0,
        qtyPackaging: 0,
        qtyDefect: 0,
        qtyTotalPack: 0,
        difference: 0,
        qtyShipped: 0,
        qtyStock: 0,
      }
    );

    const cutPercent =
      totalsAcc.qtyOrder > 0
        ? Math.round((totalsAcc.qtyCut / totalsAcc.qtyOrder) * 100)
        : 0;
    const completionPercent =
      totalsAcc.qtyDistribution > 0
        ? Math.round((totalsAcc.qtyTotalPack / totalsAcc.qtyDistribution) * 100)
        : totalsAcc.qtyOrder > 0
          ? Math.round((totalsAcc.qtyPackaging / totalsAcc.qtyOrder) * 100)
          : 0;
    const defectPercent =
      totalsAcc.qtyDistribution > 0
        ? Number(((totalsAcc.qtyDefect / totalsAcc.qtyDistribution) * 100).toFixed(1))
        : 0;

    const status = inferStatusFromQuantities(totalsAcc);
    const matrixBlocks = matchedRows
      .map((row) => buildMatrixBlockFromStore(row, sizeMatrices[row.id], lang))
      .filter((b): b is SizeMatrixReportBlock => Boolean(b));

    const documentTitle =
      lang === 'uz'
        ? `Tex ERP Hisobot — ${orderNo} (${reportDate})`
        : `Tex ERP Отчёт — ${orderNo} (${reportDate})`;

    return {
      orderNo,
      model,
      brand,
      month,
      customerName: directOrderMatch?.customerName || month || '—',
      deadline: directOrderMatch?.deadline || month || '—',
      status,
      statusLabel: getStatusLabel(status, lang),
      reportDate,
      reportTimestamp,
      notes: uniqueNotes.join(' | ') || '—',
      documentTitle,
      totals: {
        ...totalsAcc,
        cutPercent,
        completionPercent,
        defectPercent,
      },
      variants,
      sizeMatrices: matrixBlocks,
    };
  }

  // Fallback directly from Order object
  const ord = directOrderMatch!;
  const orderNo = (ord.mosCode || ord.orderNumber || ord.id).trim();
  const qtyOrder = Number(ord.qtyOrder) || 0;
  const qtyCut = Number(ord.qtyCut) || 0;
  const qtyDistribution = Number(ord.qtyPotok) || 0;
  const qtySewing = Number(ord.qtyPotok) || 0;
  const qtyPackaging = Number(ord.qtyPackaging) || 0;
  const qtyDefect = Number(ord.qtyDefect) || 0;
  const qtyTotalPack = qtyPackaging + qtyDefect;
  const qtyStock = Number(ord.qtyRemaining) || 0;
  const qtyShipped = Math.max(0, qtyPackaging - qtyStock);
  const difference = qtyDistribution - qtyTotalPack;

  const variants: OrderVariantReportRow[] =
    ord.colorVariants && ord.colorVariants.length > 0
      ? ord.colorVariants.map((cv, idx) => {
          const vOrder = Number(cv.qtyOrder) || 0;
          const vCut = Number(cv.qtyCut) || 0;
          const vDist = Number(cv.qtyPotok) || 0;
          const vPack = Number(cv.qtyPackaging) || 0;
          const vDef = Number(cv.brakQty) || 0;
          const vTotal = vPack + vDef;
          return {
            rowId: `${ord.id}-${idx}`,
            color: cv.color || ord.color || '—',
            colorCode: cv.colorCode || ord.colorCode || '',
            rost: '',
            status: ord.status,
            qtyOrder: vOrder,
            qtyCut: vCut,
            qtyDistribution: vDist,
            qtySewing: vDist,
            qtyPackaging: vPack,
            qtyDefect: vDef,
            qtyTotalPack: vTotal,
            difference: vDist - vTotal,
            qtyShipped: 0,
            qtyStock: vPack,
            percent: vDist > 0 ? Math.round((vTotal / vDist) * 100) : 0,
            notes: ord.notes || '',
          };
        })
      : [
          {
            rowId: ord.id,
            color: ord.color || '—',
            colorCode: ord.colorCode || '',
            rost: '',
            status: ord.status,
            qtyOrder,
            qtyCut,
            qtyDistribution,
            qtySewing,
            qtyPackaging,
            qtyDefect,
            qtyTotalPack,
            difference,
            qtyShipped,
            qtyStock,
            percent:
              qtyDistribution > 0
                ? Math.round((qtyTotalPack / qtyDistribution) * 100)
                : qtyOrder > 0
                  ? Math.round((qtyPackaging / qtyOrder) * 100)
                  : 0,
            notes: ord.notes || '',
          },
        ];

  const matrixBlocks = buildMatrixBlockFromOrderFallback(ord, lang);
  const cutPercent = qtyOrder > 0 ? Math.round((qtyCut / qtyOrder) * 100) : 0;
  const completionPercent =
    qtyDistribution > 0
      ? Math.round((qtyTotalPack / qtyDistribution) * 100)
      : qtyOrder > 0
        ? Math.round((qtyPackaging / qtyOrder) * 100)
        : 0;
  const defectPercent =
    qtyDistribution > 0
      ? Number(((qtyDefect / qtyDistribution) * 100).toFixed(1))
      : 0;

  const documentTitle =
    lang === 'uz'
      ? `Tex ERP Hisobot — ${orderNo} (${reportDate})`
      : `Tex ERP Отчёт — ${orderNo} (${reportDate})`;

  return {
    orderNo,
    model: ord.modelCode || ord.productType || '—',
    brand: ord.brandName || '—',
    month: ord.deadline || ord.customerName || '—',
    customerName: ord.customerName || '—',
    deadline: ord.deadline || '—',
    status: ord.status,
    statusLabel: getStatusLabel(ord.status, lang),
    reportDate,
    reportTimestamp,
    notes: ord.notes || '—',
    documentTitle,
    totals: {
      qtyOrder,
      qtyCut,
      qtyDistribution,
      qtySewing,
      qtyPackaging,
      qtyDefect,
      qtyTotalPack,
      difference,
      qtyShipped,
      qtyStock,
      cutPercent,
      completionPercent,
      defectPercent,
    },
    variants,
    sizeMatrices: matrixBlocks,
  };
}

export function buildFormalReportConfirmationPreview(
  model: OrderProductionReportModel,
  lang: Language
): string {
  const isUz = lang === 'uz';
  const lines = [
    `${isUz ? 'Hujjat nomi' : 'Документ'}: ${model.documentTitle}`,
    `${isUz ? 'Buyurtma' : 'Заказ'}: ${model.orderNo} (${model.brand} • ${model.model})`,
    `${isUz ? 'Holati' : 'Статус'}: ${model.statusLabel} (${model.totals.completionPercent}%)`,
    `${isUz ? 'Ranglar / qatorlar' : 'Цвета / позиции'}: ${model.variants.length}`,
    `${isUz ? 'O‘lcham matritsalari' : 'Размерные матрицы'}: ${model.sizeMatrices.length}`,
    `${isUz ? 'Zakaz / Kroy / Tikuv / Qadoq' : 'Заказ / Крой / Пошив / Упак.'}: ${fmtNum(
      model.totals.qtyOrder
    )} / ${fmtNum(model.totals.qtyCut)} / ${fmtNum(model.totals.qtySewing)} / ${fmtNum(
      model.totals.qtyPackaging
    )}`,
  ];
  return lines.join('\n');
}

function chunkSizes(sizes: string[], chunkSize = 10): string[][] {
  if (sizes.length <= chunkSize) return [sizes];
  const chunks: string[][] = [];
  for (let i = 0; i < sizes.length; i += chunkSize) {
    chunks.push(sizes.slice(i, i + chunkSize));
  }
  return chunks;
}

interface TablePlan {
  headerRowIndices: number[];
  rows: string[][];
}

function buildDocumentSectionPlan(
  model: OrderProductionReportModel,
  lang: Language
) {
  const isUz = lang === 'uz';
  const tables: TablePlan[] = [];

  const titleText = isUz
    ? `TEX ERP — ISHLAB CHIQARISH HISOBOTI`
    : `TEX ERP — ПРОИЗВОДСТВЕННЫЙ ОТЧЁТ ПО ЗАКАЗУ`;
  const subtitleText = isUz
    ? `Buyurtma № ${model.orderNo}  |  Sana: ${model.reportTimestamp}`
    : `Заказ № ${model.orderNo}  |  Дата формирования: ${model.reportTimestamp}`;

  const sec1Heading = isUz
    ? `1. Buyurtma ma’lumotlari va ishlab chiqarish holati`
    : `1. Паспорт заказа и производственный статус`;

  const metadataTable: string[][] = [
    [
      isUz ? 'Buyurtma №' : 'Заказ №',
      model.orderNo,
      isUz ? 'Joriy bosqich' : 'Текущий статус',
      model.statusLabel,
    ],
    [
      isUz ? 'Model' : 'Модель',
      model.model,
      isUz ? 'Brend' : 'Бренд',
      model.brand,
    ],
    [
      isUz ? 'Oy / Muddat' : 'Месяц / Срок',
      model.month || model.deadline,
      isUz ? 'Yakunlanish %' : 'Закрытие %',
      `${model.totals.completionPercent}%`,
    ],
    [
      isUz ? 'Bichuv bajarilishi' : 'Выполнение кроя',
      `${model.totals.cutPercent}%`,
      isUz ? 'Brak ulushi' : 'Доля брака',
      `${model.totals.defectPercent}%`,
    ],
    [
      isUz ? 'Izohlar' : 'Примечание',
      model.notes || '—',
      isUz ? 'Ranglar soni' : 'Позиций (цветов)',
      String(model.variants.length),
    ],
  ];
  tables.push({ headerRowIndices: [], rows: metadataTable });

  const sec2Heading = isUz
    ? `2. Bosqichlar bo‘yicha umumiy ko‘rsatkichlar`
    : `2. Сводка по этапам производства`;

  const stageSummaryTable: string[][] = [
    [
      isUz ? 'Bosqich' : 'Этап',
      isUz ? 'Miqdor (dona)' : 'Кол-во (шт)',
      isUz ? 'Ulush / Izoh' : 'Показатель',
    ],
    [
      isUz ? 'Buyurtma (Zakaz)' : 'Заказ (план)',
      fmtNum(model.totals.qtyOrder),
      '100%',
    ],
    [
      isUz ? 'Bichuv (Kroy)' : 'Крой',
      fmtNum(model.totals.qtyCut),
      `${model.totals.cutPercent}%`,
    ],
    [
      isUz ? 'Taqsimot (Razdacha)' : 'Раздача в пошив',
      fmtNum(model.totals.qtyDistribution),
      '—',
    ],
    [
      isUz ? 'Tikuv (Poshiv)' : 'Пошив',
      fmtNum(model.totals.qtySewing),
      '—',
    ],
    [
      isUz ? 'Qadoqlash (1-nav)' : 'Упаковка (1-сорт)',
      fmtNum(model.totals.qtyPackaging),
      `${model.totals.completionPercent}%`,
    ],
    [
      isUz ? 'Brak' : 'Брак',
      fmtNum(model.totals.qtyDefect),
      `${model.totals.defectPercent}%`,
    ],
    [
      isUz ? 'Jami qadoq + brak' : 'Общ-упак (Упак + Брак)',
      fmtNum(model.totals.qtyTotalPack),
      `${isUz ? 'Farq' : 'Разница'}: ${fmtNum(model.totals.difference)}`,
    ],
    [
      isUz ? 'Otgruzka / Ombor qoldig‘i' : 'Отгрузка / Остаток на складе',
      `${fmtNum(model.totals.qtyShipped)} / ${fmtNum(model.totals.qtyStock)}`,
      isUz ? 'Yuborilgan / Qoldiq' : 'Отгружено / На складе',
    ],
  ];
  tables.push({ headerRowIndices: [0], rows: stageSummaryTable });

  const sec3Heading = isUz
    ? `3. Ranglar va pozitsiyalar kesimi`
    : `3. Разбивка по цветам и ростовкам`;

  const colorHeader = [
    isUz ? 'Rang' : 'Цвет',
    isUz ? 'Bo‘y' : 'Рост',
    isUz ? 'Holat' : 'Статус',
    isUz ? 'Zakaz' : 'Заказ',
    isUz ? 'Kroy' : 'Крой',
    isUz ? 'Taqsim.' : 'Раздача',
    isUz ? 'Tikuv' : 'Пошив',
    isUz ? 'Qadoq' : 'Упаковка',
    isUz ? 'Brak' : 'Брак',
    isUz ? 'Otgruzka' : 'Отгрузка',
    isUz ? 'Qoldiq' : 'Остаток',
    '%',
  ];

  const colorRows = model.variants.map((v) => [
    v.colorCode ? `${v.color} (${v.colorCode})` : v.color,
    v.rost || '—',
    getStatusLabel(v.status, lang),
    fmtNum(v.qtyOrder),
    fmtNum(v.qtyCut),
    fmtNum(v.qtyDistribution),
    fmtNum(v.qtySewing),
    fmtNum(v.qtyPackaging),
    fmtNum(v.qtyDefect),
    fmtNum(v.qtyShipped),
    fmtNum(v.qtyStock),
    `${v.percent}%`,
  ]);

  const colorTotalRow = [
    isUz ? 'JAMI' : 'ИТОГО',
    '—',
    model.statusLabel,
    fmtNum(model.totals.qtyOrder),
    fmtNum(model.totals.qtyCut),
    fmtNum(model.totals.qtyDistribution),
    fmtNum(model.totals.qtySewing),
    fmtNum(model.totals.qtyPackaging),
    fmtNum(model.totals.qtyDefect),
    fmtNum(model.totals.qtyShipped),
    fmtNum(model.totals.qtyStock),
    `${model.totals.completionPercent}%`,
  ];

  tables.push({
    headerRowIndices: [0, colorRows.length + 1],
    rows: [colorHeader, ...colorRows, colorTotalRow],
  });

  const sec4Heading = isUz
    ? `4. O‘lchamlar matritsasi (Razmernaya setka)`
    : `4. Детальные размерные матрицы`;

  const matrixSubSections: Array<{
    heading: string;
    tableCount: number;
  }> = [];

  if (model.sizeMatrices.length === 0) {
    matrixSubSections.push({
      heading: isUz
        ? `Ushbu buyurtma uchun o‘lcham matritsasi kiritilmagan.`
        : `Для данного заказа размерные матрицы не заполнены.`,
      tableCount: 0,
    });
  } else {
    model.sizeMatrices.forEach((block, blockIdx) => {
      const chunks = chunkSizes(block.sizes, 10);
      chunks.forEach((sizeChunk, chunkIdx) => {
        const partSuffix =
          chunks.length > 1
            ? ` (${isUz ? 'Qism' : 'Часть'} ${chunkIdx + 1}/${chunks.length})`
            : '';
        const heading = `4.${blockIdx + 1} ${block.title} — ${block.presetLabel}${partSuffix} | ${
          isUz ? 'Brak' : 'Брак'
        }: ${fmtNum(block.defect)}`;

        const header = [
          isUz ? 'Bosqich' : 'Этап',
          ...sizeChunk,
          isUz ? 'Jami (barcha)' : 'Итого (всего)',
        ];

        const bodyRows = block.stages.map((st) => [
          st.label,
          ...sizeChunk.map((sz) => fmtNum(st.bySize[sz] || 0)),
          fmtNum(st.total),
        ]);

        tables.push({
          headerRowIndices: [0],
          rows: [header, ...bodyRows],
        });

        matrixSubSections.push({ heading, tableCount: 1 });
      });
    });
  }

  const footerText = isUz
    ? `Hujjat Tex ERP (Shogirt ERP) tizimida avtomatik shakllantirildi • ${model.reportTimestamp}`
    : `Отчёт сформирован автоматически в системе Tex ERP (Shogirt ERP) • ${model.reportTimestamp}`;

  return {
    titleText,
    subtitleText,
    sec1Heading,
    sec2Heading,
    sec3Heading,
    sec4Heading,
    matrixSubSections,
    footerText,
    tables,
  };
}

/**
 * Creates a formally structured Google Doc production report with native
 * headings and tables via the Google Docs API.
 */
export async function createFormalOrderProductionGoogleDoc(
  accessToken: string,
  model: OrderProductionReportModel,
  lang: Language
): Promise<{ document: GoogleDocDetail; docUrl: string }> {
  const created = await createGoogleDoc(accessToken, model.documentTitle);
  const docId = created.documentId;
  const plan = buildDocumentSectionPlan(model, lang);

  // Step 1: Insert headings & skeleton tables sequentially using endOfSegmentLocation
  const structureRequests: any[] = [
    {
      insertText: {
        endOfSegmentLocation: { segmentId: '' },
        text: `${plan.titleText}\n${plan.subtitleText}\n\n${plan.sec1Heading}\n`,
      },
    },
    {
      insertTable: {
        rows: plan.tables[0].rows.length,
        columns: plan.tables[0].rows[0].length,
        endOfSegmentLocation: { segmentId: '' },
      },
    },
    {
      insertText: {
        endOfSegmentLocation: { segmentId: '' },
        text: `\n${plan.sec2Heading}\n`,
      },
    },
    {
      insertTable: {
        rows: plan.tables[1].rows.length,
        columns: plan.tables[1].rows[0].length,
        endOfSegmentLocation: { segmentId: '' },
      },
    },
    {
      insertText: {
        endOfSegmentLocation: { segmentId: '' },
        text: `\n${plan.sec3Heading}\n`,
      },
    },
    {
      insertTable: {
        rows: plan.tables[2].rows.length,
        columns: plan.tables[2].rows[0].length,
        endOfSegmentLocation: { segmentId: '' },
      },
    },
    {
      insertText: {
        endOfSegmentLocation: { segmentId: '' },
        text: `\n${plan.sec4Heading}\n`,
      },
    },
  ];

  let nextTableIdx = 3;
  for (const sub of plan.matrixSubSections) {
    structureRequests.push({
      insertText: {
        endOfSegmentLocation: { segmentId: '' },
        text: `\n${sub.heading}\n`,
      },
    });
    if (sub.tableCount > 0 && plan.tables[nextTableIdx]) {
      const tbl = plan.tables[nextTableIdx];
      structureRequests.push({
        insertTable: {
          rows: tbl.rows.length,
          columns: tbl.rows[0].length,
          endOfSegmentLocation: { segmentId: '' },
        },
      });
      nextTableIdx += 1;
    }
  }

  structureRequests.push({
    insertText: {
      endOfSegmentLocation: { segmentId: '' },
      text: `\n${plan.footerText}`,
    },
  });

  await batchUpdateGoogleDoc(accessToken, docId, structureRequests);

  // Step 2: Fetch skeleton document to get exact table cell startIndex values
  const skeletonDoc = await getGoogleDoc(accessToken, docId);
  const bodyElements = skeletonDoc.body?.content || [];
  const docTables = bodyElements.filter((el: any) => Boolean(el.table));

  const cellInsertions: Array<{ index: number; text: string }> = [];
  docTables.forEach((tblEl: any, tIdx: number) => {
    const tablePlan = plan.tables[tIdx];
    if (!tablePlan) return;
    const apiRows = tblEl.table?.tableRows || [];
    tablePlan.rows.forEach((rowValues, rIdx) => {
      const apiCells = apiRows[rIdx]?.tableCells || [];
      rowValues.forEach((cellVal, cIdx) => {
        const cellStart = apiCells[cIdx]?.content?.[0]?.startIndex;
        const safeText = String(cellVal ?? '').trim();
        if (typeof cellStart === 'number' && safeText.length > 0) {
          cellInsertions.push({ index: cellStart, text: safeText });
        }
      });
    });
  });

  // Sort strictly descending so earlier index shifts never affect remaining cells
  cellInsertions.sort((a, b) => b.index - a.index);

  if (cellInsertions.length > 0) {
    await batchUpdateGoogleDoc(
      accessToken,
      docId,
      cellInsertions.map((ins) => ({
        insertText: {
          location: { index: ins.index },
          text: ins.text,
        },
      }))
    );
  }

  // Step 3: Re-read populated document and apply native heading & bold styles (index-safe)
  const populatedDoc = await getGoogleDoc(accessToken, docId);
  const populatedBody = populatedDoc.body?.content || [];
  const styleRequests: any[] = [];

  for (const el of populatedBody) {
    if (el.paragraph?.elements) {
      const rawText = el.paragraph.elements
        .map((pe: any) => pe.textRun?.content || '')
        .join('')
        .trim();
      if (!rawText) continue;
      const startIndex = el.startIndex;
      const endIndex = el.endIndex;
      if (typeof startIndex !== 'number' || typeof endIndex !== 'number') continue;

      if (rawText === plan.titleText) {
        styleRequests.push({
          updateParagraphStyle: {
            range: { startIndex, endIndex },
            paragraphStyle: { namedStyleType: 'TITLE' },
            fields: 'namedStyleType',
          },
        });
      } else if (
        rawText === plan.sec1Heading ||
        rawText === plan.sec2Heading ||
        rawText === plan.sec3Heading ||
        rawText === plan.sec4Heading
      ) {
        styleRequests.push({
          updateParagraphStyle: {
            range: { startIndex, endIndex },
            paragraphStyle: { namedStyleType: 'HEADING_1' },
            fields: 'namedStyleType',
          },
        });
      } else if (rawText.startsWith('4.')) {
        styleRequests.push({
          updateParagraphStyle: {
            range: { startIndex, endIndex },
            paragraphStyle: { namedStyleType: 'HEADING_2' },
            fields: 'namedStyleType',
          },
        });
      } else if (rawText === plan.subtitleText || rawText === plan.footerText) {
        styleRequests.push({
          updateTextStyle: {
            range: { startIndex, endIndex: Math.max(startIndex + 1, endIndex - 1) },
            textStyle: {
              italic: rawText === plan.footerText,
              fontSize: { magnitude: 9.5, unit: 'PT' },
              foregroundColor: {
                color: { rgbColor: { red: 0.35, green: 0.4, blue: 0.48 } },
              },
            },
            fields: 'italic,fontSize,foregroundColor',
          },
        });
      }
    } else if (el.table?.tableRows) {
      const tableIndex = populatedBody
        .filter((b: any) => Boolean(b.table))
        .indexOf(el);
      const tablePlan = plan.tables[tableIndex];
      const headerRowSet = new Set(tablePlan?.headerRowIndices || []);

      el.table.tableRows.forEach((row: any, rIdx: number) => {
        const isHeaderRow = headerRowSet.has(rIdx);
        (row.tableCells || []).forEach((cell: any, cIdx: number) => {
          const isMetadataLabel = tableIndex === 0 && (cIdx === 0 || cIdx === 2);
          if (!isHeaderRow && !isMetadataLabel) return;
          for (const contentEl of cell.content || []) {
            if (
              contentEl.paragraph &&
              typeof contentEl.startIndex === 'number' &&
              typeof contentEl.endIndex === 'number' &&
              contentEl.endIndex - contentEl.startIndex > 1
            ) {
              styleRequests.push({
                updateTextStyle: {
                  range: {
                    startIndex: contentEl.startIndex,
                    endIndex: contentEl.endIndex - 1,
                  },
                  textStyle: {
                    bold: true,
                    fontSize: { magnitude: 9.5, unit: 'PT' },
                  },
                  fields: 'bold,fontSize',
                },
              });
            }
          }
        });
      });
    }
  }

  if (styleRequests.length > 0) {
    await batchUpdateGoogleDoc(accessToken, docId, styleRequests);
  }

  const finalDoc = await getGoogleDoc(accessToken, docId);
  return {
    document: finalDoc,
    docUrl: `https://docs.google.com/document/d/${docId}/edit`,
  };
}
