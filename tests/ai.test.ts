import { describe, expect, it } from 'vitest';
import {
  AI_STYLE_MAP,
  MAX_AI_SHOTS,
  computePlanDuration,
  getPlanTimeline,
  localRulesProvider,
  sanitizeAiEditPlan,
  type AiEditContext,
  type AiEditProvider,
  type AiEditRequest,
  type AiEditPlan,
  type PlanMeta,
} from '../src/ai';

const context: AiEditContext = {
  aspectRatio: '9:16',
  visualAssets: [
    { id: 'v-a', name: 'a.mp4', kind: 'video', duration: 6 },
    { id: 'v-b', name: 'b.mp4', kind: 'video', duration: 4 },
    { id: 'img-c', name: 'c.png', kind: 'image', duration: 0 },
  ],
  audioAssets: [{ id: 'mus-1', name: 'bgm.mp3', duration: 5 }],
};

const baseRequest: AiEditRequest = {
  topic: '周末露营的一整天',
  targetDuration: 10,
  style: 'vlog',
  shotOrdering: 'upload',
  subtitleMode: 'title',
  bgmAssetId: 'mus-1',
  bgmVolume: 0.25,
};

const meta: PlanMeta = {
  providerId: localRulesProvider.id,
  providerLabel: localRulesProvider.label,
  engine: localRulesProvider.engine,
  fallbackAspectRatio: '9:16',
  targetDuration: 10,
};

function fixedShot(overrides: Record<string, unknown> = {}) {
  return {
    id: 's1',
    assetId: 'v-a',
    assetName: 'a.mp4',
    kind: 'video',
    trimStart: 0,
    trimEnd: 2,
    enabled: true,
    reason: 'test',
    ...overrides,
  };
}

function rawPlan(overrides: Record<string, unknown> = {}) {
  return {
    title: '测试方案',
    summary: '摘要',
    aspectRatio: '9:16',
    targetDuration: 10,
    shots: [fixedShot()],
    subtitles: [{ id: 'x', text: '你好', start: 0.2, end: 1.5 }],
    bgm: { assetId: 'mus-1', volume: 0.25, loop: true },
    notes: ['说明一', '说明二'],
    ...overrides,
  };
}

