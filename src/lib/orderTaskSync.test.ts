import { describe, it, expect } from 'vitest';
import { Order } from '../types';
import {
  buildGoogleTaskPayloadForOrder,
  buildOrderStageSignature,
  detectOrderTaskSyncChanges,
  mergePendingSyncQueue,
  SyncedOrderTaskMapping,
} from './orderTaskSync';

function makeOrder(overrides: Partial<Order> = {}): Order {
  return {
    id: 'ord-1',
    orderNumber: 'MOS-540.1',
    mosCode: 'MOS-540.1',
    modelCode: 'SM-1111/160',
    brandName: 'Chust Textile',
    customerName: 'Noyabr 2026',
    customerPhone: '',
    productType: 'Футболка',
    fabricType: 'Супрем',
    color: 'Черный',
    colorCode: 'BLK',
    sizes: { M: 500, L: 500 },
    totalQuantity: 1000,
    priority: 'normal',
    qtyOrder: 1000,
    qtyCut: 1000,
    qtyPotok: 600,
    qtyPackaging: 0,
    qtyDefect: 5,
    qtyRemaining: 0,
    createdAt: '2026-11-24',
    deadline: '2026-11-30',
    status: 'tikuv',
    productionLogs: [],
    ...overrides,
  };
}

describe('orderTaskSync engine', () => {
  it('builds structured Google Task payload for tikuv and qadoqlash stages', () => {
    const tikuvOrder = makeOrder({ status: 'tikuv' });
    const tikuvPayload = buildGoogleTaskPayloadForOrder(tikuvOrder, 'tikuv');
    expect(tikuvPayload.title).toContain('[Tikuv] MOS-540.1 — SM-1111/160 (Черный)');
    expect(tikuvPayload.status).toBe('needsAction');
    expect(tikuvPayload.due).toBe('2026-11-30T00:00:00.000Z');
    expect(tikuvPayload.notes).toContain('Tikuv (Пошив)');

    const packOrder = makeOrder({ status: 'qadoqlash', qtyPackaging: 450, deadline: '05.12.2026' });
    const packPayload = buildGoogleTaskPayloadForOrder(packOrder, 'qadoqlash');
    expect(packPayload.title).toContain('[Qadoqlash] MOS-540.1');
    expect(packPayload.due).toBe('2026-12-05T00:00:00.000Z');
    expect(packPayload.notes).toContain('Qadoqlash (Упаковка)');
  });

  it('detects transition from bichuv -> tikuv as create when unmapped', () => {
    const prevStates = {
      'ord-1': {
        status: 'bichuv' as const,
        signature: 'bichuv|1000|1000|0|0|5',
      },
    };
    const nextOrders = [makeOrder({ status: 'tikuv', qtyPotok: 350 })];

    const changes = detectOrderTaskSyncChanges(prevStates, nextOrders, {}, 'list-1');
    expect(changes).toHaveLength(1);
    expect(changes[0].action).toBe('create');
    expect(changes[0].stage).toBe('tikuv');
    expect(changes[0].orderCode).toBe('MOS-540.1');
  });

  it('detects transition from tikuv -> qadoqlash as update when already mapped', () => {
    const prevOrder = makeOrder({ status: 'tikuv', qtyPotok: 600 });
    const prevStates = {
      'ord-1': {
        status: 'tikuv' as const,
        signature: buildOrderStageSignature(prevOrder),
      },
    };
    const mappings: Record<string, SyncedOrderTaskMapping> = {
      'ord-1': {
        orderId: 'ord-1',
        taskId: 'gtask-99',
        taskListId: 'list-1',
        lastStage: 'tikuv',
        lastSignature: buildOrderStageSignature(prevOrder),
        lastSyncedAt: '2026-11-24T10:00:00.000Z',
        title: '[Tikuv] MOS-540.1',
      },
    };

    const nextOrders = [makeOrder({ status: 'qadoqlash', qtyPotok: 900, qtyPackaging: 200 })];
    const changes = detectOrderTaskSyncChanges(prevStates, nextOrders, mappings, 'list-1');

    expect(changes).toHaveLength(1);
    expect(changes[0].action).toBe('update');
    expect(changes[0].existingTaskId).toBe('gtask-99');
    expect(changes[0].stage).toBe('qadoqlash');
    expect(changes[0].payload.title).toContain('[Qadoqlash]');
  });

  it('marks mapped task as completed when order reaches yakunlandi', () => {
    const prevOrder = makeOrder({ status: 'qadoqlash', qtyPackaging: 950 });
    const prevStates = {
      'ord-1': {
        status: 'qadoqlash' as const,
        signature: buildOrderStageSignature(prevOrder),
      },
    };
    const mappings: Record<string, SyncedOrderTaskMapping> = {
      'ord-1': {
        orderId: 'ord-1',
        taskId: 'gtask-99',
        taskListId: 'list-1',
        lastStage: 'qadoqlash',
        lastSignature: buildOrderStageSignature(prevOrder),
        lastSyncedAt: '2026-11-24T10:00:00.000Z',
        title: '[Qadoqlash] MOS-540.1',
      },
    };

    const nextOrders = [makeOrder({ status: 'yakunlandi', qtyPackaging: 1000 })];
    const changes = detectOrderTaskSyncChanges(prevStates, nextOrders, mappings, 'list-1');

    expect(changes).toHaveLength(1);
    expect(changes[0].action).toBe('update');
    expect(changes[0].payload.status).toBe('completed');
  });

  it('ignores orders still in yangi or bichuv and deduplicates queue by orderId', () => {
    const prevStates = {
      'ord-2': { status: 'yangi' as const, signature: 'yangi|500|0|0|0|0' },
    };
    const nextOrders = [
      makeOrder({ id: 'ord-2', status: 'bichuv', qtyCut: 500, qtyPotok: 0, qtyPackaging: 0 }),
    ];
    expect(detectOrderTaskSyncChanges(prevStates, nextOrders, {}, 'list-1')).toHaveLength(0);

    const first = detectOrderTaskSyncChanges(
      {},
      [makeOrder({ id: 'ord-1', status: 'tikuv' })],
      {},
      'list-1',
      { includeAllActiveTargetOrders: true }
    );
    const second = detectOrderTaskSyncChanges(
      {},
      [makeOrder({ id: 'ord-1', status: 'qadoqlash', qtyPackaging: 100 })],
      {},
      'list-1',
      { includeAllActiveTargetOrders: true }
    );
    const merged = mergePendingSyncQueue(first, second);
    expect(merged).toHaveLength(1);
    expect(merged[0].stage).toBe('qadoqlash');
  });
});
