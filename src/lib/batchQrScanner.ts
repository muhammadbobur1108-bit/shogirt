import jsQR from 'jsqr';
import { BrowserQRCodeReader } from '@zxing/browser';
import { PackingListRow, extractQrTokenFromScan } from './nakladnoyStore';

export interface BarcodeDetectorLike {
  detect(source: ImageBitmap | HTMLCanvasElement | HTMLVideoElement | HTMLImageElement): Promise<Array<{ rawValue?: string }>>;
}

interface BarcodeDetectorConstructorLike {
  new (options?: { formats?: string[] }): BarcodeDetectorLike;
  getSupportedFormats?: () => Promise<string[]>;
}

let cachedBarcodeDetectorPromise: Promise<BarcodeDetectorLike | null> | null = null;

export async function getNativeQrBarcodeDetector(): Promise<BarcodeDetectorLike | null> {
  if (typeof window === 'undefined') return null;
  if (cachedBarcodeDetectorPromise) return cachedBarcodeDetectorPromise;

  cachedBarcodeDetectorPromise = (async () => {
    try {
      const DetectorCtor = (window as unknown as { BarcodeDetector?: BarcodeDetectorConstructorLike }).BarcodeDetector;
      if (!DetectorCtor) return null;
      if (typeof DetectorCtor.getSupportedFormats === 'function') {
        const formats = await DetectorCtor.getSupportedFormats();
        if (!formats.includes('qr_code')) return null;
      }
      return new DetectorCtor({ formats: ['qr_code'] });
    } catch {
      return null;
    }
  })();

  return cachedBarcodeDetectorPromise;
}

function loadImageElementFromFile(file: File): Promise<{ width: number; height: number; drawTo: (ctx: CanvasRenderingContext2D, w: number, h: number) => void; close: () => void }> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      resolve({
        width: img.naturalWidth || img.width,
        height: img.naturalHeight || img.height,
        drawTo: (ctx, w, h) => ctx.drawImage(img, 0, 0, w, h),
        close: () => URL.revokeObjectURL(url)
      });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error(`Не удалось открыть изображение ${file.name}`));
    };
    img.src = url;
  });
}

async function decodeImageSource(file: File): Promise<{
  width: number;
  height: number;
  bitmap?: ImageBitmap;
  drawTo: (ctx: CanvasRenderingContext2D, w: number, h: number) => void;
  close: () => void;
}> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file);
      return {
        width: bitmap.width,
        height: bitmap.height,
        bitmap,
        drawTo: (ctx, w, h) => ctx.drawImage(bitmap, 0, 0, w, h),
        close: () => {
          try {
            bitmap.close();
          } catch {
            // ignore
          }
        }
      };
    } catch {
      // Fallback to HTMLImageElement if browser fails on specific format/orientation
    }
  }
  return loadImageElementFromFile(file);
}

function getScaledDimensions(srcW: number, srcH: number, maxDim: number): { width: number; height: number } {
  if (srcW <= 0 || srcH <= 0) return { width: 1, height: 1 };
  const largest = Math.max(srcW, srcH);
  if (largest <= maxDim) return { width: srcW, height: srcH };
  const scale = maxDim / largest;
  return {
    width: Math.max(1, Math.round(srcW * scale)),
    height: Math.max(1, Math.round(srcH * scale))
  };
}

function runJsQrOnCanvas(
  canvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D,
  drawSource: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
  srcW: number,
  srcH: number,
  maxDim: number
): string | null {
  const { width, height } = getScaledDimensions(srcW, srcH, maxDim);
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'medium';
  ctx.clearRect(0, 0, width, height);
  drawSource(ctx, width, height);

  const imageData = ctx.getImageData(0, 0, width, height);
  const code = jsQR(imageData.data, width, height, {
    inversionAttempts: 'attemptBoth'
  });
  return code?.data?.trim() || null;
}

