import { ASPECT_RATIO_VALUES } from '../lib/timeline';
import type { RenderJob, RenderSubtitle, SubtitleImageFile } from './types';

const FONT_FAMILY =
  '"Noto Sans SC", "Noto Sans CJK SC", "Source Han Sans SC", "PingFang SC", "Microsoft YaHei", sans-serif';

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  const r = Math.max(0, Math.min(radius, width / 2, height / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + r);
  ctx.lineTo(x + width, y + height - r);
  ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  ctx.lineTo(x + r, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const lines: string[] = [];
  const paragraphs = text.replace(/\r/g, '').split('\n');
  for (const paragraph of paragraphs) {
    if (paragraph === '') {
      lines.push('');
      continue;
    }
    let current = '';
    for (const char of Array.from(paragraph)) {
      const candidate = current + char;
      if (current && ctx.measureText(candidate).width > maxWidth) {
        lines.push(current.replace(/\s+$/, ''));
        current = char === ' ' ? '' : char;
      } else {
        current = candidate;
      }
    }
    if (current || paragraph === '') lines.push(current.replace(/\s+$/, ''));
  }
  while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  while (lines.length > 0 && lines[0] === '') lines.shift();
  return lines;
}

function drawSubtitle(cue: RenderSubtitle, width: number, height: number, designWidth: number): HTMLCanvasElement | null {
  const text = cue.text.trim();
  if (!text) return null;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const fontPx = Math.max(10, (cue.fontSize * width) / designWidth);
  ctx.font = `700 ${fontPx}px ${FONT_FAMILY}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const maxTextWidth = width * 0.8;
  const lines = wrapLines(ctx, text, maxTextWidth);
  if (lines.length === 0) return null;

  const lineHeight = fontPx * 1.32;
  const padX = fontPx * 0.55;
  const padY = fontPx * 0.24;
  let widest = 0;
  for (const line of lines) widest = Math.max(widest, ctx.measureText(line).width);
  const boxWidth = Math.min(width * 0.92, widest + padX * 2);
  const boxHeight = lines.length * lineHeight + padY * 2;
  const x = (width - boxWidth) / 2;
  const topPad = height * 0.07;
  const bottomPad = height * 0.08;
  let y: number;
  if (cue.position === 'top') y = topPad;
  else if (cue.position === 'middle') y = (height - boxHeight) / 2;
  else y = height - bottomPad - boxHeight;
  y = Math.max(height * 0.02, Math.min(y, height - boxHeight - height * 0.02));

  ctx.fillStyle = 'rgba(0, 0, 0, 0.60)';
  roundRectPath(ctx, x, y, boxWidth, boxHeight, fontPx * 0.35);
  ctx.fill();

  ctx.lineJoin = 'round';
  ctx.miterLimit = 2;
  ctx.lineWidth = Math.max(2, fontPx * 0.11);
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.82)';
  ctx.fillStyle = cue.color || '#ffffff';
  lines.forEach((line, index) => {
    const lineY = y + padY + lineHeight * (index + 0.5);
    ctx.strokeText(line, width / 2, lineY, maxTextWidth + padX);
    ctx.fillText(line, width / 2, lineY, maxTextWidth + padX);
  });
  return canvas;
}

function canvasToPngBytes(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error('字幕图层生成失败'));
        return;
      }
      blob
        .arrayBuffer()
        .then((buffer) => resolve(new Uint8Array(buffer)))
        .catch(reject);
    }, 'image/png');
  });
}

/**
 * 把字幕绘制为与输出分辨率一致的透明 PNG。这样中文使用浏览器系统字体，
 * 不依赖 ffmpeg.wasm 核心是否带 libass 或字体文件。
 */
export async function createSubtitlePngs(job: RenderJob): Promise<SubtitleImageFile[]> {
  if (job.subtitles.length === 0) return [];
  const designWidth = ASPECT_RATIO_VALUES[job.aspectRatio].designWidth;
  try {
    if (typeof document !== 'undefined' && 'fonts' in document) {
      await document.fonts.ready;
    }
  } catch {
    /* 字体 API 不可用时直接使用系统字体 */
  }
  const files: SubtitleImageFile[] = [];
  for (let index = 0; index < job.subtitles.length; index += 1) {
    const cue = job.subtitles[index];
    const canvas = drawSubtitle(cue, job.width, job.height, designWidth);
    if (!canvas) continue;
    const bytes = await canvasToPngBytes(canvas);
    files.push({
      id: cue.id,
      fileName: `sub_${index}.png`,
      start: cue.start,
      end: cue.end,
      bytes,
    });
  }
  return files;
}