// Pure 1280x720 "football cover" layout. No DOM globals are touched at import
// time, so the drawing code can be exercised in a real browser (or a plain
// canvas) without React. Only the context type is referenced.

export const COVER_W = 1280;
export const COVER_H = 720;

/**
 * Hard cap on the encoded cover. base64 inflates it by 4/3 (≈2.67 MB), which
 * still leaves ~1.8 MB of headroom under Vercel Hobby's 4.5 MB body limit.
 */
export const MAX_COVER_BYTES = 2_000_000;

/** Tried in order until the encoded image fits MAX_COVER_BYTES. */
export const JPEG_QUALITY_LADDER = [0.9, 0.82, 0.72] as const;

/** Logos are downscaled to this box before compositing (keeps state small). */
export const LOGO_MAX_SIDE = 512;

/** Keep in sync with the body font-family in src/app/globals.css. */
export const FONT_STACK =
  'ui-sans-serif, system-ui, "Segoe UI", Roboto, "Noto Sans Thai", "Leelawadee UI", sans-serif';

export function coverFont(size: number, weight = 700): string {
  return `${weight} ${size}px ${FONT_STACK}`;
}

export type PlateTone = 'light' | 'dark';

export type CoverLogo = {
  /** Decoded image already drawn nowhere yet — intrinsic size comes from width/height. */
  image: CanvasImageSource;
  width: number;
  height: number;
  plate: PlateTone;
};

export type CoverTeam = { name: string; logo: CoverLogo | null };

export type CoverInput = { title: string; teamA: CoverTeam; teamB: CoverTeam };

export type Box = { x: number; y: number; w: number; h: number };

/** White logo on a dark plate, dark logo on a light plate. Negative luma = unknown. */
export const PLATE_LUMA_THRESHOLD = 0.62;

export function pickPlateColor(luma: number): PlateTone {
  if (!Number.isFinite(luma) || luma < 0) return 'dark';
  return luma > PLATE_LUMA_THRESHOLD ? 'dark' : 'light';
}

export function plateFill(tone: PlateTone): string {
  return tone === 'light' ? COVER_LAYOUT.plateLight : COVER_LAYOUT.plateDark;
}

/**
 * Contain-fit inside `box` — aspect ratio is never broken. Returns null for
 * degenerate sources so the caller can fall back to a placeholder glyph.
 */
export function fitContain(box: Box, iw: number, ih: number): Box | null {
  if (iw <= 0 || ih <= 0) return null;
  const scale = Math.min(box.w / iw, box.h / ih);
  const w = iw * scale;
  const h = ih * scale;
  return { x: box.x + (box.w - w) / 2, y: box.y + (box.h - h) / 2, w, h };
}

/** First grapheme cluster, so Thai combining marks stay attached. */
export function firstGrapheme(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return '';
  try {
    const segmenter = new Intl.Segmenter('th', { granularity: 'grapheme' });
    const first = segmenter.segment(trimmed)[Symbol.iterator]().next().value;
    if (first) return first.segment;
  } catch {
    // Engine without Intl.Segmenter: a code point is good enough for one glyph.
  }
  return Array.from(trimmed)[0] ?? '';
}

export type TextFit = { text: string; font: string; size: number };

/**
 * Shrinks the font until the text fits `maxWidth`; if even `minSize` overflows
 * it truncates with an ellipsis. Leaves `s.font` set to the winning size.
 */
export function fitText(
  s: Pick<CanvasRenderingContext2D, 'font' | 'measureText'>,
  rawText: string,
  maxWidth: number,
  startSize: number,
  minSize: number,
  weight = 700,
): TextFit {
  const text = rawText.trim();
  for (let size = startSize; size >= minSize; size -= 2) {
    const font = coverFont(size, weight);
    s.font = font;
    if (s.measureText(text).width <= maxWidth) return { text, font, size };
  }
  const font = coverFont(minSize, weight);
  s.font = font;
  const chars = Array.from(text);
  while (chars.length > 1) {
    const candidate = `${chars.join('')}…`;
    if (s.measureText(candidate).width <= maxWidth) {
      return { text: candidate, font, size: minSize };
    }
    chars.pop();
  }
  return { text: '…', font, size: minSize };
}

