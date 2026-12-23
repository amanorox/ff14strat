import { EvaluatedFrame } from '../engine/interpolate';
import { StrategyPlan } from '../types/strategy';

export const VIDEO_WIDTH = 1080;
export const VIDEO_HEIGHT = 1080;
export const VIDEO_FPS = 30;
export const VIDEO_BITRATE = 4_000_000;

const FONT_FAMILY =
  "'Inter', 'Hiragino Kaku Gothic ProN', 'Yu Gothic UI', 'Meiryo', sans-serif";

export interface SelectedVideoMime {
  mimeType: string;
  extension: 'webm' | 'mp4';
}

/**
 * Pick a MediaRecorder MIME type with Firefox reliability prioritized.
 * VP8 in WebM is universally supported in Firefox across Windows/macOS/Linux.
 */
export function pickSupportedVideoMimeType(): SelectedVideoMime | null {
  if (typeof MediaRecorder === 'undefined') return null;

  const candidates: SelectedVideoMime[] = [
    { mimeType: 'video/webm;codecs=vp8', extension: 'webm' },
    { mimeType: 'video/webm;codecs=vp9', extension: 'webm' },
    { mimeType: 'video/webm', extension: 'webm' },
    { mimeType: 'video/mp4;codecs=avc1.42E01E', extension: 'mp4' },
    { mimeType: 'video/mp4', extension: 'mp4' },
  ];

  for (const c of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(c.mimeType)) {
        return c;
      }
    } catch {
      // ignore
    }
  }

  // Fallback: let browser choose its default container/codec
  return { mimeType: '', extension: 'webm' };
}

export function isVideoExportSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof MediaRecorder !== 'undefined' &&
    typeof HTMLCanvasElement !== 'undefined' &&
    typeof HTMLCanvasElement.prototype.captureStream === 'function'
  );
}

/**
 * Convert an external backgroundImage URL into a data URL so standalone SVG
 * rendering in Firefox (which blocks external subresources in SVG images)
 * succeeds without tainting the canvas.
 */
export async function preparePlanForVideoExport(plan: StrategyPlan): Promise<StrategyPlan> {
  const bg = plan.arena.backgroundImage;
  if (!bg || bg.startsWith('data:')) {
    return plan;
  }

  try {
    const res = await fetch(bg, { mode: 'cors' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const blob = await res.blob();
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () =>
        typeof reader.result === 'string'
          ? resolve(reader.result)
          : reject(new Error('Failed to read image'));
      reader.onerror = () => reject(reader.error ?? new Error('FileReader error'));
      reader.readAsDataURL(blob);
    });
    return {
      ...plan,
      arena: {
        ...plan.arena,
        backgroundImage: dataUrl,
      },
    };
  } catch {
    // Drop untrusted/CORS-blocked external background so canvas stays untainted
    return {
      ...plan,
      arena: {
        ...plan.arena,
        backgroundImage: undefined,
      },
    };
  }
}

/**
 * Rasterize an SVG element into an HTMLImageElement in a Firefox-safe way:
 * - Explicit xmlns, xmlns:xlink, numeric width & height (required by Firefox)
 * - Explicit font-family so Japanese labels render properly in standalone SVG
 */
export async function rasterizeSvgElement(
  svgEl: SVGSVGElement,
  pixelWidth: number,
  pixelHeight: number
): Promise<HTMLImageElement> {
  const clone = svgEl.cloneNode(true) as SVGSVGElement;
  clone.removeAttribute('class');
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  clone.setAttribute('xmlns:xlink', 'http://www.w3.org/1999/xlink');
  clone.setAttribute('width', String(pixelWidth));
  clone.setAttribute('height', String(pixelHeight));
  clone.setAttribute('style', `font-family: ${FONT_FAMILY};`);

  const serializer = new XMLSerializer();
  const svgMarkup = serializer.serializeToString(clone);
  const blob = new Blob([svgMarkup], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);

  try {
    const img = new Image();
    img.width = pixelWidth;
    img.height = pixelHeight;

    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('SVG画像の描画に失敗しました'));
      img.src = url;
    });

    if (typeof img.decode === 'function') {
      try {
        await img.decode();
      } catch {
        // Firefox may reject decode() on SVG images even when loaded; safe to proceed
      }
    }

    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number
): string[] {
  if (!text) return [];
  const lines: string[] = [];
  let current = '';

  for (const ch of text) {
    if (ch === '\n') {
      lines.push(current);
      current = '';
      if (lines.length >= maxLines) break;
      continue;
    }
    const next = current + ch;
    if (ctx.measureText(next).width > maxWidth && current.length > 0) {
      lines.push(current);
      current = ch;
      if (lines.length >= maxLines) break;
    } else {
      current = next;
    }
  }

  if (lines.length < maxLines && current) {
    lines.push(current);
  } else if (lines.length === maxLines && current) {
    // Truncate last line with ellipsis if overflowed
    let last = lines[maxLines - 1];
    while (last.length > 1 && ctx.measureText(`${last}…`).width > maxWidth) {
      last = last.slice(0, -1);
    }
    lines[maxLines - 1] = `${last}…`;
  }

  return lines;
}

