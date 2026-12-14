/// <reference lib="webworker" />

interface DecodeRequest {
  id: number;
  buffer: ArrayBuffer;
  mimeType: string;
  bandThresholdWidth: number;
  bandCount: number;
}

interface DecodedStripMsg {
  bitmap: ImageBitmap;
  dstY: number;
}

type DecodeResponse =
  | {
      id: number;
      ok: true;
      kind: 'single';
      bitmap: ImageBitmap;
    }
  | {
      id: number;
      ok: true;
      kind: 'banded';
      width: number;
      height: number;
      strips: DecodedStripMsg[];
    }
  | {
      id: number;
      ok: false;
      error: string;
    };

self.onmessage = async (event: MessageEvent<DecodeRequest>) => {
  const { id, buffer, mimeType, bandThresholdWidth, bandCount } = event.data;
  try {
    const blob = new Blob([buffer], { type: mimeType || 'image/webp' });
    const rawBitmap = await createImageBitmap(blob, {
      imageOrientation: 'none',
      premultiplyAlpha: 'none',
      colorSpaceConversion: 'default',
    });

    if (rawBitmap.width > bandThresholdWidth && rawBitmap.height >= 2048) {
      const width = rawBitmap.width;
      const height = rawBitmap.height;
      const bands = Math.max(2, bandCount);
      const bandH = Math.floor(height / bands);
      const strips: DecodedStripMsg[] = [];
      const transfer: Transferable[] = [];
      try {
        for (let i = 0; i < bands; i++) {
          const sy = i * bandH;
          const sh = i === bands - 1 ? height - sy : bandH;
          const stripBmp = await createImageBitmap(rawBitmap, 0, sy, width, sh, {
            imageOrientation: 'flipY',
            premultiplyAlpha: 'none',
            colorSpaceConversion: 'default',
          });
          // Top strip (North Pole, sy=0) maps to highest WebGL Y (v -> 1.0)
          const dstY = height - (sy + sh);
          strips.push({ bitmap: stripBmp, dstY });
          transfer.push(stripBmp);
        }
      } catch (err) {
        for (const s of strips) s.bitmap.close();
        rawBitmap.close();
        throw err;
      }
      rawBitmap.close();
      const msg: DecodeResponse = { id, ok: true, kind: 'banded', width, height, strips };
      self.postMessage(msg, transfer);
      return;
    }

    const flipped = await createImageBitmap(rawBitmap, {
      imageOrientation: 'flipY',
      premultiplyAlpha: 'none',
      colorSpaceConversion: 'default',
    });
    rawBitmap.close();
    const msg: DecodeResponse = { id, ok: true, kind: 'single', bitmap: flipped };
    self.postMessage(msg, [flipped]);
  } catch (err) {
    const msg: DecodeResponse = {
      id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
    self.postMessage(msg);
  }
};
