import {
  DEFAULT_BRANDS,
  DEFAULT_MONTHS,
  FactoryLedgerRow,
  OrderSizeMatrix,
  recalcLedgerRowFromMatrix,
} from './ordersSizeStore';
import {
  ERP_DATA_RESTORED_EVENT,
  ErpSyncSnapshot,
  ErpWarehouseAuditSnapshot,
  SafetySnapshotRecord,
  SafetySnapshotSummary,
  SnapshotSafetyReason,
  applyErpSyncSnapshotToLocal,
  buildFullErpSyncSnapshot,
  getOfflineSyncDb,
} from './offlineSyncQueue';
import { warehouseAuditStorage } from '../warehouse-audit/services/storageService';
import { OptionRow, SkladRow } from '../warehouse-audit/types';

export const MAX_SAFETY_SNAPSHOTS = 10;

export interface SnapshotRecordCounts {
  orders: number;
  packingRows: number;
  waybills: number;
  warehouseBoxes: number;
  auditSklad: number;
  auditOptions: number;
  labels: number;
  users: number;
  total: number;
}

export interface SnapshotOverwriteRisk {
  localCounts: SnapshotRecordCounts;
  incomingCounts: SnapshotRecordCounts;
  isIncomingEmpty: boolean;
  missingLocalOrderCount: number;
  containsSampleOrderCodes: boolean;
  requiresConfirmation: boolean;
}

export interface ParsedErpBackupResult {
  snapshot: Partial<ErpSyncSnapshot>;
  formatLabel: string;
  exportedAt: string | null;
  counts: SnapshotRecordCounts;
}

function asArray<T = unknown>(val: unknown): T[] {
  return Array.isArray(val) ? (val as T[]) : [];
}

function asObject<T extends Record<string, unknown>>(val: unknown): T {
  return val && typeof val === 'object' && !Array.isArray(val) ? (val as T) : ({} as T);
}

export function countSnapshotRecords(snapshot?: Partial<ErpSyncSnapshot> | null): SnapshotRecordCounts {
  if (!snapshot) {
    return {
      orders: 0,
      packingRows: 0,
      waybills: 0,
      warehouseBoxes: 0,
      auditSklad: 0,
      auditOptions: 0,
      labels: 0,
      users: 0,
      total: 0,
    };
  }
  const orders = asArray(snapshot.ledgerRows).length;
  const packingRows = asArray(snapshot.packingRows).length;
  const waybills = asArray(snapshot.waybills).length;
  const warehouseBoxes = asArray(snapshot.warehouseBoxes).length;
  const auditSklad = asArray(snapshot.warehouseAudit?.sklad).length;
  const auditOptions = asArray(snapshot.warehouseAudit?.options).length;
  const labels =
    asArray(snapshot.hangtagProducts).length + asArray(snapshot.hangtagTemplates).length;
  const users = asArray(snapshot.users).length;
  const total =
    orders + packingRows + waybills + warehouseBoxes + auditSklad + auditOptions + labels;

  return {
    orders,
    packingRows,
    waybills,
    warehouseBoxes,
    auditSklad,
    auditOptions,
    labels,
    users,
    total,
  };
}

export async function buildFullErpSyncSnapshotWithAudit(): Promise<ErpSyncSnapshot> {
  const base = buildFullErpSyncSnapshot();
  try {
    if (typeof indexedDB !== 'undefined') {
      const auditData = await warehouseAuditStorage.loadAll();
      base.warehouseAudit = {
        sklad: auditData.sklad || [],
        options: auditData.options || [],
        settings: auditData.settings,
      };
    }
  } catch {
    // IndexedDB may be unavailable in non-browser test runners
  }
  return base;
}

function getIdKey(item: unknown, fallbackKeys: string[] = []): string | null {
  if (!item || typeof item !== 'object') return null;
  const rec = item as Record<string, unknown>;
  if (typeof rec.id === 'string' && rec.id.trim()) return `id:${rec.id.trim()}`;
  for (const k of fallbackKeys) {
    const v = rec[k];
    if (typeof v === 'string' && v.trim()) return `${k}:${v.trim()}`;
  }
  return null;
}