export interface ComposeFrameOptions {
  plan: StrategyPlan;
  frame: EvaluatedFrame;
  svgImage: HTMLImageElement;
  currentTime: number;
  focusActorId: string | null;
  playbackRate: number;
}

/**
 * Compose a single 1080x1080 video frame onto the target canvas:
 * radial dark background + header bar + SVG arena + cast bars + step subtitle + progress bar.
 */
export function composeVideoFrame(
  ctx: CanvasRenderingContext2D,
  options: ComposeFrameOptions
) {
  const { plan, frame, svgImage, currentTime, focusActorId, playbackRate } = options;
  const W = VIDEO_WIDTH;
  const H = VIDEO_HEIGHT;

  // 1. Dark radial background matching the app
  const bgGrad = ctx.createRadialGradient(W / 2, H / 2, 40, W / 2, H / 2, W * 0.6);
  bgGrad.addColorStop(0, '#172033');
  bgGrad.addColorStop(1, '#020617');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, W, H);

  // 2. Arena SVG centered in main viewport area
  const headerH = 64;
  const footerH = 112;
  const arenaAreaH = H - headerH - footerH; // 904px
  const arenaSize = Math.min(W - 40, arenaAreaH - 12); // 892px
  const arenaX = Math.round((W - arenaSize) / 2);
  const arenaY = Math.round(headerH + (arenaAreaH - arenaSize) / 2);
  ctx.drawImage(svgImage, arenaX, arenaY, arenaSize, arenaSize);

  // 3. Top Header Bar
  ctx.fillStyle = 'rgba(2, 6, 23, 0.88)';
  ctx.fillRect(0, 0, W, headerH);
  ctx.fillStyle = '#1e293b';
  ctx.fillRect(0, headerH - 1, W, 1);

  // "14" badge
  const badgeGrad = ctx.createLinearGradient(20, 14, 56, 50);
  badgeGrad.addColorStop(0, '#fbbf24');
  badgeGrad.addColorStop(1, '#ea580c');
  drawRoundedRect(ctx, 20, 14, 36, 36, 9);
  ctx.fillStyle = badgeGrad;
  ctx.fill();

  ctx.fillStyle = '#020617';
  ctx.font = `900 18px ${FONT_FAMILY}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('14', 38, 33);

  // Right side timestamp & badges
  const timeText = `${currentTime.toFixed(1)}s / ${plan.duration.toFixed(1)}s`;
  ctx.font = `700 20px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#fbbf24';
  ctx.fillText(timeText, W - 24, 33);
  const timeWidth = ctx.measureText(timeText).width;

  let rightCursor = W - 24 - timeWidth - 16;

  if (Math.abs(playbackRate - 1) > 0.01) {
    const rateLabel = `${playbackRate}x`;
    ctx.font = `700 15px ${FONT_FAMILY}`;
    const rw = ctx.measureText(rateLabel).width + 18;
    drawRoundedRect(ctx, rightCursor - rw, 19, rw, 26, 6);
    ctx.fillStyle = 'rgba(51, 65, 85, 0.9)';
    ctx.fill();
    ctx.fillStyle = '#e2e8f0';
    ctx.textAlign = 'center';
    ctx.fillText(rateLabel, rightCursor - rw / 2, 33);
    rightCursor -= rw + 10;
  }

  if (focusActorId) {
    const focusLabel = `強調: ${focusActorId}`;
    ctx.font = `700 15px ${FONT_FAMILY}`;
    const fw = ctx.measureText(focusLabel).width + 20;
    drawRoundedRect(ctx, rightCursor - fw, 19, fw, 26, 13);
    ctx.fillStyle = 'rgba(245, 158, 11, 0.22)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(251, 191, 36, 0.65)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.fillStyle = '#fde68a';
    ctx.textAlign = 'center';
    ctx.fillText(focusLabel, rightCursor - fw / 2, 33);
    rightCursor -= fw + 12;
  }

  // Title on left
  const titleMaxWidth = Math.max(200, rightCursor - 76);
  ctx.font = `700 22px ${FONT_FAMILY}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#f8fafc';
  const titleLines = wrapTextLines(ctx, plan.title, titleMaxWidth, 1);
  ctx.fillText(titleLines[0] ?? '', 70, 33);

  // 4. Boss Cast Bar Overlay (matches CastBarOverlay.tsx)
  if (frame.activeCasts.length > 0) {
    const castW = 460;
    const castH = 54;
    const castX = Math.round((W - castW) / 2);
    let castY = headerH + 14;

    for (const cast of frame.activeCasts) {
      drawRoundedRect(ctx, castX, castY, castW, castH, 10);
      ctx.fillStyle = 'rgba(2, 6, 23, 0.92)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(245, 158, 11, 0.45)';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      // Actor tag + cast name
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      ctx.font = `600 13px ${FONT_FAMILY}`;
      ctx.fillStyle = '#d8b4fe';
      const actorTag = `[${cast.actorName}] `;
      ctx.fillText(actorTag, castX + 14, castY + 18);
      const tagW = ctx.measureText(actorTag).width;

      ctx.font = `700 16px ${FONT_FAMILY}`;
      ctx.fillStyle = '#fde68a';
      ctx.fillText(cast.castName, castX + 14 + tagW, castY + 18);

      // Remaining seconds
      ctx.textAlign = 'right';
      ctx.font = `700 15px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;
      ctx.fillStyle = '#fcd34d';
      ctx.fillText(`${cast.remainingSec.toFixed(1)}s`, castX + castW - 14, castY + 18);

      // Progress bar track
      const barX = castX + 14;
      const barY = castY + 34;
      const barW = castW - 28;
      const barH = 10;
      drawRoundedRect(ctx, barX, barY, barW, barH, 5);
      ctx.fillStyle = '#1e293b';
      ctx.fill();

      // Progress bar fill
      const fillW = Math.max(4, barW * Math.min(1, Math.max(0, cast.progress)));
      drawRoundedRect(ctx, barX, barY, fillW, barH, 5);
      if (cast.color) {
        ctx.fillStyle = cast.color;
      } else {
        const barGrad = ctx.createLinearGradient(barX, barY, barX + barW, barY);
        barGrad.addColorStop(0, '#f59e0b');
        barGrad.addColorStop(0.55, '#fb923c');
        barGrad.addColorStop(1, '#fef08a');
        ctx.fillStyle = barGrad;
      }
      ctx.fill();

      castY += castH + 8;
    }
  }

  // 5. Bottom Step Subtitle Box
  const subBoxX = 28;
  const subBoxY = H - footerH + 6;
  const subBoxW = W - 56;
  const subBoxH = footerH - 22;

  if (frame.currentStep) {
    drawRoundedRect(ctx, subBoxX, subBoxY, subBoxW, subBoxH, 12);
    ctx.fillStyle = 'rgba(2, 6, 23, 0.90)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(71, 85, 105, 0.75)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    const stepTitle = frame.currentStep.title;
    const roleNote =
      focusActorId && frame.currentStep.roleNotes?.[focusActorId]
        ? `[${focusActorId}] ${frame.currentStep.roleNotes[focusActorId]}`
        : null;
    const bodyText = roleNote ?? frame.currentStep.description ?? '';

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    if (bodyText) {
      ctx.font = `700 20px ${FONT_FAMILY}`;
      ctx.fillStyle = '#fcd34d';
      const titleLine = wrapTextLines(ctx, stepTitle, subBoxW - 36, 1)[0] ?? '';
      ctx.fillText(titleLine, W / 2, subBoxY + 24);

      ctx.font = `500 18px ${FONT_FAMILY}`;
      ctx.fillStyle = roleNote ? '#fef3c7' : '#cbd5e1';
      const bodyLines = wrapTextLines(ctx, bodyText, subBoxW - 36, 2);
      if (bodyLines.length === 1) {
        ctx.fillText(bodyLines[0], W / 2, subBoxY + 56);
      } else {
        ctx.fillText(bodyLines[0], W / 2, subBoxY + 50);
        ctx.fillText(bodyLines[1], W / 2, subBoxY + 72);
      }
    } else {
      ctx.font = `700 22px ${FONT_FAMILY}`;
      ctx.fillStyle = '#fcd34d';
      const titleLine = wrapTextLines(ctx, stepTitle, subBoxW - 36, 1)[0] ?? '';
      ctx.fillText(titleLine, W / 2, subBoxY + subBoxH / 2);
    }
  }

  // 6. Bottom Progress Bar
  const progH = 8;
  const progY = H - progH;
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, progY, W, progH);

  const ratio = plan.duration > 0 ? Math.min(1, Math.max(0, currentTime / plan.duration)) : 0;
  ctx.fillStyle = '#f59e0b';
  ctx.fillRect(0, progY, Math.round(W * ratio), progH);
}

/**
 * Trigger a browser download safely on Firefox (append to DOM + delayed revokeObjectURL).
 */
export function downloadBlobSafely(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  // Delay revoking URL so Firefox does not cancel the download
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 5000);
}
