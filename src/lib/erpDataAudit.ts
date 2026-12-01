import {
  AppUser,
  AuditLog,
  Customer,
  DefectItem,
  InventoryItem,
  Order,
  PrintTask,
  WarehouseBox,
} from '../types';
import { Language } from '../locales';
import {
  FactoryLedgerRow,
  OrderSizeMatrix,
  recalcLedgerRowFromMatrix,
} from './ordersSizeStore';
import {
  PackingListRow,
  WaybillDocument,
  evaluateDefectChecks,
  loadPackingRows,
  loadSavedWaybills,
} from './nakladnoyStore';
import {
  LinkedGoogleSheetSource,
  SheetsAutoSyncConfig,
  StageSheetBindingsMap,
  loadLinkedSheetSource,
  loadSheetsAutoSyncConfig,
  loadStageSheetBindings,
} from '../services/googleSheetsService';
import {
  OrderTaskSyncConfig,
  PendingOrderTaskChange,
  loadOrderTaskSyncConfig,
  loadPendingSyncQueue,
} from './orderTaskSync';
import { OptionRow, SkladRow } from '../warehouse-audit/types';
import {
  buildInfoCheckReport,
  getYesterdayDdMmYyyy,
  validateAllOptions,
  validateSkladBatchIncremental,
} from '../warehouse-audit/validators/validators';
import { warehouseAuditStorage } from '../warehouse-audit/services/storageService';

export type AuditSeverity = 'critical' | 'warning' | 'info';

export type AuditDomainModule =
  | 'orders'
  | 'size_matrix'
  | 'nakladnoy'
  | 'warehouse_audit'
  | 'inventory'
  | 'defects'
  | 'print'
  | 'users'
  | 'customers'
  | 'sync';

export type AuditTargetTab =
  | 'buyurtmalar'
  | 'nakladnoy'
  | 'ombor_tekshiruvi'
  | 'communications'
  | 'workspace'
  | 'settings';

export interface DeterministicAuditFinding {
  id: string;
  severity: AuditSeverity;
  module: AuditDomainModule;
  targetTab: AuditTargetTab;
  title: string;
  description: string;
  affectedRefs: string[];
  metricValue?: string;
}

export interface ModuleCoverageMetric {
  module: AuditDomainModule;
  targetTab: AuditTargetTab;
  recordsChecked: number;
  criticalCount: number;
  warningCount: number;
  infoCount: number;
}

export interface ErpAuditSummaryStats {
  distinctOrdersCount: number;
  ledgerRowsCount: number;
  sizeMatricesCount: number;
  totalQtyOrder: number;
  totalQtyCut: number;
  totalQtyDistribution: number;
  totalQtySewing: number;
  totalQtyPackaging: number;
  totalQtyDefect: number;
  totalQtyShipped: number;
  packingRowsCount: number;
  packingQtyTotal: number;
  blockedPackingCount: number;
  waybillsCount: number;
  warehouseAuditSkladCount: number;
  warehouseAuditOptionsCount: number;
  warehouseAuditErrorRows: number;
  warehouseAuditUnlinkedRows: number;
  inventoryItemsCount: number;
  lowStockCount: number;
  boxesCount: number;
  defectsCount: number;
  openDefectsCount: number;
  printTasksCount: number;
  customersCount: number;
  usersCount: number;
  activeUsersCount: number;
  auditLogsCount: number;
  pendingTaskSyncCount: number;
  boundSheetsStagesCount: number;
}

export interface ErpCompactAiSnapshot {
  generatedAt: string;
  summaryStats: ErpAuditSummaryStats;
  topOrdersSummary: Array<{
    orderNo: string;
    model: string;
    color: string;
    month: string;
    qtyOrder: number;
    qtyCut: number;
    qtyDistribution: number;
    qtySewing: number;
    qtyPackaging: number;
    qtyDefect: number;
    qtyShipped: number;
    difference: number;
    percent: number;
  }>;
  nakladnoySummary: {
    packingRowsCount: number;
    totalBags: number;
    shippedBagsCount: number;
    blockedCount: number;
    waybillsCount: number;
    recentWaybills: Array<{ waybillNo: string; waybillDate: string; totalQty: number; totalTara: number }>;
  };
  warehouseAuditSummary: {
    skladCount: number;
    optionsCount: number;
    errorBoxesCount: number;
    unlinkedBoxesCount: number;
    sampleErrors: Array<{ order: string; tara: string; field: string; message: string }>;
  };
  inventoryAlerts: Array<{ name: string; category: string; quantity: number; minThreshold: number; unit: string }>;
  defectSummary: Array<{ orderNumber: string; defectType: string; quantity: number; status: string }>;
  syncStatus: {
    linkedSheetTitle?: string;
    linkedSheetLastSync?: string;
    boundStagesCount: number;
    tasksSyncEnabled: boolean;
    pendingTaskChanges: number;
  };
  usersSummary: {
    total: number;
    active: number;
    roles: Record<string, number>;
  };
}

export interface ErpAuditReport {
  generatedAt: string;
  summaryStats: ErpAuditSummaryStats;
  findings: DeterministicAuditFinding[];
  moduleCoverage: ModuleCoverageMetric[];
  compactSnapshot: ErpCompactAiSnapshot;
}

export interface ErpAuditInput {
  orders: Order[];
  ledgerRows: FactoryLedgerRow[];
  sizeMatrices: Record<string, OrderSizeMatrix>;
  packingRows: PackingListRow[];
  waybills: WaybillDocument[];
  skladRows: SkladRow[];
  optionRows: OptionRow[];
  warehouseExpectedDate?: string;
  warehouseColorAbbrs?: string[];
  inventory: InventoryItem[];
  boxes: WarehouseBox[];
  defects: DefectItem[];
  printTasks: PrintTask[];
  customers: Customer[];
  users: AppUser[];
  auditLogs: AuditLog[];
  linkedSheetSource?: LinkedGoogleSheetSource | null;
  stageSheetBindings?: StageSheetBindingsMap;
  sheetsAutoSyncConfig?: SheetsAutoSyncConfig | null;
  taskSyncConfig?: OrderTaskSyncConfig | null;
  pendingTaskQueue?: PendingOrderTaskChange[];
}

