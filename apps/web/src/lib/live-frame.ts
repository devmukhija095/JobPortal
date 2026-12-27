/** One picture of the live browser, as it arrives over the socket. */
export interface LiveFrame {
  jpeg: Uint8Array<ArrayBuffer>;
  url: string;
}

/** Reads a picture message: a 4-byte length, that many bytes of JSON, then the JPEG. */
export function decodeLiveFrame(buffer: ArrayBuffer): LiveFrame | null {
  if (buffer.byteLength < 5) return null;
  const metaLength = new DataView(buffer).getUint32(0);
  const start = 4 + metaLength;
  if (start >= buffer.byteLength) return null;
  try {
    const meta = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, metaLength))) as { url?: string };
    return { jpeg: new Uint8Array(buffer, start), url: meta.url ?? '' };
  } catch {
    return null;
  }
}

/** The first picture of a session comes as base64 inside the session details. */
export function jpegFromBase64(b64: string): Uint8Array<ArrayBuffer> {
  const raw = window.atob(b64);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

/**
 * Draws pictures on a canvas one at a time. While one is being decoded only the newest waits,
 * so a slow computer skips pictures instead of falling behind.
 */
export function createFramePainter(getCanvas: () => HTMLCanvasElement | null, onPainted: () => void) {
  let waiting: Uint8Array<ArrayBuffer> | null = null;
  let busy = false;

  const run = async () => {
    busy = true;
    while (waiting) {
      const jpeg = waiting;
      waiting = null;
      try {
        const bitmap = await createImageBitmap(new Blob([jpeg], { type: 'image/jpeg' }));
        const canvas = getCanvas();
        const ctx = canvas?.getContext('2d', { alpha: false });
        if (canvas && ctx) {
          ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
          onPainted();
        }
        bitmap.close();
      } catch {
        // A damaged picture is skipped; the next one replaces it.
      }
    }
    busy = false;
  };

  return {
    paint(jpeg: Uint8Array<ArrayBuffer>) {
      waiting = jpeg;
      if (!busy) void run();
    },
    clear() {
      waiting = null;
    },
  };
}