/** Path only — the caller decides whether to fill(), stroke() or clip(). */
export function roundedRectPath(
  s: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  s.beginPath();
  s.moveTo(x + radius, y);
  s.arcTo(x + w, y, x + w, y + radius, radius);
  s.arcTo(x + w, y + h, x + w - radius, y + h, radius);
  s.arcTo(x, y + h, x, y + h - radius, radius);
  s.arcTo(x, y, x + radius, y, radius);
  s.closePath();
}

type PlateSpec = { x: number; y: number; w: number; h: number; radius: number };
type NameSpec = {
  centerX: number;
  centerY: number;
  fontSize: number;
  minFontSize: number;
  maxWidth: number;
  color: string;
};

export const COVER_LAYOUT = {
  bg: { base: '#0b0d12', gradTop: '#151824', gradBottom: '#0b0d12' },
  pitch: {
    color: 'rgba(238,240,246,0.07)',
    lineWidth: 3,
    circleX: 640,
    circleY: 350,
    circleR: 150,
    boxY: 140,
    boxW: 150,
    boxH: 440,
  },
  badge: {
    x: 48, y: 40, w: 132, h: 48, radius: 12, fill: '#ff0033',
    dotX: 76, dotY: 64, dotR: 8, text: 'LIVE', textX: 96, fontSize: 26,
  },
  title: { x: 204, centerY: 64, fontSize: 40, minFontSize: 26, maxWidth: 1028, color: '#eef0f6' },
  divider: { x: 48, y: 112, w: 1184, h: 2, color: 'rgba(42,48,66,0.9)' },
  plateA: { x: 80, y: 150, w: 400, h: 400, radius: 48 },
  plateB: { x: 800, y: 150, w: 400, h: 400, radius: 48 },
  logoA: { x: 120, y: 190, w: 320, h: 320 },
  logoB: { x: 840, y: 190, w: 320, h: 320 },
  vs: {
    pillX: 560, pillY: 290, pillW: 160, pillH: 120, radius: 28,
    fill: 'rgba(11,13,18,0.85)', text: 'VS', centerX: 640, centerY: 350,
    fontSize: 96, color: '#ff2b45',
  },
  nameA: { centerX: 280, centerY: 600, fontSize: 44, minFontSize: 30, maxWidth: 380, color: '#eef0f6' },
  nameB: { centerX: 1000, centerY: 600, fontSize: 44, minFontSize: 30, maxWidth: 380, color: '#eef0f6' },
  plateLight: '#eef0f6',
  plateDark: '#1c2131',
  plateStroke: '#2a3042',
  plateStrokeWidth: 4,
  placeholder: { color: '#98a0b6', fontSize: 120, weight: 800 },
  bottomBar: { y: 700, h: 20, fill: '#ff2b45' },
} as const;

export function drawCover(s: CanvasRenderingContext2D, input: CoverInput): void {
  drawBackground(s);
  drawHeader(s, input.title);
  drawTeam(s, COVER_LAYOUT.plateA, COVER_LAYOUT.logoA, COVER_LAYOUT.nameA, input.teamA, 'A');
  drawTeam(s, COVER_LAYOUT.plateB, COVER_LAYOUT.logoB, COVER_LAYOUT.nameB, input.teamB, 'B');
  drawVersus(s);
  s.fillStyle = COVER_LAYOUT.bottomBar.fill;
  s.fillRect(0, COVER_LAYOUT.bottomBar.y, COVER_W, COVER_LAYOUT.bottomBar.h);
}

function drawBackground(s: CanvasRenderingContext2D): void {
  const g = COVER_LAYOUT;
  s.fillStyle = g.bg.base;
  s.fillRect(0, 0, COVER_W, COVER_H);

  const grad = s.createLinearGradient(0, 0, 0, COVER_H);
  grad.addColorStop(0, g.bg.gradTop);
  grad.addColorStop(1, g.bg.gradBottom);
  s.fillStyle = grad;
  s.fillRect(0, 0, COVER_W, COVER_H);

  s.strokeStyle = g.pitch.color;
  s.lineWidth = g.pitch.lineWidth;
  s.beginPath();
  s.moveTo(COVER_W / 2, 0);
  s.lineTo(COVER_W / 2, COVER_H);
  // moveTo onto the arc's angle-0 point avoids a stray connector line.
  s.moveTo(g.pitch.circleX + g.pitch.circleR, g.pitch.circleY);
  s.arc(g.pitch.circleX, g.pitch.circleY, g.pitch.circleR, 0, Math.PI * 2);
  s.stroke();

  s.beginPath();
  s.rect(0, g.pitch.boxY, g.pitch.boxW, g.pitch.boxH);
  s.stroke();
  s.beginPath();
  s.rect(COVER_W - g.pitch.boxW, g.pitch.boxY, g.pitch.boxW, g.pitch.boxH);
  s.stroke();
}

