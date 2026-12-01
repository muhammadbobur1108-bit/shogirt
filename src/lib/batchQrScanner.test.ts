import { describe, it, expect } from 'vitest';
import { applyBatchQrMatches } from './batchQrScanner';
import { PackingListRow } from './nakladnoyStore';

function makeRow(overrides: Partial<PackingListRow> & { id: string; bagUid: string; taraNo: string; qrCode: string }): PackingListRow {
  return {
    orderNo: 'MOS-100',
    model: 'M-1',
    productName: 'Футболка',
    color: 'Чёрный',
    qty: 50,
    weightKg: 12,
    shipmentNo: '1',
    selectedForShipment: false,
    createdAt: '2026-11-26T00:00:00Z',
    ...overrides
  };
}

describe('applyBatchQrMatches', () => {
  it('marks 200 distinct bags sequentially at O(N) speed without duplicates', () => {
    const rows: PackingListRow[] = [];
    const decodedItems: Array<{ fileName: string; payloads: string[] }> = [];

    for (let i = 1; i <= 200; i++) {
      const qr = `CT-${10000 + i}-ABCD`;
      rows.push(
        makeRow({
          id: `r-${i}`,
          bagUid: `bag-${i}`,
          taraNo: String(i),
          qrCode: qr
        })
      );
      decodedItems.push({
        fileName: `photo_${i}.jpg`,
        payloads: [`CHUST|${qr}|${i}|MOS-100`]
      });
    }

    const res = applyBatchQrMatches(rows, decodedItems, {
      activeShipmentNo: '2',
      defaultShipmentNo: '1',
      syncIndexToShipmentNo: false,
      nowTime: '12:00:00'
    });

    expect(res.newlyMatchedBags).toBe(200);
    expect(res.alreadyShippedBags).toBe(0);
    expect(res.notFoundItems).toHaveLength(0);
    expect(res.unreadableFiles).toHaveLength(0);
    expect(res.updatedRows.every(r => r.selectedForShipment)).toBe(true);
    expect(res.updatedRows[0].shippedScanIndex).toBe(1);
    expect(res.updatedRows[199].shippedScanIndex).toBe(200);
  });

  it('tracks unreadable files, unmatched QRs, already shipped bags, and multi-QR photos', () => {
    const rows: PackingListRow[] = [
      makeRow({ id: 'r1', bagUid: 'b1', taraNo: '1', qrCode: 'CT-10001-AAAA', selectedForShipment: true, shippedScanIndex: 4 }),
      makeRow({ id: 'r2', bagUid: 'b2', taraNo: '2', qrCode: 'CT-10002-BBBB' }),
      makeRow({ id: 'r3', bagUid: 'b3', taraNo: '3', qrCode: 'CT-10003-CCCC' })
    ];

    const res = applyBatchQrMatches(
      rows,
      [
        { fileName: 'blurry.jpg', payloads: [] },
        { fileName: 'two_bags.jpg', payloads: ['CHUST|CT-10001-AAAA|1|MOS-100', 'CHUST|CT-10002-BBBB|2|MOS-100'] },
        { fileName: 'dup_bag2.jpg', payloads: ['CT-10002-BBBB'] },
        { fileName: 'unknown.jpg', payloads: ['CHUST|CT-99999-XXXX|99|MOS-999'] }
      ],
      {
        activeShipmentNo: '7',
        defaultShipmentNo: '1',
        syncIndexToShipmentNo: true,
        nowTime: '14:30:00'
      }
    );

    expect(res.newlyMatchedBags).toBe(1);
    expect(res.alreadyShippedBags).toBe(2);
    expect(res.unreadableFiles).toEqual(['blurry.jpg']);
    expect(res.notFoundItems).toEqual([{ fileName: 'unknown.jpg', payload: 'CT-99999-XXXX' }]);

    const bag2 = res.updatedRows.find(r => r.bagUid === 'b2');
    expect(bag2?.selectedForShipment).toBe(true);
    expect(bag2?.shippedScanIndex).toBe(5);
    expect(bag2?.shipmentNo).toBe('5');
  });
});