describe('LocalRulesProvider（演示 Provider）', () => {
  it('按目标时长与风格生成可编辑方案，时长贴近目标且包含明确说明', async () => {
    const plan = await localRulesProvider.generatePlan(baseRequest, context);
    expect(plan.providerId).toBe('local-rules-v1');
    expect(plan.engine).toBe('local-rules');
    expect(plan.title).toContain('周末露营的一整天');
    expect(plan.shots.length).toBeGreaterThan(0);
    expect(plan.shots.length).toBeLessThanOrEqual(MAX_AI_SHOTS);
    expect(plan.shots.every((s) => s.enabled)).toBe(true);
    expect(computePlanDuration(plan)).toBeCloseTo(10, 1);
    expect(plan.subtitles.map((s) => s.text)).toEqual(
      expect.arrayContaining(['周末露营的一整天', '感谢观看']),
    );
    expect(plan.bgm).toEqual({ assetId: 'mus-1', volume: 0.25, loop: true });
    // 明确声明这是规则方案，未做真实画面/语音分析
    expect(plan.notes.join('\n')).toMatch(/规则|不分析|未调用|非语音识别|不读取/);
    expect(plan.notes.join('\n')).toMatch(/不包含画面理解|不分析画面|未分析画面|不做画面/);
  });

  it('逐镜头字幕使用主题 + 序号，并遵守字幕模式 none', async () => {
    const perShot = await localRulesProvider.generatePlan(
      { ...baseRequest, style: 'beat', subtitleMode: 'perShot' },
      context,
    );
    expect(perShot.subtitles.length).toBeGreaterThan(0);
    expect(perShot.subtitles[0].text).toContain('周末露营的一整天 · 01');
    expect(perShot.subtitles.every((s) => s.start >= 0 && s.end <= computePlanDuration(perShot) + 0.01)).toBe(true);

    const none = await localRulesProvider.generatePlan({ ...baseRequest, subtitleMode: 'none' }, context);
    expect(none.subtitles).toEqual([]);
  });

  it('不同排列策略会改变镜头选材顺序', async () => {
    const byUpload = await localRulesProvider.generatePlan({ ...baseRequest, shotOrdering: 'upload' }, context);
    const reversed = await localRulesProvider.generatePlan({ ...baseRequest, shotOrdering: 'reverse' }, context);
    const shortFirst = await localRulesProvider.generatePlan({ ...baseRequest, shotOrdering: 'shortFirst' }, context);

    expect(byUpload.shots[0].assetId).toBe('v-a');
    expect(reversed.shots[0].assetId).toBe('img-c');
    expect(shortFirst.shots[0].assetId).toBe('img-c'); // 图片按 3 秒参考，优先于 4 秒和 6 秒视频
  });

  it('素材不足时会重复使用镜头来接近目标，但不超过 30 个镜头', async () => {
    const tiny: AiEditContext = {
      aspectRatio: '16:9',
      visualAssets: [{ id: 'only', name: 'only.mp4', kind: 'video', duration: 2 }],
      audioAssets: [],
    };
    const plan = await localRulesProvider.generatePlan(
      { ...baseRequest, targetDuration: 30, style: 'vlog', bgmAssetId: null },
      tiny,
    );
    expect(plan.shots.length).toBeGreaterThan(1);
    expect(plan.shots.length).toBeLessThanOrEqual(MAX_AI_SHOTS);
    expect(plan.shots.every((s) => s.assetId === 'only')).toBe(true);
    // 每条视频镜头不能超过素材本身的 2 秒
    expect(plan.shots.every((s) => s.trimEnd - s.trimStart <= 2 + 1e-6)).toBe(true);
    expect(plan.bgm).toBeNull();
    expect(computePlanDuration(plan)).toBeLessThanOrEqual(30 + 0.05);
  });

  it('目标时长极短也能生成，且没有视觉素材或非法目标时给出清晰错误', async () => {
    const short = await localRulesProvider.generatePlan({ ...baseRequest, targetDuration: 3, style: 'cinematic' }, context);
    expect(short.shots.length).toBeGreaterThan(0);
    expect(computePlanDuration(short)).toBeGreaterThanOrEqual(0.3);

    await expect(
      localRulesProvider.generatePlan(baseRequest, { aspectRatio: '9:16', visualAssets: [], audioAssets: [] }),
    ).rejects.toThrow(/还没有可用的视频或图片素材/);
    await expect(localRulesProvider.generatePlan({ ...baseRequest, targetDuration: 0 }, context)).rejects.toThrow(
      /目标时长/,
    );
  });

  it('通过可替换的 AiEditProvider 接口调用，不同风格配置生效', async () => {
    const custom: AiEditProvider = {
      id: 'fake',
      label: 'Fake',
      engine: 'remote-ai',
      async generatePlan(request) {
        return localRulesProvider.generatePlan(request, context);
      },
    };
    const plan = await custom.generatePlan({ ...baseRequest, style: 'cinematic' }, context);
    expect(plan.title).toContain(AI_STYLE_MAP.cinematic.label);
    expect(AI_STYLE_MAP.cinematic.avgShot).toBeGreaterThan(AI_STYLE_MAP.beat.avgShot);
    expect(plan.providerId).toBe('local-rules-v1');
  });
});