function normStr(val: unknown): string {
  return String(val ?? '').trim();
}

function normKey(val: unknown): string {
  return normStr(val).toUpperCase().replace(/\s+/g, '');
}

function tx(lang: Language, uz: string, ru: string): string {
  return lang === 'ru' ? ru : uz;
}

export function runDeterministicErpAudit(
  input: ErpAuditInput,
  lang: Language = 'uz'
): ErpAuditReport {
  const generatedAt = new Date().toISOString();
  const findings: DeterministicAuditFinding[] = [];
  let seq = 1;
  const pushFinding = (f: Omit<DeterministicAuditFinding, 'id'>) => {
    findings.push({ id: `det-${seq++}`, ...f });
  };

  const ledgerRows = Array.isArray(input.ledgerRows) ? input.ledgerRows : [];
  const sizeMatrices = input.sizeMatrices || {};
  const orders = Array.isArray(input.orders) ? input.orders : [];
  const packingRows = Array.isArray(input.packingRows) ? input.packingRows : [];
  const waybills = Array.isArray(input.waybills) ? input.waybills : [];
  const skladRows = Array.isArray(input.skladRows) ? input.skladRows : [];
  const optionRows = Array.isArray(input.optionRows) ? input.optionRows : [];
  const inventory = Array.isArray(input.inventory) ? input.inventory : [];
  const boxes = Array.isArray(input.boxes) ? input.boxes : [];
  const defects = Array.isArray(input.defects) ? input.defects : [];
  const printTasks = Array.isArray(input.printTasks) ? input.printTasks : [];
  const customers = Array.isArray(input.customers) ? input.customers : [];
  const users = Array.isArray(input.users) ? input.users : [];
  const auditLogs = Array.isArray(input.auditLogs) ? input.auditLogs : [];

  // 1. Orders & 7 Stages + Size Matrices
  const distinctOrdersSet = new Set<string>();
  const duplicateRowMap = new Map<string, FactoryLedgerRow[]>();
  const ledgerOrderTotals = new Map<
    string,
    {
      orderNo: string;
      qtyOrder: number;
      qtyPackaging: number;
      qtyDefect: number;
      qtyShipped: number;
    }
  >();

  let totalQtyOrder = 0;
  let totalQtyCut = 0;
  let totalQtyDistribution = 0;
  let totalQtySewing = 0;
  let totalQtyPackaging = 0;
  let totalQtyDefect = 0;
  let totalQtyShipped = 0;

  for (const row of ledgerRows) {
    const orderNo = normStr(row.orderNo);
    const model = normStr(row.model);
    const color = normStr(row.color);
    const month = normStr(row.month);
    const refLabel = [orderNo || row.id, model, color].filter(Boolean).join(' · ');

    if (orderNo) {
      distinctOrdersSet.add(normKey(orderNo));
    }

    const qOrder = Number(row.qtyOrder) || 0;
    const qCut = Number(row.qtyCut) || 0;
    const qDist = Number(row.qtyDistribution) || 0;
    const qSew = Number(row.qtySewing) || 0;
    const qPack = Number(row.qtyPackaging) || 0;
    const qDef = Number(row.qtyDefect) || 0;
    const qShip = Number(row.qtyShipped) || 0;

    totalQtyOrder += qOrder;
    totalQtyCut += qCut;
    totalQtyDistribution += qDist;
    totalQtySewing += qSew;
    totalQtyPackaging += qPack;
    totalQtyDefect += qDef;
    totalQtyShipped += qShip;

    if (orderNo) {
      const k = normKey(orderNo);
      const acc = ledgerOrderTotals.get(k) || {
        orderNo,
        qtyOrder: 0,
        qtyPackaging: 0,
        qtyDefect: 0,
        qtyShipped: 0,
      };
      acc.qtyOrder += qOrder;
      acc.qtyPackaging += qPack;
      acc.qtyDefect += qDef;
      acc.qtyShipped += qShip;
      ledgerOrderTotals.set(k, acc);
    }

    // Required metadata
    if (!orderNo || !model || !color) {
      pushFinding({
        severity: 'warning',
        module: 'orders',
        targetTab: 'buyurtmalar',
        title: tx(
          lang,
          "Buyurtma qatorida majburiy maydon bo'sh",
          'В строке заказа отсутствует обязательное поле'
        ),
        description: tx(
          lang,
          `${refLabel || row.id}: Zakaz №, Model yoki Rang maydonlaridan biri to'ldirilmagan.`,
          `${refLabel || row.id}: не заполнено поле Заказ №, Модель или Цвет.`
        ),
        affectedRefs: [refLabel || row.id],
      });
    }

    if (!month) {
      pushFinding({
        severity: 'info',
        module: 'orders',
        targetTab: 'buyurtmalar',
        title: tx(lang, "Reja oyi ko'rsatilmagan", 'Не указан плановый месяц'),
        description: tx(
          lang,
          `${refLabel}: «Oy» ustuni bo'sh qoldirilgan.`,
          `${refLabel}: столбец «Месяц» не заполнен.`
        ),
        affectedRefs: [refLabel],
      });
    }

    // Negative values check
    if (
      qOrder < 0 ||
      qCut < 0 ||
      qDist < 0 ||
      qSew < 0 ||
      qPack < 0 ||
      qDef < 0 ||
      qShip < 0
    ) {
      pushFinding({
        severity: 'critical',
        module: 'orders',
        targetTab: 'buyurtmalar',
        title: tx(
          lang,
          'Manfiy son aniqlandi',
          'Обнаружено отрицательное значение этапа'
        ),
        description: tx(
          lang,
          `${refLabel}: bosqich ko'rsatkichlaridan birida manfiy qiymat mavjud.`,
          `${refLabel}: в одном из этапов производства указано отрицательное количество.`
        ),
        affectedRefs: [refLabel],
      });
    }

    // Stage overflow integrity
    if (qPack + qDef > qDist && (qDist > 0 || qPack > 0)) {
      const diff = qDist - (qPack + qDef);
      pushFinding({
        severity: 'critical',
        module: 'orders',
        targetTab: 'buyurtmalar',
        title: tx(
          lang,
          "Qadoqlash + Brak tarqatilgan miqdordan oshib ketgan",
          'Упаковка + Брак превышает Раздачу'
        ),
        description: tx(
          lang,
          `${refLabel}: Qadoqlash (${qPack}) + Brak (${qDef}) = ${qPack + qDef} > Tarqatish (${qDist}), farq ${diff}.`,
          `${refLabel}: Упаковка (${qPack}) + Брак (${qDef}) = ${qPack + qDef} > Раздача (${qDist}), разница ${diff}.`
        ),
        affectedRefs: [orderNo || row.id, color].filter(Boolean),
        metricValue: String(diff),
      });
    }

    if (qDist > qCut && qCut > 0) {
      pushFinding({
        severity: 'warning',
        module: 'orders',
        targetTab: 'buyurtmalar',
        title: tx(
          lang,
          "Tarqatish bichuv (kroy) sonidan katta",
          'Раздача превышает Крой'
        ),
        description: tx(
          lang,
          `${refLabel}: Tarqatish (${qDist}) > Kroy (${qCut}). Bichuv ma'lumotini tekshiring.`,
          `${refLabel}: Раздача (${qDist}) > Крой (${qCut}). Проверьте данные раскроя.`
        ),
        affectedRefs: [orderNo || row.id, color].filter(Boolean),
        metricValue: `+${qDist - qCut}`,
      });
    }

    if (qSew > qDist && qDist > 0) {
      pushFinding({
        severity: 'warning',
        module: 'orders',
        targetTab: 'buyurtmalar',
        title: tx(
          lang,
          "Tikuv soni tarqatishdan katta",
          'Пошив превышает Раздачу'
        ),
        description: tx(
          lang,
          `${refLabel}: Tikuv (${qSew}) > Tarqatish (${qDist}).`,
          `${refLabel}: Пошив (${qSew}) > Раздача (${qDist}).`
        ),
        affectedRefs: [orderNo || row.id, color].filter(Boolean),
        metricValue: `+${qSew - qDist}`,
      });
    }

    if (qCut > qOrder * 1.15 && qOrder > 0) {
      const pct = Math.round(((qCut - qOrder) / qOrder) * 100);
      pushFinding({
        severity: 'warning',
        module: 'orders',
        targetTab: 'buyurtmalar',
        title: tx(
          lang,
          "Bichuv miqdori buyurtmadan 15% dan ortiq oshgan",
          'Крой превышает Заказ более чем на 15%'
        ),
        description: tx(
          lang,
          `${refLabel}: Kroy (${qCut}) buyurtmadan (${qOrder}) +${pct}% ga ko'p.`,
          `${refLabel}: Крой (${qCut}) превышает Заказ (${qOrder}) на +${pct}%.`
        ),
        affectedRefs: [orderNo || row.id, color].filter(Boolean),
        metricValue: `+${pct}%`,
      });
    }

    if (qShip > qPack) {
      pushFinding({
        severity: 'critical',
        module: 'orders',
        targetTab: 'buyurtmalar',
        title: tx(
          lang,
          "Otgruzka qadoqlangan mahsulotdan ko'p",
          'Отгрузка превышает Упаковку'
        ),
        description: tx(
          lang,
          `${refLabel}: Otgruzka (${qShip}) > Qadoqlash (${qPack}). Ombordagi qoldiq manfiy chiqmoqda.`,
          `${refLabel}: Отгрузка (${qShip}) > Упаковка (${qPack}). Возможен пересорт или ошибка ввода.`
        ),
        affectedRefs: [orderNo || row.id, color].filter(Boolean),
        metricValue: `${qShip - qPack}`,
      });
    }

    if (qOrder === 0 && (qCut > 0 || qDist > 0 || qPack > 0)) {
      pushFinding({
        severity: 'warning',
        module: 'orders',
        targetTab: 'buyurtmalar',
        title: tx(
          lang,
          "Buyurtma soni 0, lekin ishlab chiqarish kiritilgan",
          'Количество заказа равно 0 при наличии производства'
        ),
        description: tx(
          lang,
          `${refLabel}: Buyurtma rejasi 0 dona, ammo Kroy/Tarqatish/Qadoqlash kiritilgan.`,
          `${refLabel}: План заказа 0 шт, но заполнены этапы раскроя/раздачи/упаковки.`
        ),
        affectedRefs: [orderNo || row.id],
      });
    }

    // Duplicate row key check
    const dupKey = `${normKey(orderNo)}||${normKey(model)}||${normKey(color)}||${normKey(row.rost || '')}`;
    if (orderNo && model && color) {
      const list = duplicateRowMap.get(dupKey) || [];
      list.push(row);
      duplicateRowMap.set(dupKey, list);
    }

    // Matrix consistency check
    const mat = sizeMatrices[row.id];
    if (mat && Array.isArray(mat.sizes) && mat.sizes.length > 0) {
      const expected = recalcLedgerRowFromMatrix(row, mat);
      if (
        expected.qtyOrder !== qOrder ||
        expected.qtyCut !== qCut ||
        expected.qtyDistribution !== qDist ||
        expected.qtySewing !== qSew ||
        expected.qtyPackaging !== qPack
      ) {
        pushFinding({
          severity: 'critical',
          module: 'size_matrix',
          targetTab: 'buyurtmalar',
          title: tx(
            lang,
            "O'lcham matritsasi va jadval yig'indisi mos emas",
            'Расхождение между матрицей размеров и строкой заказа'
          ),
          description: tx(
            lang,
            `${refLabel}: Razmerlar yig'indisi (${expected.qtyOrder}/${expected.qtyCut}/${expected.qtyDistribution}/${expected.qtyPackaging}) asosiy qatordan (${qOrder}/${qCut}/${qDist}/${qPack}) farq qiladi.`,
            `${refLabel}: Сумма по размерам (${expected.qtyOrder}/${expected.qtyCut}/${expected.qtyDistribution}/${expected.qtyPackaging}) не совпадает со строкой (${qOrder}/${qCut}/${qDist}/${qPack}).`
          ),
          affectedRefs: [orderNo || row.id, color].filter(Boolean),
        });
      }
    } else if (qOrder > 0) {
      pushFinding({
        severity: 'info',
        module: 'size_matrix',
        targetTab: 'buyurtmalar',
        title: tx(
          lang,
          "Razmer matritsasi biriktirilmagan",
          'Не заполнена размерная матрица'
        ),
        description: tx(
          lang,
          `${refLabel}: Umumiy buyurtma soni (${qOrder}) kiritilgan, lekin razmerlar kesimida matritsa yo'q.`,
          `${refLabel}: Задан общий объём (${qOrder} шт), но размерная сетка отсутствует.`
        ),
        affectedRefs: [orderNo || row.id],
      });
    }
  }

  for (const [, dups] of duplicateRowMap.entries()) {
    if (dups.length > 1) {
      const f = dups[0];
      pushFinding({
        severity: 'warning',
        module: 'orders',
        targetTab: 'buyurtmalar',
        title: tx(
          lang,
          'Takrorlangan Zakaz + Model + Rang qatori',
          'Дублирующая строка Заказ + Модель + Цвет'
        ),
        description: tx(
          lang,
          `${f.orderNo} · ${f.model} · ${f.color}: jadvalda ${dups.length} marta kiritilgan.`,
          `${f.orderNo} · ${f.model} · ${f.color}: встречается в таблице ${dups.length} раза.`
        ),
        affectedRefs: [f.orderNo, f.model, f.color].filter(Boolean),
        metricValue: `${dups.length}x`,
      });
    }
  }

  // Open order issues inside Order[]
  const openIssues = orders.flatMap(o =>
    (o.issues || [])
      .filter(iss => iss.status === 'open')
      .map(iss => ({ order: o, iss }))
  );
  if (openIssues.length > 0) {
    pushFinding({
      severity: 'warning',
      module: 'orders',
      targetTab: 'buyurtmalar',
      title: tx(
        lang,
        `${openIssues.length} ta ochiq buyurtma muammosi mavjud`,
        `Обнаружено ${openIssues.length} открытых проблем по заказам`
      ),
      description: openIssues
        .slice(0, 4)
        .map(x => `${x.order.mosCode || x.order.orderNumber}: ${x.iss.text}`)
        .join(' | '),
      affectedRefs: openIssues
        .slice(0, 5)
        .map(x => x.order.mosCode || x.order.orderNumber),
      metricValue: String(openIssues.length),
    });
  }

  // 2. Nakladnoy, Packing List, QR & Waybills
  const defectChecks = evaluateDefectChecks(packingRows, ledgerRows);
  const blockedChecks = defectChecks.filter(c => c.isBlocked);
  const packingQtyTotal = packingRows.reduce((s, r) => s + (Number(r.qty) || 0), 0);

  if (blockedChecks.length > 0) {
    pushFinding({
      severity: 'critical',
      module: 'nakladnoy',
      targetTab: 'nakladnoy',
      title: tx(
        lang,
        `${blockedChecks.length} ta qadoqlash qatorida markirovka bloklangan`,
        `Заблокирована печать маркировки по ${blockedChecks.length} строкам`
      ),
      description: blockedChecks
        .slice(0, 4)
        .map(
          b =>
            `${b.row.orderNo} (${b.row.color}, тара №${b.row.taraNo}): Jami upak (${b.cumulativeTotalPack}) > Tarqatish (${b.razdacha})`
        )
        .join('; '),
      affectedRefs: Array.from(
        new Set(blockedChecks.map(b => b.row.orderNo).filter(Boolean))
      ).slice(0, 8),
      metricValue: String(blockedChecks.length),
    });
  }

  // Duplicate QR codes across different bagUids
  const qrBagMap = new Map<string, Set<string>>();
  const taraOrderMap = new Map<string, Set<string>>();
  let missingWeightCount = 0;
  let shippedWithoutIndexCount = 0;

  for (const r of packingRows) {
    const qr = normStr(r.qrCode);
    if (qr) {
      const set = qrBagMap.get(qr) || new Set<string>();
      set.add(r.bagUid);
      qrBagMap.set(qr, set);
    }
    const tara = normStr(r.taraNo);
    const ord = normKey(r.orderNo);
    if (tara && ord) {
      const tk = `${ord}||${tara.toUpperCase()}`;
      const set = taraOrderMap.get(tk) || new Set<string>();
      set.add(r.bagUid);
      taraOrderMap.set(tk, set);
    }
    if (r.weightKg === '' || r.weightKg === undefined || Number(r.weightKg) <= 0) {
      missingWeightCount++;
    }
    if (r.selectedForShipment && !r.shipmentNo.trim()) {
      shippedWithoutIndexCount++;
    }
  }

  const dupQrs = Array.from(qrBagMap.entries()).filter(([, bags]) => bags.size > 1);
  if (dupQrs.length > 0) {
    pushFinding({
      severity: 'critical',
      module: 'nakladnoy',
      targetTab: 'nakladnoy',
      title: tx(
        lang,
        "Turli qoplarda bir xil QR-kod takrorlangan",
        'Обнаружены дублирующиеся QR-коды на разных тарах'
      ),
      description: tx(
        lang,
        `${dupQrs.length} ta QR-kod bir nechta tarada ishlatilgan: ${dupQrs
          .slice(0, 4)
          .map(([q]) => q)
          .join(', ')}.`,
        `${dupQrs.length} QR-кодов привязаны к разным мешкам: ${dupQrs
          .slice(0, 4)
          .map(([q]) => q)
          .join(', ')}.`
      ),
      affectedRefs: dupQrs.slice(0, 6).map(([q]) => q),
      metricValue: String(dupQrs.length),
    });
  }

  const dupTaras = Array.from(taraOrderMap.entries()).filter(([, bags]) => bags.size > 1);
  if (dupTaras.length > 0) {
    pushFinding({
      severity: 'warning',
      module: 'nakladnoy',
      targetTab: 'nakladnoy',
      title: tx(
        lang,
        'Bir buyurtma ichida tara raqami takrorlangan',
        'Повторяющиеся номера тары в рамках одного заказа'
      ),
      description: tx(
        lang,
        `${dupTaras.length} ta holatda bir xil zakazda bir xil tara № topildi.`,
        `В ${dupTaras.length} случаях внутри одного заказа обнаружен одинаковый № тары.`
      ),
      affectedRefs: dupTaras.slice(0, 5).map(([k]) => k.replace('||', ' #')),
      metricValue: String(dupTaras.length),
    });
  }

  if (missingWeightCount > 0) {
    pushFinding({
      severity: 'warning',
      module: 'nakladnoy',
      targetTab: 'nakladnoy',
      title: tx(
        lang,
        `${missingWeightCount} ta qadoqlash qatorida vazn (brutto) kiritilmagan`,
        `Не указан вес брутто в ${missingWeightCount} строках упаковки`
      ),
      description: tx(
        lang,
        "Nakladnoy hujjatini to'liq shakllantirish uchun qoplarning brutto vaznini kiriting.",
        'Для корректного формирования накладной необходимо заполнить вес брутто.'
      ),
      affectedRefs: [],
      metricValue: String(missingWeightCount),
    });
  }

  if (shippedWithoutIndexCount > 0) {
    pushFinding({
      severity: 'warning',
      module: 'nakladnoy',
      targetTab: 'nakladnoy',
      title: tx(
        lang,
        "Otgruzka belgilangan, lekin otgruzka raqami bo'sh",
        'Отмечено к отгрузке без номера отгрузки'
      ),
      description: tx(
        lang,
        `${shippedWithoutIndexCount} ta qator «Otgruzka» belgisiga ega, biroq otgruzka raqami ko'rsatilmagan.`,
        `${shippedWithoutIndexCount} строк помечены к отгрузке, но не имеют номера отгрузки.`
      ),
      affectedRefs: [],
      metricValue: String(shippedWithoutIndexCount),
    });
  }

  // Waybill integrity checks
  for (const wb of waybills.slice(0, 25)) {
    const rowSum = wb.rows.reduce((s, r) => s + (Number(r.qty) || 0), 0);
    if (rowSum !== wb.totalQty) {
      pushFinding({
        severity: 'critical',
        module: 'nakladnoy',
        targetTab: 'nakladnoy',
        title: tx(
          lang,
          `Nakladnoy №${wb.waybillNo} yig'indisi mos emas`,
          `Ошибка итогов в накладной №${wb.waybillNo}`
        ),
        description: tx(
          lang,
          `Qatorlar yig'indisi (${rowSum}) hujjat jami (${wb.totalQty}) bilan teng emas.`,
          `Сумма строк (${rowSum}) не совпадает с итогом документа (${wb.totalQty}).`
        ),
        affectedRefs: [`№${wb.waybillNo}`],
      });
    }
  }

  // 3. Warehouse Audit (IndexedDB Ombor tekshiruvi)
  const expectedDate = input.warehouseExpectedDate || getYesterdayDdMmYyyy();
  const skladValidations = validateSkladBatchIncremental(
    skladRows,
    optionRows,
    expectedDate,
    input.warehouseColorAbbrs
  );
  const optionValidations = validateAllOptions(optionRows);
  const warehouseReport = buildInfoCheckReport(
    skladRows,
    optionRows,
    skladValidations,
    optionValidations,
    expectedDate
  );

  const sampleWarehouseErrors: Array<{
    order: string;
    tara: string;
    field: string;
    message: string;
  }> = [];

  if (warehouseReport.errorBoxesCount > 0) {
    for (const sr of skladRows) {
      const val = skladValidations.get(sr.id);
      if (val && val.errors.length > 0) {
        for (const err of val.errors.slice(0, 2)) {
          sampleWarehouseErrors.push({
            order: sr.Заказ || '—',
            tara: sr['№ тары'] || '—',
            field: err.field,
            message: err.message,
          });
        }
      }
      if (sampleWarehouseErrors.length >= 15) break;
    }

    pushFinding({
      severity: 'critical',
      module: 'warehouse_audit',
      targetTab: 'ombor_tekshiruvi',
      title: tx(
        lang,
        `Ombor tekshiruvida ${warehouseReport.errorBoxesCount} ta xatoli quti aniqlandi`,
        `В модуле проверки склада выявлено ${warehouseReport.errorBoxesCount} коробок с ошибками`
      ),
      description: sampleWarehouseErrors
        .slice(0, 4)
        .map(e => `${e.order} (#${e.tara}) ${e.field}: ${e.message}`)
        .join(' | '),
      affectedRefs: Array.from(
        new Set(sampleWarehouseErrors.map(e => e.order).filter(o => o !== '—'))
      ).slice(0, 6),
      metricValue: String(warehouseReport.errorBoxesCount),
    });
  }

  if (warehouseReport.unlinkedBoxesCount > 0) {
    pushFinding({
      severity: 'warning',
      module: 'warehouse_audit',
      targetTab: 'ombor_tekshiruvi',
      title: tx(
        lang,
        `${warehouseReport.unlinkedBoxesCount} ta quti Opsiyalar (Etalon) jadvaliga ulanmagan`,
        `${warehouseReport.unlinkedBoxesCount} коробок не найдены в справочнике Опции`
      ),
      description: tx(
        lang,
        "Sklad jadvalidagi zakazlar Opsiyalar etalon ro'yxatida topilmadi.",
        'Заказы из таблицы Склад отсутствуют в эталонной таблице Опции.'
      ),
      affectedRefs: [],
      metricValue: String(warehouseReport.unlinkedBoxesCount),
    });
  }

  // 4. Inventory & Warehouse Boxes
  const lowStockItems = inventory.filter(
    it => Number(it.quantity) <= Number(it.minThreshold)
  );
  const negativeStockItems = inventory.filter(it => Number(it.quantity) < 0);

  if (negativeStockItems.length > 0) {
    pushFinding({
      severity: 'critical',
      module: 'inventory',
      targetTab: 'settings',
      title: tx(
        lang,
        'Omborda manfiy xom-ashyo qoldig\'i',
        'Отрицательный остаток сырья на складе'
      ),
      description: negativeStockItems
        .map(i => `${i.name}: ${i.quantity} ${i.unit}`)
        .join(', '),
      affectedRefs: negativeStockItems.map(i => i.name),
      metricValue: String(negativeStockItems.length),
    });
  }

  if (lowStockItems.length > 0) {
    pushFinding({
      severity: 'warning',
      module: 'inventory',
      targetTab: 'settings',
      title: tx(
        lang,
        `${lowStockItems.length} ta xom-ashyo minimal limitdan kam`,
        `${lowStockItems.length} позиций сырья ниже минимального остатка`
      ),
      description: lowStockItems
        .slice(0, 5)
        .map(i => `${i.name} (${i.quantity}/${i.minThreshold} ${i.unit})`)
        .join(', '),
      affectedRefs: lowStockItems.slice(0, 5).map(i => i.name),
      metricValue: String(lowStockItems.length),
    });
  }

  // Boxes checks
  const dupBoxMap = new Map<string, number>();
  let invalidBoxCount = 0;
  for (const b of boxes) {
    const key = `${normKey(b.orderNumber)}||${normKey(b.boxNumber)}`;
    if (normKey(b.boxNumber)) {
      dupBoxMap.set(key, (dupBoxMap.get(key) || 0) + 1);
    }
    if (!normStr(b.orderNumber) || Number(b.quantity) <= 0) {
      invalidBoxCount++;
    }
  }
  const dupBoxes = Array.from(dupBoxMap.entries()).filter(([, c]) => c > 1);
  if (dupBoxes.length > 0 || invalidBoxCount > 0) {
    pushFinding({
      severity: 'warning',
      module: 'inventory',
      targetTab: 'buyurtmalar',
      title: tx(
        lang,
        'Tayyor qutilar (Boxes) maʼlumotlarida nomuvofiqlik',
        'Несоответствия в учёте готовых коробок (Boxes)'
      ),
      description: tx(
        lang,
        `Takroriy quti raqamlari: ${dupBoxes.length} ta; zakazsiz yoki 0 miqdorli qutilar: ${invalidBoxCount} ta.`,
        `Дублей номеров тар: ${dupBoxes.length}; коробок без заказа или с кол-вом 0: ${invalidBoxCount}.`
      ),
      affectedRefs: dupBoxes.slice(0, 4).map(([k]) => k.replace('||', ' #')),
    });
  }

  // 5. Defects & Print Tasks
  const openDefects = defects.filter(
    d => d.status === 'Ochq' || d.status === 'Jarayonda'
  );
  if (openDefects.length > 0) {
    const openDefectQty = openDefects.reduce((s, d) => s + (Number(d.quantity) || 0), 0);
    pushFinding({
      severity: 'warning',
      module: 'defects',
      targetTab: 'buyurtmalar',
      title: tx(
        lang,
        `${openDefects.length} ta yopilmagan brak akti (${openDefectQty} dona)`,
        `${openDefects.length} незакрытых актов брака (${openDefectQty} шт)`
      ),
      description: openDefects
        .slice(0, 4)
        .map(d => `${d.orderNumber}: ${d.quantity} dona (${d.status})`)
        .join(', '),
      affectedRefs: openDefects.slice(0, 5).map(d => d.orderNumber),
      metricValue: `${openDefectQty}`,
    });
  }

  const invalidPrintTasks = printTasks.filter(
    pt => Number(pt.completedQty) > Number(pt.totalQuantity)
  );
  if (invalidPrintTasks.length > 0) {
    pushFinding({
      severity: 'warning',
      module: 'print',
      targetTab: 'buyurtmalar',
      title: tx(
        lang,
        'Chop etish topshirigʻida bajarilgan son rejadan katta',
        'В задании на печать выполнено больше плана'
      ),
      description: invalidPrintTasks
        .map(pt => `${pt.orderNumber}: ${pt.completedQty}/${pt.totalQuantity}`)
        .join(', '),
      affectedRefs: invalidPrintTasks.map(pt => pt.orderNumber),
    });
  }

  // 6. Users & Customers
  const activeUsers = users.filter(u => u.activeStatus);
  const usernameCounts = new Map<string, number>();
  const pinCounts = new Map<string, number>();
  for (const u of users) {
    const uname = normStr(u.username).toLowerCase();
    if (uname) usernameCounts.set(uname, (usernameCounts.get(uname) || 0) + 1);
    const pin = normStr(u.pin);
    if (pin && u.activeStatus) pinCounts.set(pin, (pinCounts.get(pin) || 0) + 1);
  }
  const dupPins = Array.from(pinCounts.entries()).filter(([, c]) => c > 1);
  if (dupPins.length > 0) {
    pushFinding({
      severity: 'critical',
      module: 'users',
      targetTab: 'settings',
      title: tx(
        lang,
        'Faol xodimlarda bir xil PIN-kod ishlatilgan',
        'Обнаружены повторяющиеся PIN-коды у активных сотрудников'
      ),
      description: tx(
        lang,
        `${dupPins.length} ta PIN-kod bir nechta xodimga biriktirilgan — kirish xavfsizligi uchun har bir xodimga alohida PIN bering.`,
        `${dupPins.length} PIN-кода используются несколькими сотрудниками — назначьте уникальные PIN-коды.`
      ),
      affectedRefs: [],
      metricValue: String(dupPins.length),
    });
  }

  const dupUsernames = Array.from(usernameCounts.entries()).filter(([, c]) => c > 1);
  if (dupUsernames.length > 0) {
    pushFinding({
      severity: 'critical',
      module: 'users',
      targetTab: 'settings',
      title: tx(
        lang,
        'Takrorlangan foydalanuvchi logini (username)',
        'Дублирующиеся логины (username) пользователей'
      ),
      description: dupUsernames.map(([u]) => u).join(', '),
      affectedRefs: dupUsernames.map(([u]) => u),
    });
  }

  const weakCustomers = customers.filter(c => !normStr(c.phone));
  if (weakCustomers.length > 0) {
    pushFinding({
      severity: 'info',
      module: 'customers',
      targetTab: 'settings',
      title: tx(
        lang,
        `${weakCustomers.length} ta mijozda telefon raqami yo'q`,
        `У ${weakCustomers.length} клиентов не указан телефон`
      ),
      description: weakCustomers
        .slice(0, 5)
        .map(c => c.name || c.company)
        .join(', '),
      affectedRefs: weakCustomers.slice(0, 5).map(c => c.name),
    });
  }

  // 7. Google Sheets & Google Tasks Sync Checks
  const pendingTaskQueue = input.pendingTaskQueue || [];
  const stageBindings = input.stageSheetBindings || {};
  const boundStagesCount = Object.values(stageBindings).filter(
    b => b && b.spreadsheetId
  ).length;

  if (pendingTaskQueue.length > 0) {
    pushFinding({
      severity: 'info',
      module: 'sync',
      targetTab: 'workspace',
      title: tx(
        lang,
        `Google Tasks navbatida ${pendingTaskQueue.length} ta sinxronlanmagan o'zgarish bor`,
        `В очереди Google Tasks ${pendingTaskQueue.length} несинхронизированных изменений`
      ),
      description: tx(
        lang,
        'Workspace bo‘limida Google Tasks sinxronizatsiyasini tasdiqlang.',
        'Подтвердите синхронизацию Google Tasks в разделе Workspace.'
      ),
      affectedRefs: pendingTaskQueue.slice(0, 5).map(p => p.orderCode),
      metricValue: String(pendingTaskQueue.length),
    });
  }

  const summaryStats: ErpAuditSummaryStats = {
    distinctOrdersCount: distinctOrdersSet.size,
    ledgerRowsCount: ledgerRows.length,
    sizeMatricesCount: Object.keys(sizeMatrices).length,
    totalQtyOrder,
    totalQtyCut,
    totalQtyDistribution,
    totalQtySewing,
    totalQtyPackaging,
    totalQtyDefect,
    totalQtyShipped,
    packingRowsCount: packingRows.length,
    packingQtyTotal,
    blockedPackingCount: blockedChecks.length,
    waybillsCount: waybills.length,
    warehouseAuditSkladCount: skladRows.length,
    warehouseAuditOptionsCount: optionRows.length,
    warehouseAuditErrorRows: warehouseReport.errorBoxesCount,
    warehouseAuditUnlinkedRows: warehouseReport.unlinkedBoxesCount,
    inventoryItemsCount: inventory.length,
    lowStockCount: lowStockItems.length,
    boxesCount: boxes.length,
    defectsCount: defects.length,
    openDefectsCount: openDefects.length,
    printTasksCount: printTasks.length,
    customersCount: customers.length,
    usersCount: users.length,
    activeUsersCount: activeUsers.length,
    auditLogsCount: auditLogs.length,
    pendingTaskSyncCount: pendingTaskQueue.length,
    boundSheetsStagesCount: boundStagesCount,
  };

  // Module coverage breakdown
  const coverageDefs: Array<{
    module: AuditDomainModule;
    targetTab: AuditTargetTab;
    recordsChecked: number;
  }> = [
    { module: 'orders', targetTab: 'buyurtmalar', recordsChecked: ledgerRows.length + orders.length },
    { module: 'size_matrix', targetTab: 'buyurtmalar', recordsChecked: Object.keys(sizeMatrices).length },
    { module: 'nakladnoy', targetTab: 'nakladnoy', recordsChecked: packingRows.length + waybills.length },
    { module: 'warehouse_audit', targetTab: 'ombor_tekshiruvi', recordsChecked: skladRows.length + optionRows.length },
    { module: 'inventory', targetTab: 'settings', recordsChecked: inventory.length + boxes.length },
    { module: 'defects', targetTab: 'buyurtmalar', recordsChecked: defects.length },
    { module: 'print', targetTab: 'buyurtmalar', recordsChecked: printTasks.length },
    { module: 'users', targetTab: 'settings', recordsChecked: users.length },
    { module: 'customers', targetTab: 'settings', recordsChecked: customers.length },
    { module: 'sync', targetTab: 'workspace', recordsChecked: boundStagesCount + pendingTaskQueue.length },
  ];

  const moduleCoverage: ModuleCoverageMetric[] = coverageDefs.map(def => {
    const matching = findings.filter(f => f.module === def.module);
    return {
      module: def.module,
      targetTab: def.targetTab,
      recordsChecked: def.recordsChecked,
      criticalCount: matching.filter(m => m.severity === 'critical').length,
      warningCount: matching.filter(m => m.severity === 'warning').length,
      infoCount: matching.filter(m => m.severity === 'info').length,
    };
  });

  // Sort findings: critical -> warning -> info
  const sevRank: Record<AuditSeverity, number> = { critical: 0, warning: 1, info: 2 };
  findings.sort((a, b) => sevRank[a.severity] - sevRank[b.severity]);

  // Build compact AI snapshot (bounded size for fast, accurate Gemini reasoning)
  const topOrdersSummary = [...ledgerRows]
    .sort((a, b) => {
      const riskA = (a.difference < 0 ? 100000 : 0) + (Number(a.qtyOrder) || 0);
      const riskB = (b.difference < 0 ? 100000 : 0) + (Number(b.qtyOrder) || 0);
      return riskB - riskA;
    })
    .slice(0, 60)
    .map(r => ({
      orderNo: r.orderNo,
      model: r.model,
      color: r.color,
      month: r.month,
      qtyOrder: Number(r.qtyOrder) || 0,
      qtyCut: Number(r.qtyCut) || 0,
      qtyDistribution: Number(r.qtyDistribution) || 0,
      qtySewing: Number(r.qtySewing) || 0,
      qtyPackaging: Number(r.qtyPackaging) || 0,
      qtyDefect: Number(r.qtyDefect) || 0,
      qtyShipped: Number(r.qtyShipped) || 0,
      difference: Number(r.difference) || 0,
      percent: Number(r.percent) || 0,
    }));

  const uniqueBagsCount = new Set(packingRows.map(r => r.bagUid)).size;
  const shippedBagsCount = new Set(
    packingRows.filter(r => r.selectedForShipment).map(r => r.bagUid)
  ).size;

  const roleCounts: Record<string, number> = {};
  for (const u of users) {
    roleCounts[u.role] = (roleCounts[u.role] || 0) + 1;
  }

  const compactSnapshot: ErpCompactAiSnapshot = {
    generatedAt,
    summaryStats,
    topOrdersSummary,
    nakladnoySummary: {
      packingRowsCount: packingRows.length,
      totalBags: uniqueBagsCount,
      shippedBagsCount,
      blockedCount: blockedChecks.length,
      waybillsCount: waybills.length,
      recentWaybills: waybills.slice(0, 15).map(w => ({
        waybillNo: w.waybillNo,
        waybillDate: w.waybillDate,
        totalQty: w.totalQty,
        totalTara: w.totalTara,
      })),
    },
    warehouseAuditSummary: {
      skladCount: skladRows.length,
      optionsCount: optionRows.length,
      errorBoxesCount: warehouseReport.errorBoxesCount,
      unlinkedBoxesCount: warehouseReport.unlinkedBoxesCount,
      sampleErrors: sampleWarehouseErrors,
    },
    inventoryAlerts: lowStockItems.slice(0, 20).map(i => ({
      name: i.name,
      category: i.category,
      quantity: i.quantity,
      minThreshold: i.minThreshold,
      unit: i.unit,
    })),
    defectSummary: defects.slice(0, 20).map(d => ({
      orderNumber: d.orderNumber,
      defectType: d.defectType,
      quantity: d.quantity,
      status: d.status,
    })),
    syncStatus: {
      linkedSheetTitle:
        input.linkedSheetSource?.spreadsheetTitle ||
        input.linkedSheetSource?.sheetTitle,
      linkedSheetLastSync: input.linkedSheetSource?.lastPulledAt,
      boundStagesCount,
      tasksSyncEnabled: Boolean(input.taskSyncConfig?.enabled),
      pendingTaskChanges: pendingTaskQueue.length,
    },
    usersSummary: {
      total: users.length,
      active: activeUsers.length,
      roles: roleCounts,
    },
  };

  return {
    generatedAt,
    summaryStats,
    findings,
    moduleCoverage,
    compactSnapshot,
  };
}