function mergeObjectArraysById<T>(
  localArr: T[],
  incomingArr: T[],
  fallbackKeys: string[] = []
): T[] {
  const result: T[] = [];
  const keyToIndex = new Map<string, number>();

  for (const item of localArr) {
    const key = getIdKey(item, fallbackKeys);
    if (key && keyToIndex.has(key)) continue;
    if (key) keyToIndex.set(key, result.length);
    result.push(item);
  }

  for (const item of incomingArr) {
    const key = getIdKey(item, fallbackKeys);
    if (!key) {
      result.push(item);
      continue;
    }
    const existingIdx = keyToIndex.get(key);
    if (existingIdx === undefined) {
      keyToIndex.set(key, result.length);
      result.push(item);
      continue;
    }
    // Keep existing local data intact while filling missing fields or adopting newer updatedAt
    const localRec = result[existingIdx] as Record<string, unknown>;
    const incRec = item as Record<string, unknown>;
    const localTs = Number(localRec.updatedAt) || Date.parse(String(localRec.updatedAt || '')) || 0;
    const incTs = Number(incRec.updatedAt) || Date.parse(String(incRec.updatedAt || '')) || 0;
    if (incTs > localTs && incTs > 0) {
      result[existingIdx] = { ...localRec, ...incRec } as T;
    } else {
      result[existingIdx] = { ...incRec, ...localRec } as T;
    }
  }

  return result;
}

function mergeSizeMatrices(
  localMatrices: Record<string, unknown>,
  incomingMatrices: Record<string, unknown>
): Record<string, unknown> {
  const merged: Record<string, unknown> = { ...localMatrices };

  for (const [rowId, incRaw] of Object.entries(incomingMatrices)) {
    if (!incRaw || typeof incRaw !== 'object') continue;
    const localRaw = merged[rowId];
    if (!localRaw || typeof localRaw !== 'object') {
      merged[rowId] = incRaw;
      continue;
    }
    const localMat = localRaw as OrderSizeMatrix;
    const incMat = incRaw as OrderSizeMatrix;
    const combinedSizes = Array.from(
      new Set([...(Array.isArray(localMat.sizes) ? localMat.sizes : []), ...(Array.isArray(incMat.sizes) ? incMat.sizes : [])])
    );
    const mergedValues: OrderSizeMatrix['values'] = { ...(localMat.values || {}) };
    if (incMat.values && typeof incMat.values === 'object') {
      for (const sz of Object.keys(incMat.values)) {
        if (!mergedValues[sz]) {
          mergedValues[sz] = incMat.values[sz];
        } else {
          const lv = mergedValues[sz];
          const iv = incMat.values[sz];
          const localHasAny =
            (lv.order || 0) > 0 ||
            (lv.cut || 0) > 0 ||
            (lv.dist || 0) > 0 ||
            (lv.sew || 0) > 0 ||
            (lv.pack || 0) > 0;
          if (!localHasAny && iv) {
            mergedValues[sz] = iv;
          }
        }
      }
    }
    merged[rowId] = {
      ...incMat,
      ...localMat,
      sizes: combinedSizes,
      values: mergedValues,
      defect: Number(localMat.defect) > 0 ? localMat.defect : Number(incMat.defect) || 0,
    };
  }

  return merged;
}

function mergeStringUnions(...lists: Array<unknown>): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const raw of list) {
      const s = String(raw || '').trim();
      if (!s || seen.has(s)) continue;
      seen.add(s);
      out.push(s);
    }
  }
  return out;
}

/**
 * Non-destructively merges an incoming snapshot into the current local snapshot.
 * Existing local records are never wiped or dropped; incoming unique records are appended
 * and missing metadata fields are filled in cleanly.
 */