describe('sanitizeAiEditPlan 运行时校验', () => {
  it('规范化合法方案，保留 enabled 并裁剪越界字幕与配乐音量', () => {
    const raw = rawPlan({
      aspectRatio: '21:9',
      subtitleMode: 'whatever',
      targetDuration: 999,
      shots: [
        fixedShot({ id: 's1', trimStart: 1, trimEnd: 3 }),
        fixedShot({ id: 's1', assetId: 'v-b', trimStart: -5, trimEnd: 99, enabled: false }),
        fixedShot({ id: 's3', assetId: 'img-c', kind: 'image', name: 'ignored', trimStart: 4, trimEnd: 5 }),
      ],
      subtitles: [
        { text: '  越界字幕  ', start: 1, end: 99 },
        { text: '太短', start: 2, end: 2.1 },
        { text: '   ', start: 0, end: 2 },
        { text: '  第二条  ', start: 0.5, end: 1.5 },
      ],
      bgm: { assetId: 'mus-1', volume: 9, loop: 'nope' },
      notes: ['ok', 42, ' ', 'x'.repeat(999)],
    });
    const plan = sanitizeAiEditPlan(raw, context, meta);
    expect(plan.providerId).toBe('local-rules-v1');
    expect(plan.aspectRatio).toBe('9:16'); // 非法值回退到项目比例
    expect(plan.targetDuration).toBe(180);
    expect(plan.shots[0]).toMatchObject({ trimStart: 1, trimEnd: 3, enabled: true });
    expect(plan.shots[1]).toMatchObject({ assetId: 'v-b', trimStart: 0, trimEnd: 4, enabled: false });
    expect(plan.shots[1].id).not.toBe(plan.shots[0].id); // 重复 id 会重生成
    expect(plan.shots[2]).toMatchObject({ assetId: 'img-c', kind: 'image', trimStart: 0, trimEnd: 5 });
    // 仅统计启用镜头：2 + 5 = 7 秒；越界字幕裁到 7 秒，过短/空字幕被丢掉
    expect(computePlanDuration(plan)).toBe(7);
    expect(plan.subtitles.map((s) => [s.text, s.start, s.end])).toEqual([
      ['第二条', 0.5, 1.5],
      ['越界字幕', 1, 7],
    ]);
    expect(new Set(plan.subtitles.map((s) => s.id)).size).toBe(2);
    expect(plan.bgm).toEqual({ assetId: 'mus-1', volume: 1, loop: true });
    expect(plan.notes).toEqual(['ok', 'x'.repeat(280)]);
  });

  it('缺少素材或引用不存在素材时拒绝整份方案', () => {
    expect(() => sanitizeAiEditPlan(null, context, meta)).toThrow(/格式无效/);
    expect(() => sanitizeAiEditPlan(rawPlan({ shots: [] }), context, meta)).toThrow(/没有可用的镜头/);
    expect(() =>
      sanitizeAiEditPlan(rawPlan({ shots: [fixedShot({ assetId: 'missing' })] }), context, meta),
    ).toThrow(/不存在的素材/);
    expect(() =>
      sanitizeAiEditPlan(rawPlan({ bgm: { assetId: 'missing', volume: 0.2, loop: true } }), context, meta),
    ).toThrow(/不存在的配乐素材/);
    expect(() =>
      sanitizeAiEditPlan(rawPlan({ shots: [fixedShot({ trimStart: 3, trimEnd: 2 }), fixedShot({ id: 'off', enabled: false, trimStart: 0, trimEnd: 1 })] }), context, meta),
    ).toThrow(/没有已启用的有效镜头|入出点无效/);
  });

  it('对过长镜头列表、缺失结束时间与无效图片时长报错', () => {
    const tooMany = Array.from({ length: 61 }, (_, i) => fixedShot({ id: `s${i}`, enabled: i === 0 }));
    expect(() => sanitizeAiEditPlan(rawPlan({ shots: tooMany }), context, meta)).toThrow(/镜头过多/);

    expect(() => sanitizeAiEditPlan(rawPlan({ shots: [fixedShot({ trimEnd: 'oops' })] }), context, meta)).toThrow(
      /结束时间/,
    );
    expect(() =>
      sanitizeAiEditPlan(rawPlan({ shots: [fixedShot({ assetId: 'img-c', kind: 'image', trimStart: 0, trimEnd: 0 })] }), context, meta),
    ).toThrow(/图片镜头时长无效/);
    // 正数但过短的图片时长会按最小时长 0.3 秒兜底
    const tinyImage = sanitizeAiEditPlan(
      rawPlan({ shots: [fixedShot({ assetId: 'img-c', kind: 'image', trimStart: 0, trimEnd: 0.1 })] }),
      context,
      meta,
    );
    expect(tinyImage.shots[0].trimEnd).toBe(0.3);
  });

  it('图片镜头超长会被限制到 3600 秒，字幕 id 始终重新生成', () => {
    const raw = rawPlan({
      shots: [fixedShot({ assetId: 'img-c', kind: 'image', trimStart: 0, trimEnd: 99999 })],
      subtitles: [
        { id: 'dup', text: '一', start: 0, end: 1 },
        { id: 'dup', text: '二', start: 1, end: 2 },
      ],
    });
    const plan = sanitizeAiEditPlan(raw, context, meta);
    expect(plan.shots[0].trimEnd).toBe(3600);
    expect(plan.subtitles).toHaveLength(2);
    expect(plan.subtitles[0].id).not.toBe('dup');
    expect(plan.subtitles[1].id).not.toBe('dup');
    expect(plan.subtitles[0].id).not.toBe(plan.subtitles[1].id);
  });
});

describe('方案时间轴辅助', () => {
  it('getPlanTimeline 只排列启用镜头并给出累计起止时间', async () => {
    const plan: AiEditPlan = await localRulesProvider.generatePlan(
      { ...baseRequest, shotOrdering: 'shortFirst', targetDuration: 12, style: 'product' },
      context,
    );
    const edited = {
      ...plan,
      shots: plan.shots.map((shot, index) => ({ ...shot, enabled: index !== 1 })),
    };
    const timeline = getPlanTimeline(edited);
    expect(timeline).toHaveLength(plan.shots.length - 1);
    expect(timeline[0].timelineStart).toBe(0);
    for (let i = 1; i < timeline.length; i += 1) {
      expect(timeline[i].timelineStart).toBeCloseTo(timeline[i - 1].timelineEnd, 5);
    }
    expect(computePlanDuration(edited)).toBeCloseTo(timeline[timeline.length - 1].timelineEnd, 2);
  });
});