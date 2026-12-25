import { describe, expect, it } from 'vitest';
import { buildFfmpegCommand } from '../src/render/commandBuilder';
import type { FfmpegCommandOptions, RenderJob } from '../src/render/types';

function makeJob(overrides: Partial<RenderJob> = {}): RenderJob {
  return {
    projectId: 'project-1',
    projectName: '测试项目',
    aspectRatio: '9:16',
    quality: '480p',
    width: 480,
    height: 854,
    fps: 30,
    duration: 5.5,
    assets: [],
    clips: [
      { id: 'c1', assetId: 'v1', kind: 'video', trimStart: 1, trimEnd: 3, volume: 0.8 },
      { id: 'c2', assetId: 'img1', kind: 'image', trimStart: 0, trimEnd: 2, volume: 1 },
      { id: 'c3', assetId: 'v2', kind: 'video', trimStart: 0, trimEnd: 1.5, volume: 1 },
    ],
    subtitles: [],
    bgm: null,
    ...overrides,
  };
}

function makeOptions(overrides: Partial<FfmpegCommandOptions> = {}): FfmpegCommandOptions {
  return {
    assetFileNames: { v1: 'in_0.mp4', img1: 'in_1.png', v2: 'in_2.mp4', mus: 'in_3.mp3' },
    audioPresence: { v1: true, v2: false },
    subtitleFiles: [],
    ...overrides,
  };
}

function filterOf(args: string[]): string {
  const index = args.indexOf('-filter_complex');
  expect(index).toBeGreaterThan(-1);
  return args[index + 1];
}

function inputArgs(args: string[]): string[] {
  const end = args.indexOf('-filter_complex');
  // 跳过全局参数 -hide_banner -y，只保留输入参数
  return args.slice(2, end);
}