export async function decodeQrPayloadsFromImageFile(
  file: File,
  canvas?: HTMLCanvasElement,
  zxingReader?: BrowserQRCodeReader
): Promise<string[]> {
  const workCanvas = canvas || document.createElement('canvas');
  const ctx = workCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return [];

  let source: Awaited<ReturnType<typeof decodeImageSource>> | null = null;
  try {
    source = await decodeImageSource(file);

    // 1. Hardware-accelerated native BarcodeDetector (Chromium/Android/macOS): supports multiple QR codes per photo
    const detector = await getNativeQrBarcodeDetector();
    if (detector) {
      try {
        let detectTarget: ImageBitmap | HTMLCanvasElement | undefined = source.bitmap;
        if (!detectTarget || Math.max(source.width, source.height) > 2200) {
          const { width, height } = getScaledDimensions(source.width, source.height, 1800);
          workCanvas.width = width;
          workCanvas.height = height;
          ctx.clearRect(0, 0, width, height);
          source.drawTo(ctx, width, height);
          detectTarget = workCanvas;
        }
        const detected = await detector.detect(detectTarget);
        const values = Array.from(
          new Set(detected.map(d => (d.rawValue || '').trim()).filter(Boolean))
        );
        if (values.length > 0) return values;
      } catch {
        // fallback to jsQR
      }
    }

    // 2. Fast jsQR pass at 960px (very fast for crisp/medium labels)
    const fastHit = runJsQrOnCanvas(workCanvas, ctx, source.drawTo, source.width, source.height, 960);
    if (fastHit) return [fastHit];

    // 3. Higher resolution jsQR pass at 1600px if original photo is larger (wide shots of bags)
    if (Math.max(source.width, source.height) > 960) {
      const hiResHit = runJsQrOnCanvas(workCanvas, ctx, source.drawTo, source.width, source.height, 1600);
      if (hiResHit) return [hiResHit];
    }

    // 4. Precision fallback via ZXing (handles perspective-skewed stickers)
    try {
      const reader = zxingReader || new BrowserQRCodeReader();
      const { width, height } = getScaledDimensions(source.width, source.height, 1280);
      if (workCanvas.width !== width) workCanvas.width = width;
      if (workCanvas.height !== height) workCanvas.height = height;
      ctx.clearRect(0, 0, width, height);
      source.drawTo(ctx, width, height);
      const zxingRes = reader.decodeFromCanvas(workCanvas);
      const zxingText = zxingRes?.getText()?.trim();
      if (zxingText) return [zxingText];
    } catch {
      // QR not found in image
    }

    return [];
  } finally {
    source?.close();
  }
}

export interface DecodedPhotoResult {
  fileName: string;
  payloads: string[];
  error?: boolean;
}

export async function runConcurrentBatchImageQrScan(
  files: File[],
  options: {
    concurrency?: number;
    signal?: AbortSignal;
    onProgress?: (item: DecodedPhotoResult, completed: number, total: number) => void;
  } = {}
): Promise<DecodedPhotoResult[]> {
  const total = files.length;
  if (total === 0) return [];

  const hw = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 4 : 4;
  const workerCount = Math.min(Math.max(options.concurrency || hw, 3), 6, total);

  const results: DecodedPhotoResult[] = new Array(total);
  let nextIndex = 0;
  let completed = 0;

  const workers = Array.from({ length: workerCount }, async () => {
    const canvas = document.createElement('canvas');
    const zxingReader = new BrowserQRCodeReader();

    while (true) {
      if (options.signal?.aborted) break;
      const idx = nextIndex++;
      if (idx >= total) break;

      const file = files[idx];
      let res: DecodedPhotoResult;
      try {
        const payloads = await decodeQrPayloadsFromImageFile(file, canvas, zxingReader);
        res = { fileName: file.name, payloads };
      } catch {
        res = { fileName: file.name, payloads: [], error: true };
      }

      results[idx] = res;
      completed += 1;
      options.onProgress?.(res, completed, total);

      // Yield to browser event loop periodically so UI stays smooth during 200+ photo bursts
      if (completed % 4 === 0) {
        await new Promise(resolve => setTimeout(resolve, 0));
      }
    }

    // Release temporary canvas memory
    canvas.width = 0;
    canvas.height = 0;
  });

  await Promise.all(workers);
  return results.filter(Boolean);
}

export interface BatchScanFeedEntry {
  id: string;
  bagUid: string;
  taraNo: string;
  orderNo: string;
  index: number;
  time: string;
  duplicate: boolean;
}

export interface BatchQrMatchResult {
  updatedRows: PackingListRow[];
  newlyMatchedBags: number;
  alreadyShippedBags: number;
  notFoundItems: Array<{ fileName: string; payload: string }>;
  unreadableFiles: string[];
  feedEntries: BatchScanFeedEntry[];
}

