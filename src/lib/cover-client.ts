// Browser-side half of the cover feature: turn two uploaded logos into a
// downscaled, alpha-preserving data URL, then composite + encode the 1280x720
// cover. Everything stays a string in React state on purpose — object URLs get
// revoked when Next 16 Activity hides a route, which would blank the preview.

import {
  COVER_H,
  COVER_W,
  JPEG_QUALITY_LADDER,
  LOGO_MAX_SIDE,
  MAX_COVER_BYTES,
  drawCover,
  pickPlateColor,
  type CoverInput,
  type CoverLogo,
  type PlateTone,
} from './cover';

export const ACCEPTED_LOGO_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
export const MAX_LOGO_BYTES = 8 * 1024 * 1024;

export type LoadedLogo = {
  /** PNG data URL — keeps transparency so the logo never lands on a black box. */
  src: string;
  width: number;
  height: number;
  plate: PlateTone;
};

export type LogoSlot = { name: string; logo: LoadedLogo | null };
export type CoverDraft = { teamA: LogoSlot; teamB: LogoSlot };
export type CoverSlotKey = keyof CoverDraft;

export const EMPTY_COVER_DRAFT: CoverDraft = {
  teamA: { name: '', logo: null },
  teamB: { name: '', logo: null },
};

export function withSlot(draft: CoverDraft, key: CoverSlotKey, slot: LogoSlot): CoverDraft {
  return key === 'teamA' ? { ...draft, teamA: slot } : { ...draft, teamB: slot };
}

export function hasAnyLogo(draft: CoverDraft): boolean {
  return Boolean(draft.teamA.logo || draft.teamB.logo);
}

export type ComposedCover = {
  /** JPEG bytes as base64 (no data-URL prefix) — this is what the API accepts. */
  base64: string;
  mime: string;
  bytes: number;
  width: number;
  height: number;
};

/**
 * Decodes a picked file and resizes it into LOGO_MAX_SIDE. Throws Error with a
 * Thai message the UI can show verbatim.
 */
