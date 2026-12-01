import { Order } from '../types';
import { createTask, updateTask, GoogleTaskItem } from './workspaceApis';

export const SYNC_CONFIG_STORAGE_KEY = 'tex_erp_google_tasks_sync_config_v1';
export const SYNC_MAP_STORAGE_KEY = 'tex_erp_google_tasks_sync_map_v1';
export const SYNC_QUEUE_STORAGE_KEY = 'tex_erp_google_tasks_sync_queue_v1';
export const TEX_TASKS_SYNC_UPDATED_EVENT = 'tex-tasks-sync-updated';

export type SyncableStage = 'tikuv' | 'qadoqlash' | 'yakunlandi';

export interface OrderTaskSyncConfig {
  enabled: boolean;
  taskListId: string;
  taskListTitle: string;
  lastSyncedAt?: string;
}

export interface SyncedOrderTaskMapping {
  orderId: string;
  taskId: string;
  taskListId: string;
  lastStage: Order['status'];
  lastSignature: string;
  lastSyncedAt: string;
  title: string;
}

export interface PendingOrderTaskChange {
  id: string;
  orderId: string;
  orderCode: string;
  modelCode: string;
  color: string;
  stage: SyncableStage;
  action: 'create' | 'update';
  existingTaskId?: string;
  signature: string;
  payload: {
    title: string;
    notes: string;
    status: 'needsAction' | 'completed';
    due?: string;
  };
  detectedAt: string;
}

export function loadOrderTaskSyncConfig(): OrderTaskSyncConfig {
  try {
    const raw = localStorage.getItem(SYNC_CONFIG_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        enabled: Boolean(parsed.enabled),
        taskListId: typeof parsed.taskListId === 'string' ? parsed.taskListId : '',
        taskListTitle: typeof parsed.taskListTitle === 'string' ? parsed.taskListTitle : '',
        lastSyncedAt: typeof parsed.lastSyncedAt === 'string' ? parsed.lastSyncedAt : undefined,
      };
    }
  } catch {
    // ignore storage errors
  }
  return { enabled: false, taskListId: '', taskListTitle: '' };
}

export function saveOrderTaskSyncConfig(config: OrderTaskSyncConfig): void {
  try {
    localStorage.setItem(SYNC_CONFIG_STORAGE_KEY, JSON.stringify(config));
    window.dispatchEvent(new CustomEvent(TEX_TASKS_SYNC_UPDATED_EVENT));
  } catch {
    // ignore storage errors
  }
}

export function loadOrderTaskMappings(): Record<string, SyncedOrderTaskMapping> {
  try {
    const raw = localStorage.getItem(SYNC_MAP_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') return parsed;
    }
  } catch {
    // ignore
  }
  return {};
}

export function saveOrderTaskMappings(
  mappings: Record<string, SyncedOrderTaskMapping>
): void {
  try {
    localStorage.setItem(SYNC_MAP_STORAGE_KEY, JSON.stringify(mappings));
    window.dispatchEvent(new CustomEvent(TEX_TASKS_SYNC_UPDATED_EVENT));
  } catch {
    // ignore
  }
}