export async function collectAndAuditErpSystem(
  appState: {
    orders: Order[];
    ledgerRows: FactoryLedgerRow[];
    sizeMatrices: Record<string, OrderSizeMatrix>;
    inventory: InventoryItem[];
    boxes: WarehouseBox[];
    defects: DefectItem[];
    printTasks: PrintTask[];
    customers: Customer[];
    users: AppUser[];
    auditLogs: AuditLog[];
  },
  lang: Language = 'uz'
): Promise<ErpAuditReport> {
  const packingRows = loadPackingRows();
  const waybills = loadSavedWaybills();
  const linkedSheetSource = loadLinkedSheetSource();
  const stageSheetBindings = loadStageSheetBindings();
  const sheetsAutoSyncConfig = loadSheetsAutoSyncConfig();
  const taskSyncConfig = loadOrderTaskSyncConfig();
  const pendingTaskQueue = loadPendingSyncQueue();

  let skladRows: SkladRow[] = [];
  let optionRows: OptionRow[] = [];
  let warehouseExpectedDate: string | undefined;
  let warehouseColorAbbrs: string[] | undefined;

  try {
    const whData = await warehouseAuditStorage.loadAll();
    skladRows = whData.sklad || [];
    optionRows = whData.options || [];
    warehouseExpectedDate = whData.settings?.expectedDate;
    warehouseColorAbbrs = whData.settings?.colorAbbreviations;
  } catch (err) {
    console.warn('Warehouse IndexedDB read skipped during ERP audit:', err);
  }

  return runDeterministicErpAudit(
    {
      ...appState,
      packingRows,
      waybills,
      skladRows,
      optionRows,
      warehouseExpectedDate,
      warehouseColorAbbrs,
      linkedSheetSource,
      stageSheetBindings,
      sheetsAutoSyncConfig,
      taskSyncConfig,
      pendingTaskQueue,
    },
    lang
  );
}