export async function readLogoFile(file: File): Promise<LoadedLogo> {
  if (!ACCEPTED_LOGO_TYPES.includes(file.type)) {
    throw new Error('รองรับเฉพาะไฟล์ PNG, JPG หรือ WebP');
  }
  if (file.size > MAX_LOGO_BYTES) {
    throw new Error('โลโก้ใหญ่เกิน 8 MB — ใช้ไฟล์ที่เล็กลง');
  }

  const url = URL.createObjectURL(file);
  try {
    const image = await loadImage(url);
    const naturalW = image.naturalWidth;
    const naturalH = image.naturalHeight;
    if (naturalW === 0 || naturalH === 0) {
      throw new Error('เบราว์เซอร์อ่านไฟล์ภาพนี้ไม่ได้ — ลองใช้เป็น PNG หรือ JPG');
    }

    const scale = Math.min(1, LOGO_MAX_SIDE / Math.max(naturalW, naturalH));
    const width = Math.max(1, Math.round(naturalW * scale));
    const height = Math.max(1, Math.round(naturalH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('เบราว์เซอร์นี้ไม่รองรับการสร้างภาพหน้าปก');
    ctx.drawImage(image, 0, 0, width, height);

    return {
      src: canvas.toDataURL('image/png'),
      width,
      height,
      plate: pickPlateColor(averageLuma(ctx, width, height)),
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Average brightness of non-transparent pixels, or -1 when it cannot be read. */
function averageLuma(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
): number {
  let data: Uint8ClampedArray;
  try {
    data = ctx.getImageData(0, 0, width, height).data;
  } catch {
    return -1;
  }
  let sum = 0;
  let weight = 0;
  for (let i = 0; i < data.length; i += 4) {
    const alpha = data[i + 3] / 255;
    if (alpha <= 0.05) continue;
    sum +=
      alpha *
      (0.2126 * (data[i] / 255) + 0.7152 * (data[i + 1] / 255) + 0.0722 * (data[i + 2] / 255));
    weight += alpha;
  }
  return weight === 0 ? -1 : sum / weight;
}

const IMAGE_CACHE_LIMIT = 6;
const imageCache = new Map<string, Promise<HTMLImageElement>>();

/** Cached because the picker re-composites on every keystroke of the team name. */
function loadImage(src: string): Promise<HTMLImageElement> {
  const cached = imageCache.get(src);
  if (cached) return cached;
  const pending = new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => {
      imageCache.delete(src);
      reject(new Error('โหลดโลโก้ไม่สำเร็จ'));
    };
    image.src = src;
  });
  // Decoded bitmaps are what hurts on a phone, so keep the map bounded.
  if (imageCache.size >= IMAGE_CACHE_LIMIT) {
    const oldest = imageCache.keys().next().value;
    if (oldest !== undefined) imageCache.delete(oldest);
  }
  imageCache.set(src, pending);
  return pending;
}

/** Only the newest render is allowed to paint the shared preview canvas. */
let latestRender = 0;

async function renderCover(
  title: string,
  draft: CoverDraft,
  display?: HTMLCanvasElement | null,
): Promise<HTMLCanvasElement> {
  const ticket = ++latestRender;
  const [logoA, logoB] = await Promise.all([toCoverLogo(draft.teamA), toCoverLogo(draft.teamB)]);

  const canvas = document.createElement('canvas');
  canvas.width = COVER_W;
  canvas.height = COVER_H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('เบราว์เซอร์นี้ไม่รองรับการสร้างภาพหน้าปก');

  const input: CoverInput = {
    title: title.trim(),
    teamA: { name: draft.teamA.name, logo: logoA },
    teamB: { name: draft.teamB.name, logo: logoB },
  };
  drawCover(ctx, input);

  // A superseded render must not paint over the one the user is looking at.
  if (display && ticket === latestRender) blit(canvas, display);
  return canvas;
}

function blit(source: HTMLCanvasElement, target: HTMLCanvasElement): void {
  target.width = COVER_W;
  target.height = COVER_H;
  target.getContext('2d')?.drawImage(source, 0, 0);
}

/** Draws the preview only. Used when no logo was picked — that cover is never sent. */
export async function paintCoverPreview(
  title: string,
  draft: CoverDraft,
  display?: HTMLCanvasElement | null,
): Promise<void> {
  await renderCover(title, draft, display);
}

/**
 * Composites the cover and returns the JPEG to upload. `display` (the on-screen
 * preview) receives the same pixels.
 */
export async function composeCover(
  title: string,
  draft: CoverDraft,
  display?: HTMLCanvasElement | null,
): Promise<ComposedCover> {
  const canvas = await renderCover(title, draft, display);

  for (const quality of JPEG_QUALITY_LADDER) {
    const dataUrl = canvas.toDataURL('image/jpeg', quality);
    const comma = dataUrl.indexOf(',');
    if (comma < 0) continue;
    const base64 = dataUrl.slice(comma + 1);
    const bytes = Math.floor((base64.length * 3) / 4);
    if (base64 && bytes <= MAX_COVER_BYTES) {
      return {
        base64,
        // "data:image/jpeg;base64,…" → "image/jpeg" (the server sniffs it again).
        mime: dataUrl.slice(5, comma).replace(/;base64$/i, '') || 'image/jpeg',
        bytes,
        width: COVER_W,
        height: COVER_H,
      };
    }
  }
  throw new Error('สร้างภาพหน้าปกไม่สำเร็จ — ลองใหม่อีกครั้ง');
}

async function toCoverLogo(slot: LogoSlot): Promise<CoverLogo | null> {
  if (!slot.logo) return null;
  try {
    const image = await loadImage(slot.logo.src);
    return {
      image,
      width: slot.logo.width,
      height: slot.logo.height,
      plate: slot.logo.plate,
    };
  } catch {
    // A logo that will not decode must not block the cover — the plate falls
    // back to its initial letter.
    return null;
  }
}

// ── Pending cover store ──────────────────────────────────────────────────────
// YouTube usually refuses a cover until the stream has actually started, so the
// composed image is kept for the retry from the manage screen. In-memory only:
// a stream key must never be written to storage, and neither should the art.

const COVER_STORE_LIMIT = 8;
const coverStore = new Map<string, { draft: CoverDraft; cover: ComposedCover }>();

export function rememberCover(
  broadcastId: string,
  draft: CoverDraft,
  cover: ComposedCover,
): void {
  if (coverStore.size >= COVER_STORE_LIMIT) {
    const oldest = coverStore.keys().next().value;
    if (oldest !== undefined) coverStore.delete(oldest);
  }
  coverStore.set(broadcastId, { draft, cover });
}

export function recallCover(broadcastId: string): { draft: CoverDraft; cover: ComposedCover } | null {
  return coverStore.get(broadcastId) ?? null;
}

export function forgetCover(broadcastId: string): void {
  coverStore.delete(broadcastId);
}
