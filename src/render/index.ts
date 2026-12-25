import { BrowserFfmpegBackend } from './browserFfmpegBackend';
import type { RenderBackend } from './types';

let singleton: BrowserFfmpegBackend | null = null;

/** 全局只保留一个 FFmpeg worker，重复导出时复用已加载的 WASM。 */
export function getBrowserRenderBackend(): RenderBackend {
  if (!singleton) singleton = new BrowserFfmpegBackend();
  return singleton;
}

export * from './types';
export { buildFfmpegCommand } from './commandBuilder';
export { createRenderJob, type RenderJobSource } from './job';
export { EXPORT_DIMENSIONS, EXPORT_FPS, dimensionsFor } from './dimensions';