export function mergeErpSnapshots(
  local: ErpSyncSnapshot,
  incoming: Partial<ErpSyncSnapshot>
): ErpSyncSnapshot {
  const mergedMatrices = mergeSizeMatrices(
    asObject(local.sizeMatrices),
    asObject(incoming.sizeMatrices)
  );

  const mergedLedgerRows = mergeObjectArraysById<FactoryLedgerRow>(
    asArray<FactoryLedgerRow>(local.ledgerRows),
    asArray<FactoryLedgerRow>(incoming.ledgerRows)
  ).map((row) =>
    recalcLedgerRowFromMatrix(row, (mergedMatrices[row.id] as OrderSizeMatrix) || undefined)
  );

  const localAudit = local.warehouseAudit || { sklad: [], options: [] };
  const incAudit = incoming.warehouseAudit || { sklad: [], options: [] };
  const mergedAudit: ErpWarehouseAuditSnapshot | null =
    local.warehouseAudit || incoming.warehouseAudit
      ? {
          sklad: mergeObjectArraysById(asArray(localAudit.sklad), asArray(incAudit.sklad)),
          options: mergeObjectArraysById(asArray(localAudit.options), asArray(incAudit.options)),
          settings: localAudit.settings || incAudit.settings,
        }
      : null;

  const localQr = parseInt(String(local.nakladnoyQrCounter || '0'), 10) || 0;
  const incQr = parseInt(String(incoming.nakladnoyQrCounter || '0'), 10) || 0;
  const maxQr = Math.max(localQr, incQr);

  const localWb = parseInt(String(local.nakladnoyLastWaybillNo || '0'), 10) || 0;
  const incWb = parseInt(String(incoming.nakladnoyLastWaybillNo || '0'), 10) || 0;
  const maxWb = Math.max(localWb, incWb);

  return {
    capturedAt: new Date().toISOString(),
    appVersion: local.appVersion || incoming.appVersion || '1.2.0',
    ledgerRows: mergedLedgerRows,
    sizeMatrices: mergedMatrices,
    months: mergeStringUnions(local.months, incoming.months, DEFAULT_MONTHS),
    brands: mergeStringUnions(local.brands, incoming.brands, DEFAULT_BRANDS),
    packingRows: mergeObjectArraysById(
      asArray(local.packingRows),
      asArray(incoming.packingRows),
      ['qrCode']
    ),
    waybills: mergeObjectArraysById(
      asArray(local.waybills),
      asArray(incoming.waybills),
      ['waybillNo']
    ),
    warehouseBoxes: mergeObjectArraysById(
      asArray(local.warehouseBoxes),
      asArray(incoming.warehouseBoxes),
      ['boxNumber']
    ),
    users: mergeObjectArraysById(
      asArray(local.users),
      asArray(incoming.users),
      ['username']
    ),
    homeConfig: local.homeConfig || incoming.homeConfig || null,
    modelImages: {
      ...asObject<Record<string, string>>(incoming.modelImages),
      ...asObject<Record<string, string>>(local.modelImages),
    },
    nakladnoySignatories: local.nakladnoySignatories || incoming.nakladnoySignatories || null,
    nakladnoyQrCounter: maxQr > 0 ? String(maxQr) : null,
    nakladnoyIssuedQrs: mergeStringUnions(
      local.nakladnoyIssuedQrs,
      incoming.nakladnoyIssuedQrs
    ),
    nakladnoyLastWaybillNo: maxWb > 0 ? String(maxWb) : null,
    hangtagProducts: mergeObjectArraysById(
      asArray(local.hangtagProducts),
      asArray(incoming.hangtagProducts)
    ),
    hangtagFolders: mergeObjectArraysById(
      asArray(local.hangtagFolders),
      asArray(incoming.hangtagFolders),
      ['name']
    ),
    hangtagTemplates: mergeObjectArraysById(
      asArray(local.hangtagTemplates),
      asArray(incoming.hangtagTemplates)
    ),
    stageSheetBindings: local.stageSheetBindings ?? incoming.stageSheetBindings ?? null,
    linkedGoogleSheet: local.linkedGoogleSheet ?? incoming.linkedGoogleSheet ?? null,
    warehouseAudit: mergedAudit,
  };
}

