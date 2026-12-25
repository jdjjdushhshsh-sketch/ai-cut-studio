import type { FfmpegCommand, FfmpegCommandOptions, RenderJob } from './types';

function fmt(value: number): string {
  return String(Math.round(value * 1000) / 1000);
}

/**
 * 把编辑器项目映射为单条 FFmpeg filter_complex 命令。
 *
 * 关键约束：
 * - concat 的每一段必须同时带 video 与 audio，因此无音轨片段用 anullsrc 补静音；
 * - 字幕在浏览器里预先渲染成透明 PNG，通过 overlay + enable 烧录；
 * - 配乐循环由 -stream_loop 完成，amix 以成片音轨时长为准。
 */
export function buildFfmpegCommand(job: RenderJob, options: FfmpegCommandOptions): FfmpegCommand {
  const { width, height, fps, duration } = job;
  const outputName = options.outputName ?? 'output.mp4';
  if (job.clips.length === 0) throw new Error('时间轴没有可导出的画面片段');

  const inputArgs: string[] = [];
  let nextInput = 0;

  // 视频素材按 assetId 复用同一个输入；图片片段各自一个循环输入。
  const videoAssetInput = new Map<string, number>();
  const clipInputIndex: number[] = [];

  for (const clip of job.clips) {
    const fileName = options.assetFileNames[clip.assetId];
    if (!fileName) throw new Error(`缺少素材输入文件：${clip.assetId}`);
    if (clip.kind === 'video') {
      let index = videoAssetInput.get(clip.assetId);
      if (index === undefined) {
        index = nextInput++;
        videoAssetInput.set(clip.assetId, index);
        inputArgs.push('-i', fileName);
      }
      clipInputIndex.push(index);
    } else {
      const clipDuration = Math.max(0.01, clip.trimEnd - clip.trimStart);
      const index = nextInput++;
      inputArgs.push('-loop', '1', '-framerate', String(fps), '-t', fmt(clipDuration), '-i', fileName);
      clipInputIndex.push(index);
    }
  }

  let bgmInput: number | null = null;
  if (job.bgm) {
    const bgmFile = options.assetFileNames[job.bgm.assetId];
    if (!bgmFile) throw new Error('配乐素材缺少输入文件');
    bgmInput = nextInput++;
    if (job.bgm.loop) inputArgs.push('-stream_loop', '-1');
    inputArgs.push('-i', bgmFile);
  }

  const subtitleInputs = options.subtitleFiles.map((subtitle) => {
    const index = nextInput++;
    inputArgs.push('-loop', '1', '-framerate', '1', '-i', subtitle.fileName);
    return { ...subtitle, index };
  });

  const filters: string[] = [];
  const concatPairs: string[] = [];

  job.clips.forEach((clip, index) => {
    const inputIndex = clipInputIndex[index];
    const start = clip.trimStart;
    const end = clip.trimEnd;
    const clipDuration = Math.max(0.01, end - start);
    const videoChain = clip.kind === 'video'
      ? `[${inputIndex}:v]trim=start=${fmt(start)}:end=${fmt(end)},setpts=PTS-STARTPTS,fps=${fps}`
      : `[${inputIndex}:v]trim=duration=${fmt(clipDuration)},setpts=PTS-STARTPTS,fps=${fps}`;
    filters.push(
      `${videoChain},scale=${width}:${height}:force_original_aspect_ratio=decrease:force_divisible_by=2,` +
        `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,format=yuv420p[v${index}]`,
    );

    const hasAudio = clip.kind === 'video' && options.audioPresence[clip.assetId] === true;
    if (hasAudio) {
      filters.push(
        `[${inputIndex}:a]atrim=start=${fmt(start)}:end=${fmt(end)},asetpts=PTS-STARTPTS,` +
          `aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,volume=${fmt(clip.volume)}[a${index}]`,
      );
    } else {
      filters.push(
        `anullsrc=r=48000:cl=stereo,atrim=duration=${fmt(clipDuration)},asetpts=PTS-STARTPTS,` +
          `aformat=sample_fmts=fltp:channel_layouts=stereo[a${index}]`,
      );
    }
    concatPairs.push(`[v${index}][a${index}]`);
  });

  filters.push(`${concatPairs.join('')}concat=n=${job.clips.length}:v=1:a=1[vbase][acat]`);

  let videoLabel = 'vbase';
  subtitleInputs.forEach((subtitle, index) => {
    const nextLabel = `vsub${index}`;
    filters.push(
      `[${videoLabel}][${subtitle.index}:v]overlay=0:0:enable='between(t,${fmt(subtitle.start)},${fmt(subtitle.end)})'[${nextLabel}]`,
    );
    videoLabel = nextLabel;
  });

  let audioLabel = 'acat';
  if (bgmInput !== null && job.bgm) {
    filters.push(
      `[${bgmInput}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,volume=${fmt(job.bgm.volume)}[bgm]`,
    );
    filters.push(`[acat][bgm]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[aout]`);
    audioLabel = 'aout';
  }

  const crf = job.quality === '720p' ? '25' : '24';
  const args = [
    '-hide_banner',
    '-y',
    ...inputArgs,
    '-filter_complex',
    filters.join(';'),
    '-map',
    `[${videoLabel}]`,
    '-map',
    `[${audioLabel}]`,
    '-t',
    fmt(duration),
    '-r',
    String(fps),
    '-c:v',
    'libx264',
    '-preset',
    'ultrafast',
    '-crf',
    crf,
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-b:a',
    '128k',
    '-ar',
    '48000',
    '-ac',
    '2',
    '-movflags',
    '+faststart',
    outputName,
  ];

  return {
    args,
    outputName,
    inputCount: nextInput,
    filterCount: filters.length,
  };
}