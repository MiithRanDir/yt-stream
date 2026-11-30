// Server-side gate for the cover payload. Runs before any YouTube call so a
// malformed image can never create an orphan broadcast.

import { COVER_H, COVER_W, MAX_COVER_BYTES } from './cover';

/** base64 of MAX_COVER_BYTES — the ceiling we accept in the JSON body. */
export const MAX_COVER_BASE64_CHARS = Math.ceil(MAX_COVER_BYTES / 3) * 4;

export type CoverImage = {
  /**
   * Backed by its own exact-size ArrayBuffer: `Buffer.from(base64)` may view a
   * shared pooled slab, and only a `Uint8Array<ArrayBuffer>` satisfies fetch's
   * BodyInit in this TypeScript lib.
   */
  bytes: Uint8Array<ArrayBuffer>;
  mime: 'image/jpeg' | 'image/png';
};

export type DecodedCover = { ok: true; image: CoverImage } | { ok: false; error: string };

/** Never throws — every malformed input comes back as { ok: false, error: <Thai> }. */
export function decodeCoverPayload(raw: unknown): DecodedCover {
  if (typeof raw !== 'object' || raw === null) {
    return { ok: false, error: 'ข้อมูลหน้าปกไม่ถูกต้อง' };
  }
  const payload = raw as { imageBase64?: unknown; width?: unknown; height?: unknown };
  if (typeof payload.imageBase64 !== 'string' || payload.imageBase64.length === 0) {
    return { ok: false, error: 'ข้อมูลหน้าปกไม่ถูกต้อง' };
  }
  if (payload.imageBase64.length > MAX_COVER_BASE64_CHARS) {
    return { ok: false, error: 'ภาพหน้าปกใหญ่เกินไป — ลองใช้โลโก้ที่เล็กลง' };
  }
  if (payload.width !== COVER_W || payload.height !== COVER_H) {
    return { ok: false, error: 'ภาพหน้าปกต้องเป็น 1280×720' };
  }

  const decoded = Buffer.from(payload.imageBase64, 'base64');
  const bytes = new Uint8Array(decoded.byteLength);
  bytes.set(decoded);
  if (bytes.length === 0 || bytes.length > MAX_COVER_BYTES) {
    return { ok: false, error: 'ภาพหน้าปกใหญ่เกินไป — ลองใช้โลโก้ที่เล็กลง' };
  }

  const mime = sniffImageMime(bytes);
  if (!mime) {
    return { ok: false, error: 'ไฟล์ภาพหน้าปกไม่ใช่ JPEG หรือ PNG ที่อ่านได้' };
  }
  return { ok: true, image: { bytes, mime } };
}

/** YouTube's thumbnails.set accepts image/jpeg and image/png only. */
function sniffImageMime(bytes: Uint8Array): CoverImage['mime'] | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return 'image/png';
  }
  return null;
}