export function loadPendingSyncQueue(): PendingOrderTaskChange[] {
  try {
    const raw = localStorage.getItem(SYNC_QUEUE_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {
    // ignore
  }
  return [];
}

export function savePendingSyncQueue(queue: PendingOrderTaskChange[]): void {
  try {
    localStorage.setItem(SYNC_QUEUE_STORAGE_KEY, JSON.stringify(queue));
    window.dispatchEvent(new CustomEvent(TEX_TASKS_SYNC_UPDATED_EVENT));
  } catch {
    // ignore
  }
}

function normalizeDueDateIso(deadline?: string): string | undefined {
  if (!deadline) return undefined;
  const trimmed = deadline.trim();
  const isoMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (isoMatch) {
    return `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}T00:00:00.000Z`;
  }
  const dotMatch = trimmed.match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
  if (dotMatch) {
    return `${dotMatch[3]}-${dotMatch[2]}-${dotMatch[1]}T00:00:00.000Z`;
  }
  return undefined;
}

export function getStageDisplayLabel(stage: SyncableStage): string {
  if (stage === 'tikuv') return 'Tikuv (Пошив)';
  if (stage === 'qadoqlash') return 'Qadoqlash (Упаковка)';
  return 'Yakunlandi (Завершен)';
}

export function buildOrderStageSignature(order: Order): string {
  return `${order.status}|${order.qtyOrder}|${order.qtyCut}|${order.qtyPotok}|${order.qtyPackaging}|${order.qtyDefect}`;
}

export function buildGoogleTaskPayloadForOrder(
  order: Order,
  stage: SyncableStage
): PendingOrderTaskChange['payload'] {
  const code = order.mosCode || order.orderNumber || order.id;
  const model = order.modelCode || order.productType || 'Model';
  const colorPart = order.color ? ` (${order.color})` : '';
  const prefix =
    stage === 'tikuv' ? '[Tikuv]' : stage === 'qadoqlash' ? '[Qadoqlash]' : '[Yakunlandi]';

  const title = `${prefix} ${code} — ${model}${colorPart}`;
  const notes = [
    `Tex ERP Buyurtma / Заказ: ${code}`,
    `Model: ${model}${order.brandName ? ` | Brend: ${order.brandName}` : ''}`,
    `Rang: ${order.color || '—'}`,
    `Bosqich / Этап: ${getStageDisplayLabel(stage)}`,
    `Miqdorlar: Zakaz ${order.qtyOrder || 0} | Kroy ${order.qtyCut || 0} | Tikuv ${
      order.qtyPotok || 0
    } | Qadoq ${order.qtyPackaging || 0} | Brak ${order.qtyDefect || 0}`,
    order.notes ? `Izoh: ${order.notes}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const due = normalizeDueDateIso(order.deadline);

  return {
    title,
    notes,
    status: stage === 'yakunlandi' ? 'completed' : 'needsAction',
    ...(due ? { due } : {}),
  };
}

/**
 * Pure diffing engine that detects order status transitions into 'tikuv' or 'qadoqlash'
 * (and completions to 'yakunlandi' for already-synced orders), mapping them to create/update
 * Google Tasks items against the configured taskListId.
 */
export function detectOrderTaskSyncChanges(
  prevOrderStates: Record<string, { status: Order['status']; signature: string }>,
  nextOrders: Order[],
  mappings: Record<string, SyncedOrderTaskMapping>,
  taskListId: string,
  options?: { includeAllActiveTargetOrders?: boolean }
): PendingOrderTaskChange[] {
  const changes: PendingOrderTaskChange[] = [];
  const nowIso = new Date().toISOString();

  for (const order of nextOrders) {
    const prev = prevOrderStates[order.id];
    const currentSignature = buildOrderStageSignature(order);
    const existingMap = mappings[order.id];
    const hasMappingInCurrentList = Boolean(
      existingMap && (!taskListId || existingMap.taskListId === taskListId)
    );

    const isTargetStage = order.status === 'tikuv' || order.status === 'qadoqlash';
    const isCompletedSyncedOrder =
      order.status === 'yakunlandi' && hasMappingInCurrentList;

    if (!isTargetStage && !isCompletedSyncedOrder) {
      continue;
    }

    const stageChanged = !prev || prev.status !== order.status;
    const metricsChangedWhileTracked =
      Boolean(prev) &&
      prev.signature !== currentSignature &&
      hasMappingInCurrentList;
    const needsInitialSync =
      Boolean(options?.includeAllActiveTargetOrders) &&
      isTargetStage &&
      (!hasMappingInCurrentList || existingMap.lastStage !== order.status);

    // Only enqueue if:
    // 1. Order transitioned into 'tikuv' / 'qadoqlash' (or transitioned between stages), OR
    // 2. Order was already mapped in Google Tasks and completed/updated, OR
    // 3. Explicit full scan requested for active 'tikuv'/'qadoqlash' orders
    if (!stageChanged && !metricsChangedWhileTracked && !needsInitialSync) {
      continue;
    }

    // Avoid re-queuing identical state if already synced with exact signature
    if (
      hasMappingInCurrentList &&
      existingMap.lastSignature === currentSignature &&
      existingMap.lastStage === order.status
    ) {
      continue;
    }

    const syncStage: SyncableStage = order.status as SyncableStage;
    const payload = buildGoogleTaskPayloadForOrder(order, syncStage);

    changes.push({
      id: `sync-${order.id}-${syncStage}-${Date.now()}`,
      orderId: order.id,
      orderCode: order.mosCode || order.orderNumber || order.id,
      modelCode: order.modelCode || '',
      color: order.color || '',
      stage: syncStage,
      action: hasMappingInCurrentList ? 'update' : 'create',
      existingTaskId: hasMappingInCurrentList ? existingMap.taskId : undefined,
      signature: currentSignature,
      payload,
      detectedAt: nowIso,
    });
  }

  return changes;
}

export function mergePendingSyncQueue(
  existingQueue: PendingOrderTaskChange[],
  incoming: PendingOrderTaskChange[]
): PendingOrderTaskChange[] {
  const byOrderId = new Map<string, PendingOrderTaskChange>();
  for (const item of existingQueue) {
    byOrderId.set(item.orderId, item);
  }
  for (const item of incoming) {
    byOrderId.set(item.orderId, item);
  }
  return Array.from(byOrderId.values());
}

export async function executeOrderTaskSyncBatch(
  accessToken: string,
  taskListId: string,
  items: PendingOrderTaskChange[],
  currentMappings: Record<string, SyncedOrderTaskMapping>
): Promise<{
  updatedMappings: Record<string, SyncedOrderTaskMapping>;
  syncedCount: number;
  results: GoogleTaskItem[];
}> {
  const nextMappings: Record<string, SyncedOrderTaskMapping> = { ...currentMappings };
  const results: GoogleTaskItem[] = [];

  for (const item of items) {
    let savedTask: GoogleTaskItem;
    const mapped = nextMappings[item.orderId];
    const targetTaskId =
      item.existingTaskId ||
      (mapped && mapped.taskListId === taskListId ? mapped.taskId : undefined);

    if (targetTaskId) {
      try {
        savedTask = await updateTask(accessToken, taskListId, targetTaskId, {
          title: item.payload.title,
          notes: item.payload.notes,
          status: item.payload.status,
          due: item.payload.due,
        });
      } catch (err: any) {
        // If remote task was deleted (404), recreate cleanly
        if (err?.status === 404) {
          savedTask = await createTask(accessToken, taskListId, {
            title: item.payload.title,
            notes: item.payload.notes,
            due: item.payload.due,
          });
          if (item.payload.status === 'completed') {
            savedTask = await updateTask(accessToken, taskListId, savedTask.id, {
              status: 'completed',
            });
          }
        } else {
          throw err;
        }
      }
    } else {
      savedTask = await createTask(accessToken, taskListId, {
        title: item.payload.title,
        notes: item.payload.notes,
        due: item.payload.due,
      });
      if (item.payload.status === 'completed') {
        savedTask = await updateTask(accessToken, taskListId, savedTask.id, {
          status: 'completed',
        });
      }
    }

    nextMappings[item.orderId] = {
      orderId: item.orderId,
      taskId: savedTask.id,
      taskListId,
      lastStage: item.stage,
      lastSignature: item.signature,
      lastSyncedAt: new Date().toISOString(),
      title: savedTask.title,
    };
    results.push(savedTask);
  }

  return {
    updatedMappings: nextMappings,
    syncedCount: results.length,
    results,
  };
}