export function applyBatchQrMatches(
  currentRows: PackingListRow[],
  decodedItems: Array<{ fileName: string; payloads: string[] }>,
  options: {
    activeShipmentNo: string;
    defaultShipmentNo: string;
    syncIndexToShipmentNo: boolean;
    nowTime?: string;
  }
): BatchQrMatchResult {
  const byQrUpper = new Map<string, PackingListRow[]>();
  const byTaraOrder = new Map<string, PackingListRow[]>();
  const byTaraRows = new Map<string, PackingListRow[]>();
  const bagStatus = new Map<string, { alreadyShipped: boolean; existingIndex?: number }>();

  let maxIndex = 0;

  for (const row of currentRows) {
    const qrKey = row.qrCode.trim().toUpperCase();
    if (qrKey) {
      const list = byQrUpper.get(qrKey);
      if (list) list.push(row);
      else byQrUpper.set(qrKey, [row]);
    }

    const taraKey = row.taraNo.trim().toLowerCase();
    const orderKey = row.orderNo.trim().toUpperCase();
    if (taraKey && orderKey) {
      const composite = `${taraKey}||${orderKey}`;
      const list = byTaraOrder.get(composite);
      if (list) list.push(row);
      else byTaraOrder.set(composite, [row]);
    }

    if (taraKey) {
      const list = byTaraRows.get(taraKey);
      if (list) list.push(row);
      else byTaraRows.set(taraKey, [row]);
    }

    if (typeof row.shippedScanIndex === 'number' && row.shippedScanIndex > maxIndex) {
      maxIndex = row.shippedScanIndex;
    }

    const prevBag = bagStatus.get(row.bagUid);
    if (!prevBag) {
      bagStatus.set(row.bagUid, {
        alreadyShipped: Boolean(row.selectedForShipment),
        existingIndex:
          typeof row.shippedScanIndex === 'number' && row.shippedScanIndex > 0
            ? row.shippedScanIndex
            : undefined
      });
    } else {
      prevBag.alreadyShipped = prevBag.alreadyShipped && Boolean(row.selectedForShipment);
      if (!prevBag.existingIndex && typeof row.shippedScanIndex === 'number' && row.shippedScanIndex > 0) {
        prevBag.existingIndex = row.shippedScanIndex;
      }
    }
  }

  const byUniqueTara = new Map<string, PackingListRow[]>();
  byTaraRows.forEach((list, key) => {
    const uniqueBags = new Set(list.map(r => r.bagUid));
    if (uniqueBags.size === 1) {
      byUniqueTara.set(key, list);
    }
  });

  const nowTime =
    options.nowTime ||
    new Date().toLocaleTimeString('ru-RU', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    });
  const batchShipNo = options.activeShipmentNo.trim() || options.defaultShipmentNo || '1';

  const newlyAssignedBagIndex = new Map<string, number>();
  const duplicateBagsSeen = new Set<string>();
  const notFoundItems: Array<{ fileName: string; payload: string }> = [];
  const unreadableFiles: string[] = [];
  const feedEntries: BatchScanFeedEntry[] = [];

  for (const item of decodedItems) {
    if (!item.payloads || item.payloads.length === 0) {
      unreadableFiles.push(item.fileName);
      continue;
    }

    for (const rawScan of item.payloads) {
      const { qrToken, taraNo, orderNo } = extractQrTokenFromScan(rawScan);
      if (!qrToken && !taraNo) {
        unreadableFiles.push(item.fileName);
        continue;
      }

      let matchedRows = qrToken ? byQrUpper.get(qrToken.toUpperCase()) || [] : [];

      if (matchedRows.length === 0 && taraNo && orderNo) {
        matchedRows = byTaraOrder.get(`${taraNo.toLowerCase()}||${orderNo.toUpperCase()}`) || [];
      }

      if (matchedRows.length === 0 && qrToken && !qrToken.includes('|')) {
        matchedRows = byUniqueTara.get(qrToken.trim().toLowerCase()) || [];
      }

      if (matchedRows.length === 0) {
        notFoundItems.push({ fileName: item.fileName, payload: qrToken || rawScan });
        continue;
      }

      const firstRow = matchedRows[0];
      const bagUid = firstRow.bagUid;
      const status = bagStatus.get(bagUid);
      const wasAlreadyShipped = Boolean(status?.alreadyShipped) || newlyAssignedBagIndex.has(bagUid);

      if (wasAlreadyShipped) {
        const existingIdx = newlyAssignedBagIndex.get(bagUid) || status?.existingIndex || maxIndex;
        if (!duplicateBagsSeen.has(bagUid)) {
          duplicateBagsSeen.add(bagUid);
          feedEntries.push({
            id: `${bagUid}-dup-${feedEntries.length}`,
            bagUid,
            taraNo: firstRow.taraNo,
            orderNo: firstRow.orderNo,
            index: existingIdx,
            time: nowTime,
            duplicate: true
          });
        }
        continue;
      }

      const assignedIdx = status?.existingIndex || ++maxIndex;
      newlyAssignedBagIndex.set(bagUid, assignedIdx);
      feedEntries.push({
        id: `${bagUid}-${feedEntries.length}`,
        bagUid,
        taraNo: firstRow.taraNo,
        orderNo: firstRow.orderNo,
        index: assignedIdx,
        time: nowTime,
        duplicate: false
      });
    }
  }

  const updatedRows =
    newlyAssignedBagIndex.size === 0
      ? currentRows
      : currentRows.map(row => {
          const assignedIdx = newlyAssignedBagIndex.get(row.bagUid);
          if (assignedIdx === undefined) return row;
          return {
            ...row,
            selectedForShipment: true,
            shippedScanIndex: assignedIdx,
            scannedAt: row.scannedAt || nowTime,
            shipmentNo: options.syncIndexToShipmentNo
              ? String(assignedIdx)
              : row.shipmentNo?.trim() || batchShipNo
          };
        });

  return {
    updatedRows,
    newlyMatchedBags: newlyAssignedBagIndex.size,
    alreadyShippedBags: duplicateBagsSeen.size,
    notFoundItems,
    unreadableFiles,
    feedEntries
  };
}