function drawHeader(s: CanvasRenderingContext2D, title: string): void {
  const g = COVER_LAYOUT;

  s.fillStyle = g.badge.fill;
  roundedRectPath(s, g.badge.x, g.badge.y, g.badge.w, g.badge.h, g.badge.radius);
  s.fill();
  s.fillStyle = '#eef0f6';
  s.beginPath();
  s.arc(g.badge.dotX, g.badge.dotY, g.badge.dotR, 0, Math.PI * 2);
  s.fill();
  s.font = coverFont(g.badge.fontSize);
  s.textAlign = 'left';
  s.textBaseline = 'middle';
  s.fillText(g.badge.text, g.badge.textX, g.badge.dotY);

  const fit = fitText(s, title, g.title.maxWidth, g.title.fontSize, g.title.minFontSize);
  s.fillStyle = g.title.color;
  s.textAlign = 'left';
  s.textBaseline = 'middle';
  s.font = fit.font;
  if (fit.text) s.fillText(fit.text, g.title.x, g.title.centerY);

  s.fillStyle = g.divider.color;
  s.fillRect(g.divider.x, g.divider.y, g.divider.w, g.divider.h);
}

function drawTeam(
  s: CanvasRenderingContext2D,
  plate: PlateSpec,
  box: Box,
  nameSpec: NameSpec,
  team: CoverTeam,
  fallbackLetter: string,
): void {
  const label = team.name.trim();

  s.fillStyle = team.logo ? plateFill(team.logo.plate) : COVER_LAYOUT.plateDark;
  roundedRectPath(s, plate.x, plate.y, plate.w, plate.h, plate.radius);
  s.fill();
  s.strokeStyle = COVER_LAYOUT.plateStroke;
  s.lineWidth = COVER_LAYOUT.plateStrokeWidth;
  s.stroke();

  s.save();
  roundedRectPath(s, plate.x, plate.y, plate.w, plate.h, plate.radius);
  s.clip();
  if (team.logo) {
    const fit = fitContain(box, team.logo.width, team.logo.height);
    if (fit) s.drawImage(team.logo.image, fit.x, fit.y, fit.w, fit.h);
  } else {
    // No logo (or an undecodable one): keep the layout symmetric with a glyph.
    s.fillStyle = COVER_LAYOUT.placeholder.color;
    s.textAlign = 'center';
    s.textBaseline = 'middle';
    s.font = coverFont(COVER_LAYOUT.placeholder.fontSize, COVER_LAYOUT.placeholder.weight);
    s.fillText(firstGrapheme(label) || fallbackLetter, box.x + box.w / 2, box.y + box.h / 2);
  }
  s.restore();

  if (label) {
    const fit = fitText(s, label, nameSpec.maxWidth, nameSpec.fontSize, nameSpec.minFontSize);
    s.fillStyle = nameSpec.color;
    s.textAlign = 'center';
    s.textBaseline = 'middle';
    s.font = fit.font;
    s.fillText(fit.text, nameSpec.centerX, nameSpec.centerY);
  }
}

function drawVersus(s: CanvasRenderingContext2D): void {
  const g = COVER_LAYOUT.vs;
  s.fillStyle = g.fill;
  roundedRectPath(s, g.pillX, g.pillY, g.pillW, g.pillH, g.radius);
  s.fill();
  s.fillStyle = g.color;
  s.textAlign = 'center';
  s.textBaseline = 'middle';
  s.font = coverFont(g.fontSize, 800);
  s.fillText(g.text, g.centerX, g.centerY);
}