export function analyzeSnapshotOverwriteRisk(
  local: ErpSyncSnapshot,
  incoming: Partial<ErpSyncSnapshot>
): SnapshotOverwriteRisk {
  const localCounts = countSnapshotRecords(local);
  const incomingCounts = countSnapshotRecords(incoming);

  const incomingOrderIds = new Set(
    asArray<Record<string, unknown>>(incoming.ledgerRows)
      .map((r) => String(r?.id || '').trim())
      .filter(Boolean)
  );
  const localOrders = asArray<Record<string, unknown>>(local.ledgerRows);
  const missingLocalOrderCount = localOrders.filter((r) => {
    const id = String(r?.id || '').trim();
    return id && !incomingOrderIds.has(id);
  }).length;

  const sampleCodes = new Set(['MOS-2610.01', 'TM-2609.55']);
  const incomingHasSampleCodes =
    asArray<Record<string, unknown>>(incoming.ledgerRows).some((r) =>
      sampleCodes.has(String(r?.orderNo || '').trim().toUpperCase())
    ) ||
    asArray<Record<string, unknown>>(incoming.warehouseAudit?.options).some((r) =>
      sampleCodes.has(String(r?.['Заказ'] || '').trim().toUpperCase())
    );

  const isIncomingEmpty =
    incomingCounts.orders === 0 &&
    incomingCounts.packingRows === 0 &&
    incomingCounts.waybills === 0 &&
    incomingCounts.warehouseBoxes === 0 &&
    incomingCounts.auditSklad === 0 &&
    incomingCounts.auditOptions === 0;

  const requiresConfirmation =
    (isIncomingEmpty && localCounts.total > 0) ||
    missingLocalOrderCount > 0 ||
    (localCounts.packingRows > 0 && incomingCounts.packingRows < localCounts.packingRows) ||
    (localCounts.auditSklad > 0 && incomingCounts.auditSklad < localCounts.auditSklad) ||
    (incomingHasSampleCodes && localCounts.total > 0);

  return {
    localCounts,
    incomingCounts,
    isIncomingEmpty,
    missingLocalOrderCount,
    containsSampleOrderCodes: incomingHasSampleCodes,
    requiresConfirmation,
  };
}