describe('buildFfmpegCommand', () => {
  it('为视频/图片/静音视频/配乐/字幕生成完整的单条 filter_complex 命令', () => {
    const job = makeJob({
      subtitles: [{ id: 's1', text: '字幕', start: 0.5, end: 2.2, fontSize: 52, color: '#fff', position: 'bottom' }],
      bgm: { assetId: 'mus', volume: 0.25, loop: true },
    });
    const options = makeOptions({
      subtitleFiles: [{ id: 's1', fileName: 'sub_0.png', start: 0.2, end: 2.5 }],
    });
    const command = buildFfmpegCommand(job, options);

    expect(command.outputName).toBe('output.mp4');
    expect(command.inputCount).toBe(5);
    expect(command.filterCount).toBe(10);

    const inputs = inputArgs(command.args);
    expect(inputs).toEqual([
      '-i', 'in_0.mp4',
      '-loop', '1', '-framerate', '30', '-t', '2', '-i', 'in_1.png',
      '-i', 'in_2.mp4',
      '-stream_loop', '-1', '-i', 'in_3.mp3',
      '-loop', '1', '-framerate', '1', '-i', 'sub_0.png',
    ]);

    const filters = filterOf(command.args).split(';');
    // 第 1 段有音轨：trim + atrim + 音量
    expect(filters[0]).toContain('[0:v]trim=start=1:end=3,setpts=PTS-STARTPTS,fps=30');
    expect(filters[0]).toContain('scale=480:854:force_original_aspect_ratio=decrease:force_divisible_by=2');
    expect(filters[0]).toContain('pad=480:854:(ow-iw)/2:(oh-ih)/2:color=black');
    expect(filters[0]).toContain('format=yuv420p[v0]');
    expect(filters[1]).toContain('[0:a]atrim=start=1:end=3,asetpts=PTS-STARTPTS');
    expect(filters[1]).toContain('aformat=sample_fmts=fltp:channel_layouts=stereo,volume=0.8[a0]');
    // 第 2 段图片：没有音轨 -> anullsrc 补静音
    expect(filters[2]).toContain('[1:v]trim=duration=2,setpts=PTS-STARTPTS,fps=30');
    expect(filters[3]).toContain('anullsrc=r=48000:cl=stereo,atrim=duration=2');
    expect(filters[3]).toContain('[a1]');
    // 第 3 段静音视频：音频探测为 false -> 也补静音
    expect(filters[4]).toContain('[2:v]trim=start=0:end=1.5');
    expect(filters[5]).toContain('anullsrc=r=48000:cl=stereo,atrim=duration=1.5');
    expect(filters[5]).not.toContain('[2:a]');
    // 拼接、字幕叠加、配乐混合
    expect(filters[6]).toBe('[v0][a0][v1][a1][v2][a2]concat=n=3:v=1:a=1[vbase][acat]');
    expect(filters[7]).toBe("[vbase][4:v]overlay=0:0:enable='between(t,0.2,2.5)'[vsub0]");
    expect(filters[8]).toContain('[3:a]aresample=48000');
    expect(filters[9]).toBe('[acat][bgm]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[aout]');

    // 输出参数
    expect(command.args).toEqual(
      expect.arrayContaining([
        '-map', '[vsub0]',
        '-map', '[aout]',
        '-t', '5.5',
        '-r', '30',
        '-c:v', 'libx264',
        '-preset', 'ultrafast',
        '-crf', '24',
        '-pix_fmt', 'yuv420p',
        '-c:a', 'aac',
        '-b:a', '128k',
        '-ar', '48000',
        '-ac', '2',
        '-movflags', '+faststart',
        'output.mp4',
      ]),
    );
  });

  it('没有配乐、没有字幕时不生成 overlay 与 amix 分支，音轨直接使用 acat', () => {
    const command = buildFfmpegCommand(makeJob(), makeOptions());
    const filters = filterOf(command.args).split(';');
    expect(filters).toHaveLength(7);
    expect(filters.filter((f) => f.includes('overlay'))).toEqual([]);
    expect(filters.filter((f) => f.includes('amix'))).toEqual([]);
    expect(command.args[command.args.indexOf('-map', command.args.indexOf('-map') + 1) + 1]).toBe('[acat]');
    expect(command.args).toContain('-t');
    // 输入参数里也含图片的 -t（时长），这里取输出侧的最后一个 -t
    expect(command.args[command.args.lastIndexOf('-t') + 1]).toBe('5.5');
  });

  it('同一个视频素材在多个片段中出现时复用同一个 FFmpeg 输入', () => {
    const job = makeJob({
      clips: [
        { id: 'c1', assetId: 'v1', kind: 'video', trimStart: 0, trimEnd: 1, volume: 1 },
        { id: 'c2', assetId: 'v1', kind: 'video', trimStart: 2, trimEnd: 3, volume: 1 },
        { id: 'c3', assetId: 'img1', kind: 'image', trimStart: 0, trimEnd: 2, volume: 1 },
      ],
    });
    const options = makeOptions({ subtitleFiles: [] });
    const command = buildFfmpegCommand(job, options);
    const inputs = inputArgs(command.args);
    const v1Count = inputs.filter((part) => part === 'in_0.mp4').length;
    expect(v1Count).toBe(1);
    expect(inputs.filter((part) => part === 'in_1.png').length).toBe(1);
    expect(command.inputCount).toBe(2);

    const filters = filterOf(command.args).split(';');
    expect(filters[0]).toContain('[0:v]trim=start=0:end=1');
    expect(filters[1]).toContain('[0:a]atrim=start=0:end=1');
    expect(filters[2]).toContain('[0:v]trim=start=2:end=3');
    expect(filters[3]).toContain('[0:a]atrim=start=2:end=3');
    expect(filters[4]).toContain('[1:v]trim=duration=2');
    expect(filters[4]).not.toContain('[1:v]trim=start');
  });

  it('每张字幕图片依次 overlay，且 enable 使用字幕自己的起止时间', () => {
    const job = makeJob({ clips: [makeJob().clips[0]] });
    const command = buildFfmpegCommand(
      job,
      makeOptions({
        subtitleFiles: [
          { id: 's1', fileName: 'sub_0.png', start: 0, end: 1 },
          { id: 's2', fileName: 'sub_1.png', start: 1.5, end: 2.75 },
        ],
      }),
    );
    const filters = filterOf(command.args).split(';');
    expect(filters[3]).toBe("[vbase][1:v]overlay=0:0:enable='between(t,0,1)'[vsub0]");
    expect(filters[4]).toBe("[vsub0][2:v]overlay=0:0:enable='between(t,1.5,2.75)'[vsub1]");
    expect(command.args[command.args.indexOf('-map') + 1]).toBe('[vsub1]');
  });

  it('不循环的配乐不会加 -stream_loop，720p 使用 CRF 25 与自定义输出名', () => {
    const job = makeJob({
      quality: '720p',
      bgm: { assetId: 'mus', volume: 0.4, loop: false },
      clips: [makeJob().clips[0]],
    });
    const command = buildFfmpegCommand(job, makeOptions({ outputName: 'custom.mp4' }));
    const inputs = inputArgs(command.args);
    expect(inputs.join(' ')).not.toContain('-stream_loop');
    expect(inputs.filter((part) => part === 'in_3.mp3')).toHaveLength(1);
    expect(command.args[command.args.indexOf('-crf') + 1]).toBe('25');
    expect(command.outputName).toBe('custom.mp4');
    expect(command.args[command.args.length - 1]).toBe('custom.mp4');
  });

  it('没有画面片段或缺少素材文件名时抛出明确错误', () => {
    expect(() => buildFfmpegCommand(makeJob({ clips: [] }), makeOptions())).toThrow(/没有可导出的画面片段/);
    expect(() =>
      buildFfmpegCommand(makeJob(), makeOptions({ assetFileNames: { img1: 'x.png', v2: 'y.mp4' } })),
    ).toThrow(/缺少素材输入文件/);
    expect(() =>
      buildFfmpegCommand(makeJob({ bgm: { assetId: 'mus', volume: 0.2, loop: true } }), makeOptions({ assetFileNames: { v1: 'a', img1: 'b', v2: 'c' } })),
    ).toThrow(/配乐素材缺少输入文件/);
  });
});