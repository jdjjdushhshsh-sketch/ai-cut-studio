import { FFmpeg } from '@ffmpeg/ffmpeg';
import { toBlobURL } from '@ffmpeg/util';
import { clamp } from '../lib/format';
import { buildFfmpegCommand } from './commandBuilder';
import { createSubtitlePngs } from './subtitleCanvas';
import {
  RenderCancelledError,
  type FfmpegCommandOptions,
  type RenderAsset,
  type RenderBackend,
  type RenderCallbacks,
  type RenderJob,
  type RenderProgress,
} from './types';

function resolvePublicUrl(path: string): string {
  const base = new URL(import.meta.env.BASE_URL || './', window.location.href);
  return new URL(path, base).href;
}

function fileExtension(name: string, fallback: string): string {
  const match = /\.([a-zA-Z0-9]{1,5})$/.exec(name);
  return match ? `.${match[1].toLowerCase()}` : fallback;
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.decoding = 'async';
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('图片素材无法解码'));
    image.src = url;
  });
}

async function convertImageToPng(blob: Blob): Promise<Blob> {
  const url = URL.createObjectURL(blob);
  try {
    const image = await loadImage(url);
    const sourceW = image.naturalWidth || 1280;
    const sourceH = image.naturalHeight || 720;
    const maxDim = 2560;
    const scale = Math.min(1, maxDim / Math.max(sourceW, sourceH));
    const width = Math.max(1, Math.round(sourceW * scale));
    const height = Math.max(1, Math.round(sourceH * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('浏览器不支持 Canvas 2D，无法处理图片素材');
    ctx.drawImage(image, 0, 0, width, height);
    const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!png) throw new Error('图片素材转换为 PNG 失败');
    return png;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function isDirectFfmpegImage(asset: RenderAsset): boolean {
  const mime = (asset.mime || '').toLowerCase();
  const ext = fileExtension(asset.name, '');
  return (
    mime === 'image/jpeg' ||
    mime === 'image/png' ||
    ext === '.jpg' ||
    ext === '.jpeg' ||
    ext === '.png'
  );
}

interface InternalLogEvent {
  message: string;
}

/**
 * 浏览器端 FFmpeg.wasm 渲染后端（单线程核心，自托管，无 CDN 依赖）。
 * 通过 RenderBackend 接口隔离，未来可无痛切换到服务器渲染。
 */
export class BrowserFfmpegBackend implements RenderBackend {
  readonly id = 'browser-ffmpeg' as const;
  readonly label = '浏览器本地 FFmpeg';

  private ffmpeg: FFmpeg | null = null;
  private loaded = false;
  private loadPromise: Promise<FFmpeg> | null = null;
  private callbacks: RenderCallbacks = {};
  private trackRenderProgress = false;
  private renderProgressBase = 0.3;
  private renderProgressSpan = 0.64;
  private logLines: string[] = [];
  private running = false;
  private cancelled = false;

  private handleLog = (event: { message: string }) => {
    const line = (event.message ?? '').trim();
    if (!line) return;
    this.logLines.push(line);
    if (this.logLines.length > 320) this.logLines.splice(0, this.logLines.length - 320);
    this.callbacks.onLog?.(line);
  };

  private handleProgress = (event: { progress: number }) => {
    if (!this.trackRenderProgress) return;
    const value = Number(event.progress);
    if (!Number.isFinite(value)) return;
    const ratio = clamp(value, 0, 1);
    this.emit({
      phase: 'rendering',
      progress: this.renderProgressBase + ratio * this.renderProgressSpan,
      detail: `正在合成画面、字幕与配乐 ${Math.round(ratio * 100)}%`,
    });
  };

  private emit(progress: RenderProgress): void {
    if (this.cancelled) return;
    this.callbacks.onProgress?.(progress);
  }

  private async ensureLoaded(): Promise<FFmpeg> {
    if (this.ffmpeg && this.loaded) return this.ffmpeg;
    if (this.loadPromise) return this.loadPromise;

    this.loadPromise = (async () => {
      const ffmpeg = new FFmpeg();
      this.ffmpeg = ffmpeg;
      ffmpeg.on('log', this.handleLog as (event: InternalLogEvent) => void);
      ffmpeg.on('progress', this.handleProgress);
      try {
        const coreURL = await toBlobURL(resolvePublicUrl('ffmpeg/ffmpeg-core.js'), 'text/javascript');
        if (this.cancelled) throw new RenderCancelledError();
        const wasmURL = await toBlobURL(resolvePublicUrl('ffmpeg/ffmpeg-core.wasm'), 'application/wasm');
        if (this.cancelled) throw new RenderCancelledError();
        await ffmpeg.load({ coreURL, wasmURL });
        if (this.cancelled) {
          ffmpeg.terminate();
          throw new RenderCancelledError();
        }
        this.loaded = true;
        return ffmpeg;
      } catch (error) {
        if (this.ffmpeg === ffmpeg) {
          this.ffmpeg = null;
          this.loaded = false;
        }
        try {
          ffmpeg.terminate();
        } catch {
          /* noop */
        }
        throw error;
      }
    })().finally(() => {
      this.loadPromise = null;
    });

    return this.loadPromise;
  }

  private resetEngine(): void {
    const ffmpeg = this.ffmpeg;
    this.ffmpeg = null;
    this.loaded = false;
    this.loadPromise = null;
    this.trackRenderProgress = false;
    if (ffmpeg) {
      try {
        ffmpeg.terminate();
      } catch {
        /* noop */
      }
    }
  }

  private async deleteFiles(ffmpeg: FFmpeg, files: string[]): Promise<void> {
    for (const file of files.slice().reverse()) {
      try {
        await ffmpeg.deleteFile(file);
      } catch {
        /* 文件可能尚未创建或被终止，忽略清理错误 */
      }
    }
  }

  /** 用 ffprobe 判断视频是否含音轨；若核心不支持 ffprobe，则回退到解析 -i 日志。 */
  private async probeHasAudio(ffmpeg: FFmpeg, fileName: string, index: number): Promise<boolean> {
    const outFile = `probe_${index}.txt`;
    const logStart = this.logLines.length;
    try {
      const code = await ffmpeg.ffprobe(
        ['-v', 'error', '-show_entries', 'stream=codec_type', '-of', 'csv=p=0', fileName, '-o', outFile],
        30000,
      );
      if (code === 0) {
        const text = await ffmpeg.readFile(outFile, 'utf8');
        await ffmpeg.deleteFile(outFile).catch(() => undefined);
        const value = typeof text === 'string' ? text : new TextDecoder().decode(text);
        return value
          .split(/\r?\n/)
          .map((line) => line.trim())
          .includes('audio');
      }
    } catch {
      /* fall through to log-parsing */
    }
    await ffmpeg.deleteFile(outFile).catch(() => undefined);

    const fallbackStart = this.logLines.length;
    try {
      await ffmpeg.exec(['-hide_banner', '-i', fileName], 20000);
    } catch {
      /* -i 不带输出时返回非 0 是预期行为，日志已写入 */
    }
    const lines = this.logLines.slice(Math.max(logStart, fallbackStart));
    if (lines.some((line) => /Stream #\d+:\d+.*Audio:/i.test(line))) return true;
    const allRecent = this.logLines.slice(logStart);
    return allRecent.some((line) => /Stream #\d+:\d+.*Audio:/i.test(line));
  }

  private explainError(raw: string): string {
    const cleaned = raw.replace(/^Error:\s*/i, '').replace(/\s+/g, ' ').trim();
    const relevant = this.logLines
      .filter((line) =>
        /error|invalid|unable|no such|not found|failed|unknown|not supported|does not contain|non-existing|out of memory/i.test(
          line,
        ),
      )
      .slice(-3)
      .map((line) => line.replace(/\s+/g, ' ').slice(0, 180));
    const parts = [cleaned || 'FFmpeg 处理失败'];
    if (relevant.length) parts.push(relevant.join(' | '));
    return parts.join('；').slice(0, 420);
  }

  async render(job: RenderJob, callbacks: RenderCallbacks = {}): Promise<Blob> {
    if (this.running) throw new Error('已有导出任务正在进行，请稍候');
    this.running = true;
    this.cancelled = false;
    this.callbacks = callbacks;
    this.logLines = [];
    this.trackRenderProgress = false;
    this.renderProgressBase = 0.3;
    this.renderProgressSpan = 0.62;

    let ffmpeg: FFmpeg | null = null;
    let createdFiles: string[] = [];
    let succeeded = false;

    try {
      this.emit({ phase: 'preparing', progress: 0.01, detail: '正在准备导出任务…' });
      this.emit({ phase: 'loading-engine', progress: 0.03, detail: '正在加载 FFmpeg 渲染核心（首次约 31 MB）…' });
      ffmpeg = await this.ensureLoaded();
      if (this.cancelled) throw new RenderCancelledError();
      if (ffmpeg !== this.ffmpeg) throw new Error('渲染核心已重置，请重试');
      this.emit({ phase: 'loading-engine', progress: 0.1, detail: '渲染核心已就绪，正在写入素材…' });

      const assetFileNames: Record<string, string> = {};
      const totalBytes = Math.max(1, job.assets.reduce((sum, asset) => sum + asset.file.size, 0));
      let writtenBytes = 0;

      for (let index = 0; index < job.assets.length; index += 1) {
        if (this.cancelled) throw new RenderCancelledError();
        const asset = job.assets[index];
        let bytes: Uint8Array;
        let ext: string;
        if (asset.kind === 'image') {
          if (isDirectFfmpegImage(asset)) {
            ext = fileExtension(asset.name, asset.mime === 'image/png' ? '.png' : '.jpg');
            bytes = new Uint8Array(await asset.file.arrayBuffer());
          } else {
            const png = await convertImageToPng(asset.file);
            ext = '.png';
            bytes = new Uint8Array(await png.arrayBuffer());
          }
        } else {
          ext = fileExtension(asset.name, asset.kind === 'video' ? '.mp4' : '.mp3');
          bytes = new Uint8Array(await asset.file.arrayBuffer());
        }
        const fileName = `in_${index}${ext}`;
        assetFileNames[asset.id] = fileName;
        await ffmpeg.writeFile(fileName, bytes);
        createdFiles.push(fileName);
        writtenBytes += asset.file.size;
        this.emit({
          phase: 'writing-media',
          progress: 0.1 + (writtenBytes / totalBytes) * 0.13,
          detail: `正在写入素材 ${index + 1}/${job.assets.length}：${asset.name}`,
        });
      }
      if (this.cancelled) throw new RenderCancelledError();

      // 字幕 -> 透明 PNG（使用浏览器系统字体，支持中文）
      this.emit({ phase: 'preparing', progress: 0.235, detail: '正在生成字幕图层…' });
      const subtitleImages = await createSubtitlePngs(job);
      for (const image of subtitleImages) {
        await ffmpeg.writeFile(image.fileName, image.bytes);
        createdFiles.push(image.fileName);
      }
      if (this.cancelled) throw new RenderCancelledError();

      // 判断视频是否带音轨，避免对无声视频引用 [i:a]
      const audioPresence: Record<string, boolean> = {};
      const videoAssets = job.assets.filter((asset) => asset.kind === 'video');
      for (let index = 0; index < videoAssets.length; index += 1) {
        if (this.cancelled) throw new RenderCancelledError();
        const asset = videoAssets[index];
        this.emit({
          phase: 'probing',
          progress: 0.25 + (index / Math.max(1, videoAssets.length)) * 0.04,
          detail: `正在分析音轨 ${index + 1}/${videoAssets.length}：${asset.name}`,
        });
        audioPresence[asset.id] = await this.probeHasAudio(ffmpeg, assetFileNames[asset.id], index);
      }
      if (this.cancelled) throw new RenderCancelledError();
      this.emit({ phase: 'preparing', progress: 0.295, detail: '正在生成 FFmpeg 合成命令…' });

      const commandOptions: FfmpegCommandOptions = {
        assetFileNames,
        audioPresence,
        subtitleFiles: subtitleImages.map(({ id, fileName, start, end }) => ({ id, fileName, start, end })),
      };
      const command = buildFfmpegCommand(job, commandOptions);

      this.trackRenderProgress = true;
      this.emit({ phase: 'rendering', progress: 0.3, detail: '正在合成画面、字幕与配乐…' });
      const exitCode = await ffmpeg.exec(command.args);
      this.trackRenderProgress = false;
      if (this.cancelled) throw new RenderCancelledError();
      if (exitCode !== 0) {
        throw new Error(`FFmpeg 退出码 ${exitCode}`);
      }
      createdFiles.push(command.outputName);

      this.emit({ phase: 'finalizing', progress: 0.955, detail: '正在封装 MP4 文件…' });
      const data = await ffmpeg.readFile(command.outputName);
      if (!(data instanceof Uint8Array)) throw new Error('无法读取导出结果');
      const outputBytes = new Uint8Array(data);
      const blob = new Blob([outputBytes.buffer], { type: 'video/mp4' });
      if (blob.size < 1024) throw new Error('导出结果为空，请检查素材是否有效');

      await this.deleteFiles(ffmpeg, createdFiles);
      createdFiles = [];
      succeeded = true;
      this.emit({ phase: 'done', progress: 1, detail: 'MP4 已生成' });
      return blob;
    } catch (error) {
      this.trackRenderProgress = false;
      if (this.cancelled || error instanceof RenderCancelledError) {
        this.resetEngine();
        throw new RenderCancelledError();
      }
      const rawMessage = error instanceof Error ? error.message : String(error);
      const friendly = this.explainError(rawMessage);
      if (ffmpeg && this.ffmpeg === ffmpeg) {
        await this.deleteFiles(ffmpeg, createdFiles);
      }
      this.resetEngine();
      throw new Error(friendly);
    } finally {
      if (!succeeded && this.cancelled) this.resetEngine();
      this.running = false;
      this.callbacks = {};
    }
  }

  cancel(): void {
    if (!this.running) return;
    this.cancelled = true;
    this.trackRenderProgress = false;
    const ffmpeg = this.ffmpeg;
    this.ffmpeg = null;
    this.loaded = false;
    if (ffmpeg) {
      try {
        ffmpeg.terminate();
      } catch {
        /* noop */
      }
    }
  }

  dispose(): void {
    this.cancelled = true;
    this.resetEngine();
  }
}