export async function captureSafetySnapshot(
  reason: SnapshotSafetyReason,
  label: string,
  overrideSnapshot?: ErpSyncSnapshot
): Promise<SafetySnapshotRecord | null> {
  try {
    const snapshot = overrideSnapshot || (await buildFullErpSyncSnapshotWithAudit());
    const counts = countSnapshotRecords(snapshot);
    if (reason !== 'manual' && counts.total === 0) {
      return null;
    }

    const db = await getOfflineSyncDb();
    if (!db) return null;

    const capturedAt = new Date().toISOString();
    const record: SafetySnapshotRecord = {
      id: `snap-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      capturedAt,
      reason,
      label,
      counts: {
        orders: counts.orders,
        packingRows: counts.packingRows,
        waybills: counts.waybills,
        warehouseBoxes: counts.warehouseBoxes,
        auditSklad: counts.auditSklad,
        auditOptions: counts.auditOptions,
      },
      snapshot,
    };

    await db.put('safety_snapshots', record);

    const all = await db.getAll('safety_snapshots');
    if (all.length > MAX_SAFETY_SNAPSHOTS) {
      const sortedOldestFirst = all.sort((a, b) =>
        a.capturedAt.localeCompare(b.capturedAt)
      );
      const excess = sortedOldestFirst.slice(0, all.length - MAX_SAFETY_SNAPSHOTS);
      const tx = db.transaction('safety_snapshots', 'readwrite');
      await Promise.all(excess.map((item) => tx.store.delete(item.id)));
      await tx.done;
    }

    return record;
  } catch (err) {
    console.warn('Could not save safety snapshot:', err);
    return null;
  }
}

export async function listSafetySnapshots(): Promise<SafetySnapshotSummary[]> {
  try {
    const db = await getOfflineSyncDb();
    if (!db) return [];
    const all = await db.getAll('safety_snapshots');
    return all
      .sort((a, b) => b.capturedAt.localeCompare(a.capturedAt))
      .map(({ snapshot: _snap, ...summary }) => summary);
  } catch {
    return [];
  }
}

export async function getSafetySnapshotById(
  id: string
): Promise<SafetySnapshotRecord | null> {
  try {
    const db = await getOfflineSyncDb();
    if (!db) return null;
    return (await db.get('safety_snapshots', id)) || null;
  } catch {
    return null;
  }
}

export async function deleteSafetySnapshot(id: string): Promise<void> {
  try {
    const db = await getOfflineSyncDb();
    if (!db) return;
    await db.delete('safety_snapshots', id);
  } catch {
    // ignore delete errors
  }
}

export async function applyErpSnapshotSafely(
  incoming: Partial<ErpSyncSnapshot>,
  options: {
    mode: 'merge' | 'replace';
    reason: SnapshotSafetyReason;
    label?: string;
  }
): Promise<{
  appliedSnapshot: ErpSyncSnapshot;
  backupRecord: SafetySnapshotRecord | null;
  counts: SnapshotRecordCounts;
}> {
  const backupRecord = await captureSafetySnapshot(
    options.reason,
    options.label ||
      (options.mode === 'merge'
        ? "Birlashtirishdan oldingi avto-zaxira"
        : "Almashtirishdan oldingi avto-zaxira")
  );

  const currentLocal = await buildFullErpSyncSnapshotWithAudit();
  const appliedSnapshot: ErpSyncSnapshot =
    options.mode === 'merge'
      ? mergeErpSnapshots(currentLocal, incoming)
      : {
          ...buildFullErpSyncSnapshot(),
          ...incoming,
          capturedAt: new Date().toISOString(),
        };

  applyErpSyncSnapshotToLocal(appliedSnapshot);

  if (appliedSnapshot.warehouseAudit) {
    try {
      const skladRows = asArray<SkladRow>(appliedSnapshot.warehouseAudit.sklad);
      const optionRows = asArray<OptionRow>(appliedSnapshot.warehouseAudit.options);
      await warehouseAuditStorage.replaceAllSklad(skladRows);
      await warehouseAuditStorage.replaceAllOptions(optionRows);
    } catch (err) {
      console.warn('Warehouse audit restore warning:', err);
    }
  }

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(ERP_DATA_RESTORED_EVENT));
  }

  return {
    appliedSnapshot,
    backupRecord,
    counts: countSnapshotRecords(appliedSnapshot),
  };
}

function appOrdersToLedgerAndMatrices(ordersList: unknown[]): {
  ledgerRows: FactoryLedgerRow[];
  sizeMatrices: Record<string, OrderSizeMatrix>;
} {
  const ledgerRows: FactoryLedgerRow[] = [];
  const sizeMatrices: Record<string, OrderSizeMatrix> = {};

  for (const raw of ordersList) {
    if (!raw || typeof raw !== 'object') continue;
    const o = raw as Record<string, unknown>;
    const id = String(o.id || `restored-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
    const sizesObj = asObject<Record<string, number>>(o.sizes);
    const sizeKeys = Object.keys(sizesObj);

    if (sizeKeys.length > 0) {
      const values: OrderSizeMatrix['values'] = {};
      for (const sz of sizeKeys) {
        values[sz] = {
          order: Number(sizesObj[sz]) || 0,
          cut: 0,
          dist: 0,
          sew: 0,
          pack: 0,
        };
      }
      sizeMatrices[id] = {
        rowId: id,
        presetId: 'custom',
        sizes: sizeKeys,
        values,
        defect: Number(o.qtyDefect) || 0,
      };
    }

    const row: FactoryLedgerRow = {
      id,
      brand: String(o.brandName || ''),
      orderNo: String(o.mosCode || o.orderNumber || ''),
      model: String(o.modelCode || o.productType || ''),
      color: String(o.color || ''),
      colorCode: String(o.colorCode || ''),
      rost: '',
      qtyOrder: Number(o.qtyOrder ?? o.totalQuantity) || 0,
      qtyCut: Number(o.qtyCut) || 0,
      qtyDistribution: Number(o.qtyPotok) || 0,
      qtySewing: Number(o.qtyPotok) || 0,
      qtyPackaging: Number(o.qtyPackaging) || 0,
      qtyDefect: Number(o.qtyDefect) || 0,
      qtyTotalPack: (Number(o.qtyPackaging) || 0) + (Number(o.qtyDefect) || 0),
      difference: 0,
      qtyShipped: 0,
      qtyStock: Number(o.qtyRemaining) || 0,
      percent: 0,
      month: String(o.deadline || o.customerName || DEFAULT_MONTHS[0]),
      notes: String(o.notes || ''),
    };

    ledgerRows.push(recalcLedgerRowFromMatrix(row, sizeMatrices[id]));
  }

  return { ledgerRows, sizeMatrices };
}

export function parseErpBackupJson(rawText: string): ParsedErpBackupResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error("JSON fayl tuzilmasi noto'g'ri yoki buzilgan.");
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error("Zaxira fayl formati noto'g'ri.");
  }

  const obj = parsed as Record<string, unknown>;

  // 1. Full System Backup exported with lossless rawSnapshot
  if (obj.rawSnapshot && typeof obj.rawSnapshot === 'object') {
    const snap = obj.rawSnapshot as Partial<ErpSyncSnapshot>;
    return {
      snapshot: snap,
      formatLabel: 'Shogirt ERP Full Backup (Lossless)',
      exportedAt: typeof obj.exportedAt === 'string' ? obj.exportedAt : snap.capturedAt || null,
      counts: countSnapshotRecords(snap),
    };
  }

  // 2. Direct ErpSyncSnapshot JSON
  if (Array.isArray(obj.ledgerRows)) {
    const snap = obj as Partial<ErpSyncSnapshot>;
    return {
      snapshot: snap,
      formatLabel: 'Shogirt ERP Snapshot JSON',
      exportedAt: typeof obj.capturedAt === 'string' ? obj.capturedAt : null,
      counts: countSnapshotRecords(snap),
    };
  }

  // 3. SafetySnapshotRecord JSON exported from snapshot history
  if (obj.snapshot && typeof obj.snapshot === 'object') {
    const snap = obj.snapshot as Partial<ErpSyncSnapshot>;
    return {
      snapshot: snap,
      formatLabel: 'Safety Snapshot JSON',
      exportedAt: typeof obj.capturedAt === 'string' ? obj.capturedAt : snap.capturedAt || null,
      counts: countSnapshotRecords(snap),
    };
  }

  // 4. Legacy full_system_backup format (sections.orders / warehouseBoxes / users)
  if (obj.exportType === 'full_system_backup' && obj.sections && typeof obj.sections === 'object') {
    const sections = obj.sections as Record<string, { items?: unknown[] }>;
    const converted = appOrdersToLedgerAndMatrices(asArray(sections.orders?.items));
    const snap: Partial<ErpSyncSnapshot> = {
      ledgerRows: converted.ledgerRows,
      sizeMatrices: converted.sizeMatrices,
      warehouseBoxes: asArray(sections.warehouseBoxes?.items),
      users: asArray(sections.users?.items),
    };
    return {
      snapshot: snap,
      formatLabel: 'Shogirt ERP Legacy Full Backup',
      exportedAt: typeof obj.exportedAt === 'string' ? obj.exportedAt : null,
      counts: countSnapshotRecords(snap),
    };
  }

  // 5. Warehouse Audit backup JSON
  if (Array.isArray(obj.sklad) && Array.isArray(obj.options)) {
    const snap: Partial<ErpSyncSnapshot> = {
      warehouseAudit: {
        sklad: obj.sklad,
        options: obj.options,
        settings: obj.settings,
      },
    };
    return {
      snapshot: snap,
      formatLabel: 'Ombor Auditi JSON',
      exportedAt: typeof obj.exportedAt === 'string' ? obj.exportedAt : null,
      counts: countSnapshotRecords(snap),
    };
  }

  // 6. Single section export JSON
  if (obj.exportType === 'single_section' && typeof obj.section === 'string') {
    const items = asArray(obj.data);
    const snap: Partial<ErpSyncSnapshot> = {};
    if (obj.section === 'orders') {
      if (items.length > 0 && typeof (items[0] as Record<string, unknown>)?.orderNo === 'string') {
        snap.ledgerRows = items;
      } else {
        const converted = appOrdersToLedgerAndMatrices(items);
        snap.ledgerRows = converted.ledgerRows;
        snap.sizeMatrices = converted.sizeMatrices;
      }
    } else if (obj.section === 'users') {
      snap.users = items;
    } else if (obj.section === 'warehouseBoxes') {
      snap.warehouseBoxes = items;
    }
    return {
      snapshot: snap,
      formatLabel: `Bo'lim JSON (${obj.section})`,
      exportedAt: typeof obj.exportedAt === 'string' ? obj.exportedAt : null,
      counts: countSnapshotRecords(snap),
    };
  }

  throw new Error("Ushbu JSON faylda tanib olinadigan Shogirt ERP ma'lumotlari topilmadi.");
}
