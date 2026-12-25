import type { AspectRatio, ExportQuality } from '../types/editor';

export const EXPORT_DIMENSIONS: Record<AspectRatio, Record<ExportQuality, { width: number; height: number }>> = {
  '9:16': {
    '480p': { width: 480, height: 854 },
    '720p': { width: 720, height: 1280 },
  },
  '16:9': {
    '480p': { width: 854, height: 480 },
    '720p': { width: 1280, height: 720 },
  },
  '1:1': {
    '480p': { width: 480, height: 480 },
    '720p': { width: 720, height: 720 },
  },
};

export function dimensionsFor(aspectRatio: AspectRatio, quality: ExportQuality): { width: number; height: number } {
  return EXPORT_DIMENSIONS[aspectRatio][quality];
}

export const EXPORT_FPS = 30;