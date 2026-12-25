#!/usr/bin/env node
/**
 * AI Cut Studio 端到端验收脚本。
 *
 * 运行前：
 *   npm run build
 *   npm run fixtures
 * 运行：
 *   npm run test:e2e
 *
 * 环境变量：
 *   E2E_BASE_URL  复用已经启动的服务（默认 http://127.0.0.1:4173，会自动启动 vite preview）
 *   CHROME_PATH   指定 Chromium/Chrome 可执行文件
 *   E2E_SKIP_EXPORT=1 仅跑剪辑/AI/移动端交互，不跑 FFmpeg 导出（调试用）
 */
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURES = join(ROOT, 'tests', 'fixtures');
const ARTIFACTS = join(ROOT, 'e2e', 'artifacts');
const BASE_URL = process.env.E2E_BASE_URL ?? 'http://127.0.0.1:4173';
const SKIP_EXPORT = process.env.E2E_SKIP_EXPORT === '1';
const FPS_PPS_DESKTOP = 48;

const fx = (name) => join(FIXTURES, name);
const startedAt = Date.now();
let activePage = null;
let serverProcess = null;

function log(message) {
  console.log(`[e2e ${((Date.now() - startedAt) / 1000).toFixed(1)}s] ${message}`);
}

function sleep(ms) {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
}

function parseClock(text) {
  const clock = /(\d+):(\d+(?:\.\d+)?)/.exec(text);
  if (clock) return Number(clock[1]) * 60 + Number(clock[2]);
  const seconds = /(\d+(?:\.\d+)?)\s*秒/.exec(text);
  if (seconds) return Number(seconds[1]);
  throw new Error(`无法解析时间文本：${JSON.stringify(text)}`);
}

/* --------------------------------- server --------------------------------- */

async function reachable() {
  try {
    const response = await fetch(BASE_URL, { signal: AbortSignal.timeout(1500) });
    return response.ok;
  } catch {
    return false;
  }
}

async function ensureServer() {
  if (await reachable()) return;
  log(`预览服务未启动，自动运行 vite preview（${BASE_URL}）`);
  serverProcess = spawn('npm', ['run', 'preview', '--', '--port', '4173', '--strictPort'], {
    cwd: ROOT,
    stdio: 'ignore',
  });
  for (let i = 0; i < 80; i += 1) {
    await sleep(500);
    if (await reachable()) return;
  }
  throw new Error(`无法连接 ${BASE_URL}，请先执行 npm run build && npm run preview`);
}

/* -------------------------------- ffmpeg io ------------------------------- */

function ffprobe(file) {
  const result = spawnSync(
    'ffprobe',
    [
      '-v', 'error',
      '-show_entries',
      'format=duration,size,format_name:stream=codec_name,codec_type,width,height,r_frame_rate,pix_fmt,sample_rate,channels',
      '-of', 'json',
      file,
    ],
    { encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 },
  );
  if (result.status !== 0) throw new Error(`ffprobe 失败：${result.stderr}`);
  return JSON.parse(result.stdout);
}

function ffmpegBytes(args) {
  const result = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', ...args], {
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.status !== 0 || !result.stdout?.length) {
    throw new Error(`ffmpeg 执行失败：${result.stderr?.toString?.() ?? ''}`);
  }
  return result.stdout;
}

function sampleColor(file, time, crop) {
  const buffer = ffmpegBytes([
    '-ss', String(time),
    '-i', file,
    '-frames:v', '1',
    '-vf', `crop=${crop},scale=1:1:flags=area`,
    '-f', 'rawvideo',
    '-pix_fmt', 'rgb24',
    '-',
  ]);
  return [buffer[0], buffer[1], buffer[2]];
}

function sampleImageColor(file, filter) {
  const buffer = ffmpegBytes(['-i', file, '-frames:v', '1', '-vf', `${filter},scale=1:1:flags=area`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
  return [buffer[0], buffer[1], buffer[2]];
}

function colorDistance(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function assertColorNear(actual, expected, tolerance, label) {
  const distance = colorDistance(actual, expected);
  assert.ok(
    distance <= tolerance,
    `${label} 取样颜色偏差过大：实际 rgb(${actual.join(',')})，期望约 rgb(${expected.join(',')})（距离 ${distance.toFixed(1)}）`,
  );
}

function audioRms(file, start, duration) {
  const buffer = ffmpegBytes([
    '-ss', String(start),
    '-t', String(duration),
    '-i', file,
    '-vn',
    '-f', 's16le',
    '-ac', '1',
    '-ar', '8000',
    '-',
  ]);
  const samples = Math.floor(buffer.length / 2);
  let sum = 0;
  for (let i = 0; i < samples; i += 1) {
    const value = buffer.readInt16LE(i * 2) / 32768;
    sum += value * value;
  }
  return Math.sqrt(sum / Math.max(1, samples));
}

function countWhitePixels(file, time, width, height, region) {
  const buffer = ffmpegBytes(['-ss', String(time), '-i', file, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
  assert.equal(buffer.length, width * height * 3, '抽帧尺寸不符合预期');
  let white = 0;
  for (let y = region.y0; y < region.y1; y += 1) {
    for (let x = region.x0; x < region.x1; x += 1) {
      const index = (y * width + x) * 3;
      if (buffer[index] > 210 && buffer[index + 1] > 210 && buffer[index + 2] > 210) white += 1;
    }
  }
  return white;
}

function saveFrame(file, time, outFile) {
  const result = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-ss', String(time), '-i', file, '-frames:v', '1', outFile], {
    encoding: 'utf8',
  });
  if (result.status !== 0) throw new Error(`抽帧失败：${result.stderr}`);
}

/* ------------------------------ browser helpers ---------------------------- */

function attachDiagnostics(page, label) {
  const diagnostics = { errors: [], dialogs: [] };
  page.on('console', (message) => {
    if (message.type() === 'error') diagnostics.errors.push(`[console.error] ${message.text()}`);
  });
  page.on('pageerror', (error) => diagnostics.errors.push(`[pageerror] ${error.message}`));
  page.on('dialog', async (dialog) => {
    diagnostics.dialogs.push(dialog.message());
    await dialog.accept().catch(() => undefined);
  });
  page.on('crash', () => diagnostics.errors.push('[page crash]'));
  diagnostics.label = label;
  return diagnostics;
}

function makeHelpers(page) {
  const V = (testId) => page.locator(`[data-testid="${testId}"]:visible`).first();
  const all = (testId) => page.locator(`[data-testid="${testId}"]:visible`);
  const clips = page.locator('[data-testid="timeline-clip"]');
  const clipNames = () => clips.evaluateAll((elements) => elements.map((el) => el.dataset.clipName));
  const summary = () => page.locator('[data-testid="timeline-summary"]').innerText();
  const playheadTime = async () => {
    const raw = await page.locator('[data-testid="timeline-playhead"]').getAttribute('data-time');
    return raw === null ? 0 : Number(raw);
  };
  const selectClip = async (index) => {
    await clips.nth(index).locator('[role="button"]').first().click({ position: { x: 24, y: 34 } });
    await page.waitForTimeout(120);
  };
  const seekDesktop = async (time) => {
    await page.locator('.timeline-scroll').first().evaluate((el) => {
      el.scrollLeft = 0;
    });
    const ruler = page.locator('[data-testid="timeline-ruler"]');
    await ruler.click({ position: { x: Math.max(1, time * FPS_PPS_DESKTOP), y: 8 } });
    await page.waitForTimeout(130);
  };
  const setInput = async (testId, value) => {
    const input = V(testId);
    await input.fill(String(value));
    await input.press('Enter');
    await page.waitForTimeout(140);
  };
  const waitText = async (testId, expected, timeout = 10000) => {
    await page.waitForFunction(
      ({ id, text }) => {
        const elements = Array.from(document.querySelectorAll(`[data-testid="${id}"]`));
        return elements.some((el) => el.offsetParent !== null && (el.textContent ?? '').includes(text));
      },
      { id: testId, text: expected },
      { timeout },
    );
  };
  return { V, all, clips, clipNames, summary, playheadTime, selectClip, seekDesktop, setInput, waitText };
}

async function waitForRestored(page) {
  await page.waitForFunction(() => !document.body.innerText.includes('正在恢复上次的项目'), null, { timeout: 20000 });
  await page.waitForTimeout(250);
}

async function waitForDownloadDone(page, testId, outFile, timeout = 260000) {
  await V(page, testId).click();
  let lastPercent = '';
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await page.locator('[data-testid="export-done"]').count()) return;
    if (await page.locator('[data-testid="export-error"]').count()) {
      const message = await page.locator('[data-testid="export-error-message"]').innerText().catch(() => '');
      const details = await page.locator('[data-testid="export-error"] details').innerText().catch(() => '');
      throw new Error(`导出失败：${message}\n${details}`);
    }
    const percent = await page.locator('[data-testid="export-percent"]').innerText().catch(() => '');
    if (percent && percent !== lastPercent) {
      lastPercent = percent;
      log(`  export ${percent} · ${await page.locator('[data-testid="export-phase"]').innerText().catch(() => '')}`);
    }
    await sleep(400);
  }
  throw new Error('等待导出完成超时');
}

function V(page, testId) {
  return page.locator(`[data-testid="${testId}"]:visible`).first();
}

/* ------------------------------ verification ------------------------------- */

function verifyMp4(file, options) {
  const info = ffprobe(file);
  const video = info.streams.find((stream) => stream.codec_type === 'video');
  const audio = info.streams.find((stream) => stream.codec_type === 'audio');
  assert.ok(video, `${options.label}: 缺少视频流`);
  assert.ok(audio, `${options.label}: 缺少音频流`);
  assert.equal(video.codec_name, 'h264', `${options.label}: 视频编码应为 H.264`);
  assert.equal(video.pix_fmt, 'yuv420p');
  assert.equal(video.width, options.width, `${options.label}: 宽度`);
  assert.equal(video.height, options.height, `${options.label}: 高度`);
  assert.equal(video.r_frame_rate, '30/1', `${options.label}: 帧率`);
  assert.equal(audio.codec_name, 'aac', `${options.label}: 音频编码应为 AAC`);
  assert.equal(Number(audio.sample_rate), 48000);
  assert.equal(audio.channels, 2);
  assert.ok(info.format.format_name.includes('mp4'));
  const duration = Number(info.format.duration);
  assert.ok(
    Math.abs(duration - options.duration) <= 0.3,
    `${options.label}: 时长应约 ${options.duration}s，实际 ${duration}s`,
  );
  assert.ok(statSync(file).size > 20 * 1024, `${options.label}: 文件过小`);
  return { info, duration, video, audio };
}

/* ---------------------------------- tests ---------------------------------- */

async function testDesktopManual(browser) {
  log('== 阶段 A：桌面端手动剪辑、项目保存与 MP4 导出 ==');
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const page = await context.newPage();
  activePage = page;
  const diag = attachDiagnostics(page, 'desktop-manual');
  const { V, all, clips, clipNames, summary, playheadTime, selectClip, seekDesktop, setInput, waitText } = makeHelpers(page);
  page.setDefaultTimeout(15000);
  const PROJECT_NAME = 'AI Cut Studio 手动测试';

  await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-testid="media-input"]', { state: 'attached' });
  await waitForRestored(page);

  await page.waitForSelector('[data-testid="preview-empty"]');
  assert.equal(await summary(), '0 段 · 0.0 秒');
  assert.equal(await page.locator('[data-testid="timeline-clip"]').count(), 0);
  log('✓ 空白项目初始状态正确');

  await page.setInputFiles('[data-testid="media-input"]', [
    fx('clip-a-blue.mp4'),
    fx('clip-b-orange.mp4'),
    fx('clip-c-silent.mp4'),
    fx('photo-landscape.png'),
    fx('photo-square.webp'),
    fx('music-loop.mp3'),
  ]);
  await page.waitForFunction(
    () => Array.from(document.querySelectorAll('[data-testid="timeline-clip"]')).length === 5,
    null,
    { timeout: 30000 },
  );
  await page.waitForFunction(() => document.body.innerText.includes('已导入 6 个素材'), null, { timeout: 10000 });
  assert.equal(await all('asset-card').count(), 6, '桌面素材库应显示 6 个素材');
  assert.equal(await summary(), '5 段 · 23.0 秒');
  assert.deepEqual(await clipNames(), [
    'clip-a-blue.mp4',
    'clip-b-orange.mp4',
    'clip-c-silent.mp4',
    'photo-landscape.png',
    'photo-square.webp',
  ]);
  await page.waitForSelector('[data-testid="preview-video"]');
  assert.equal(await page.locator('[data-testid="preview-stage"]').getAttribute('data-ratio'), '9:16');
  log('✓ 多素材上传：3 段视频 + 2 张图片 + 1 首音乐，视频/图片自动进入时间轴');

  // 画面比例切换
  await V('ratio-16x9').click();
  assert.equal(await page.locator('[data-testid="preview-stage"]').getAttribute('data-ratio'), '16:9');
  assert.equal(await V('ratio-16x9').getAttribute('aria-pressed'), 'true');
  await V('ratio-1x1').click();
  assert.equal(await page.locator('[data-testid="preview-stage"]').getAttribute('data-ratio'), '1:1');
  await V('ratio-9x16').click();
  assert.equal(await page.locator('[data-testid="preview-stage"]').getAttribute('data-ratio'), '9:16');
  log('✓ 9:16 / 16:9 / 1:1 画面比例切换生效');

  // 播放、暂停与空格快捷键
  await V('play-toggle').click();
  await page.waitForFunction(
    () => document.querySelector('[data-testid="play-toggle"]')?.getAttribute('aria-label') === '暂停',
  );
  const playingFrom = await playheadTime();
  await sleep(900);
  const playingTo = await playheadTime();
  assert.ok(playingTo - playingFrom > 0.35, `播放后时钟应推进（${playingFrom} → ${playingTo}）`);
  await V('play-toggle').click();
  await page.waitForFunction(
    () => document.querySelector('[data-testid="play-toggle"]')?.getAttribute('aria-label') === '播放',
  );
  const pausedAt = await playheadTime();
  await sleep(450);
  assert.ok(Math.abs((await playheadTime()) - pausedAt) < 0.04, '暂停后时钟应停止');
  await page.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : undefined));
  await page.keyboard.press('Space');
  await page.waitForFunction(
    () => document.querySelector('[data-testid="play-toggle"]')?.getAttribute('aria-label') === '暂停',
  );
  await sleep(450);
  await page.keyboard.press('Space');
  await page.waitForFunction(
    () => document.querySelector('[data-testid="play-toggle"]')?.getAttribute('aria-label') === '播放',
  );
  log('✓ HTML5 预览播放 / 暂停、时间轴时钟同步、空格快捷键正常');

  // 标尺 seek
  await seekDesktop(2);
  assert.ok(Math.abs((await playheadTime()) - 2) < 0.06, '点击标尺应能定位到约 2 秒');

  // 输入框裁剪 A：1–5 秒
  await selectClip(0);
  assert.ok((await V('clip-panel').innerText()).includes('片段 1 / 5'));
  await setInput('trim-start-input', 1);
  await setInput('trim-end-input', 5);
  assert.equal(await summary(), '5 段 · 21.0 秒');
  assert.ok((await clips.nth(0).locator('[role="button"]').getAttribute('aria-label')).includes('4.0 秒'));
  assert.equal(await V('trim-start-input').inputValue(), '1');
  assert.equal(await V('trim-end-input').inputValue(), '5');

  // 播放头裁剪入点：在 2 秒处切成 2 秒片段
  await seekDesktop(2);
  assert.equal(await V('trim-start-here').isDisabled(), false);
  await V('trim-start-here').click();
  await page.waitForTimeout(180);
  assert.equal(await summary(), '5 段 · 19.0 秒');
  assert.equal(await V('trim-start-input').inputValue(), '3');
  assert.ok((await clips.nth(0).locator('[role="button"]').getAttribute('aria-label')).includes('2.0 秒'));
  log('✓ 数字输入框与「入点设为播放头」裁剪生效');

  // 分割 + 删除半个片段
  await seekDesktop(1);
  assert.equal(await V('timeline-split').isDisabled(), false);
  await V('timeline-split').click();
  await page.waitForTimeout(200);
  assert.deepEqual(await clipNames(), [
    'clip-a-blue.mp4',
    'clip-a-blue.mp4',
    'clip-b-orange.mp4',
    'clip-c-silent.mp4',
    'photo-landscape.png',
    'photo-square.webp',
  ]);
  assert.equal(await summary(), '6 段 · 19.0 秒');
  await V('timeline-delete').click();
  await page.waitForTimeout(200);
  assert.deepEqual(await clipNames(), [
    'clip-a-blue.mp4',
    'clip-b-orange.mp4',
    'clip-c-silent.mp4',
    'photo-landscape.png',
    'photo-square.webp',
  ]);
  assert.equal(await summary(), '5 段 · 18.0 秒');
  assert.ok((await clips.nth(0).locator('[role="button"]').getAttribute('aria-label')).includes('1.0 秒'));
  log('✓ 时间轴分割选中片段、再删除右半段成功');

  // B 裁剪：输入框 + 拖拽把手
  await selectClip(1);
  await setInput('trim-end-input', 3);
  assert.equal(await summary(), '5 段 · 14.0 秒');
  const rightHandle = V('trim-right-handle');
  assert.equal(await rightHandle.isVisible(), true);
  const handleBox = await rightHandle.boundingBox();
  assert.ok(handleBox, '应显示裁剪把手');
  await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(handleBox.x + handleBox.width / 2 - FPS_PPS_DESKTOP, handleBox.y + handleBox.height / 2, { steps: 10 });
  await page.waitForTimeout(120);
  await page.mouse.up();
  await page.waitForTimeout(200);
  const afterDragSeconds = parseClock((await summary()).split('·')[1]);
  assert.ok(Math.abs(afterDragSeconds - 13.0) <= 0.15, `拖动出点把手 1 秒后总时长应约 13 秒，实际 ${afterDragSeconds}`);
  await setInput('trim-end-input', 2);
  assert.equal(await summary(), '5 段 · 13.0 秒');
  log('✓ 拖动片段出点把手裁剪（约 1 秒）并精确修正为 2 秒');

  // C、PNG、WEBP 缩短；图片使用显示时长输入
  await selectClip(2);
  await setInput('trim-end-input', 2);
  assert.equal(await summary(), '5 段 · 11.0 秒');
  await selectClip(3);
  await setInput('image-duration-input', 1);
  assert.equal(await summary(), '5 段 · 9.0 秒');
  await selectClip(4);
  await setInput('image-duration-input', 1);
  assert.equal(await summary(), '5 段 · 7.0 秒');
  log('✓ 视频 C 裁到 2 秒，两张图片分别改为 1 秒，总时长 7.0 秒');

  // 拖动排序：把 WEBP 从末尾拖到最前
  {
    const sourceBox = await clips.nth(4).boundingBox();
    const firstBox = await clips.nth(0).boundingBox();
    assert.ok(sourceBox && firstBox, '片段应可见');
    const dragHandle = clips.nth(4).locator('[data-testid="clip-drag-handle"]');
    const dragBox = await dragHandle.boundingBox();
    assert.ok(dragBox, '应显示拖拽手柄');
    await page.mouse.move(dragBox.x + dragBox.width / 2, dragBox.y + dragBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(firstBox.x + 12, dragBox.y + dragBox.height / 2, { steps: 14 });
    await page.waitForTimeout(150);
    assert.equal(await page.locator('[data-testid="timeline-drop-marker"]').count(), 1, '拖动中应显示插入位置标线');
    await page.mouse.up();
    await page.waitForTimeout(250);
    assert.deepEqual(await clipNames(), [
      'photo-square.webp',
      'clip-a-blue.mp4',
      'clip-b-orange.mp4',
      'clip-c-silent.mp4',
      'photo-landscape.png',
    ]);
  }
  assert.equal(await summary(), '5 段 · 7.0 秒');
  log('✓ 拖动片段手柄完成跨片段排序：WEBP 移到第 1 位');

  // 检查器「前移 / 后移」
  await selectClip(1);
  await V('clip-move-prev').click();
  await page.waitForTimeout(150);
  assert.equal((await clipNames())[0], 'clip-a-blue.mp4');
  await V('clip-move-next').click();
  await page.waitForTimeout(150);
  assert.deepEqual(await clipNames(), [
    'photo-square.webp',
    'clip-a-blue.mp4',
    'clip-b-orange.mp4',
    'clip-c-silent.mp4',
    'photo-landscape.png',
  ]);
  log('✓ 检查器按钮前移 / 后移片段成功');

  // 背景音乐与音量 / 循环
  await page.locator('[data-testid="asset-bgm-5"]:visible').click();
  await page.waitForSelector('[data-testid="timeline-bgm"]');
  assert.equal(await V('bgm-volume').isVisible(), true);
  await V('bgm-volume').fill('0.4');
  await page.waitForTimeout(160);
  assert.ok((await page.locator('[data-testid="timeline-bgm"]').getAttribute('title')).includes('音量 40%'));
  assert.equal(await V('bgm-loop-toggle').getAttribute('aria-checked'), 'true');
  await V('bgm-loop-toggle').click();
  await page.waitForTimeout(120);
  assert.equal(await V('bgm-loop-toggle').getAttribute('aria-checked'), 'false');
  assert.ok((await page.locator('[data-testid="timeline-bgm"]').getAttribute('title')).includes('循环') === false);
  await V('bgm-loop-toggle').click();
  await page.waitForTimeout(120);
  const bgmTitle = await page.locator('[data-testid="timeline-bgm"]').getAttribute('title');
  assert.ok(bgmTitle.includes('music-loop.mp3') && bgmTitle.includes('音量 40%') && bgmTitle.includes('循环'), bgmTitle);
  log('✓ 背景音乐设为配乐、音量 40%、循环开关生效');

  // 字幕：新增、编辑、样式、预览
  await V('inspector-tab-subtitle').click();
  await seekDesktop(0.5);
  await V('add-subtitle').click();
  await page.waitForSelector('[data-testid="subtitle-editor"]:visible');
  await V('subtitle-text').fill('开场：一分钟看懂 AI 剪辑');
  await setInput('subtitle-start-input', 0.5);
  await setInput('subtitle-end-input', 2.5);
  await V('subtitle-position-top').click();
  await V('subtitle-font-size').fill('58');
  await page.waitForTimeout(150);
  assert.equal(await V('subtitle-position-top').getAttribute('aria-pressed'), 'true');
  assert.equal(await V('subtitle-text').inputValue(), '开场：一分钟看懂 AI 剪辑');
  assert.equal(await page.locator('[data-testid="timeline-subtitle"]').count(), 1);
  assert.ok(
    (await page.locator('[data-testid="timeline-subtitle"]').getAttribute('title')).startsWith('开场：一分钟看懂 AI 剪辑（00:00.5–00:02.5）'),
  );

  // 预览取色/取帧与字幕叠层
  await seekDesktop(0.5);
  await page.waitForSelector('[data-testid="preview-stage"] img[alt="photo-square.webp"]');
  await seekDesktop(1.2);
  await page.waitForFunction(
    () => {
      const video = document.querySelector('[data-testid="preview-video"]');
      return video && video.readyState >= 1 && Math.abs(video.currentTime - 3.2) < 0.38;
    },
    null,
    { timeout: 8000 },
  );
  const subtitleOverlay = page.locator('[data-testid="preview-stage"]').getByText('开场：一分钟看懂 AI 剪辑', { exact: true });
  await subtitleOverlay.waitFor({ state: 'visible', timeout: 3000 });
  const stageBox = await page.locator('[data-testid="preview-stage"]').boundingBox();
  const overlayBox = await subtitleOverlay.boundingBox();
  assert.ok(stageBox && overlayBox && overlayBox.y - stageBox.y < stageBox.height * 0.32, '字幕应按「顶部」位置显示');
  await seekDesktop(3.0);
  await page.waitForFunction(
    () => {
      const video = document.querySelector('[data-testid="preview-video"]');
      return video && video.readyState >= 1 && Math.abs(video.currentTime - 1.0) < 0.38;
    },
    null,
    { timeout: 8000 },
  );
  assert.equal(await subtitleOverlay.count(), 0, '2.5 秒之后字幕应消失');
  await seekDesktop(6.5);
  await page.waitForSelector('[data-testid="preview-stage"] img[alt="photo-landscape.png"]');
  log('✓ 字幕新增、编辑、字号/位置与预览叠层；视频裁剪后的预览同步正确');

  // 未保存提示状态
  assert.ok((await V('save-status').innerText()).includes('未保存'));

  // 保存 + 改名
  await V('project-name-input').fill(PROJECT_NAME);
  await V('save-project').click();
  await waitText('save-status', '已保存', 15000);
  await page.waitForFunction(
    () => !document.querySelector('[data-testid="save-status"]')?.textContent?.includes('未保存'),
    null,
    { timeout: 10000 },
  );
  log('✓ 项目保存成功（快照 + 6 个媒体写入 IndexedDB）');

  // 刷新自动恢复
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-testid="media-input"]', { state: 'attached' });
  await waitForRestored(page);
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="timeline-clip"]').length === 5, null, { timeout: 15000 });
  assert.equal(await V('project-name-input').inputValue(), PROJECT_NAME);
  assert.equal(await summary(), '5 段 · 7.0 秒');
  assert.deepEqual(await clipNames(), [
    'photo-square.webp',
    'clip-a-blue.mp4',
    'clip-b-orange.mp4',
    'clip-c-silent.mp4',
    'photo-landscape.png',
  ]);
  assert.equal(await page.locator('[data-testid="timeline-subtitle"]').count(), 1);
  assert.ok((await page.locator('[data-testid="timeline-bgm"]').getAttribute('title')).includes('音量 40%'));
  assert.equal(await V('ratio-9x16').getAttribute('aria-pressed'), 'true');
  assert.equal(await all('asset-card').count(), 6);
  assert.equal(await playheadTime(), 0);
  assert.ok(await page.locator('[data-testid="timeline-playhead"]').count());
  await V('inspector-tab-subtitle').click();
  await waitText('subtitle-panel', '开场：一分钟看懂 AI 剪辑');
  await page.locator('[data-testid="subtitle-row"]:visible').first().click();
  await page.waitForSelector('[data-testid="subtitle-editor"]:visible');
  assert.equal(await V('subtitle-text').inputValue(), '开场：一分钟看懂 AI 剪辑');
  assert.equal(Number(await V('subtitle-start-input').inputValue()).toFixed(1), '0.5');
  assert.equal(Number(await V('subtitle-end-input').inputValue()).toFixed(1), '2.5');
  assert.equal(await V('subtitle-position-top').getAttribute('aria-pressed'), 'true');
  assert.equal(await V('subtitle-font-size').inputValue(), '58');
  log('✓ 刷新页面后自动恢复上次保存的项目（片段顺序、字幕文案/起止/位置/字号、配乐、比例、素材）');

  // 项目库：复制 / 新建 / 打开 / 删除副本
  await V('open-projects').click();
  await page.waitForSelector('[data-testid="projects-modal"]');
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="project-row"]').length === 1, null, { timeout: 10000 });
  const originalRow = page.locator('[data-testid="project-row"]').filter({ hasText: PROJECT_NAME }).filter({ hasNotText: '副本' });
  assert.equal(await originalRow.count(), 1);
  assert.ok((await originalRow.innerText()).includes('5 段 · 7.0 秒'));

  await V('duplicate-project-row').click();
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="project-row"]').length === 2, null, { timeout: 10000 });
  assert.equal(await page.locator('[data-testid="project-row"]').filter({ hasText: '副本' }).count(), 1);

  await V('new-project').click();
  await page.waitForFunction(() => !document.querySelector('[data-testid="projects-modal"]'), null, { timeout: 10000 });
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="timeline-clip"]').length === 0, null, { timeout: 10000 });
  assert.equal(await summary(), '0 段 · 0.0 秒');
  assert.equal(await V('project-name-input').inputValue(), '未命名项目');
  assert.equal(await all('asset-card').count(), 0);
  assert.ok(await page.locator('[data-testid="preview-empty"]').isVisible());

  await V('open-projects').click();
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="project-row"]').length === 2, null, { timeout: 10000 });
  await page.locator('[data-testid="project-row"]').filter({ hasText: PROJECT_NAME }).filter({ hasNotText: '副本' }).getByTestId('open-project-row').click();
  await page.waitForFunction(() => !document.querySelector('[data-testid="projects-modal"]'), null, { timeout: 15000 });
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="timeline-clip"]').length === 5, null, { timeout: 15000 });
  assert.equal(await V('project-name-input').inputValue(), PROJECT_NAME);
  assert.equal(await summary(), '5 段 · 7.0 秒');
  assert.equal(await page.locator('[data-testid="timeline-subtitle"]').count(), 1);
  assert.equal(await page.locator('[data-testid="timeline-bgm"]').count(), 1);

  await V('open-projects').click();
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="project-row"]').length === 2, null, { timeout: 10000 });
  await page.locator('[data-testid="project-row"]').filter({ hasText: '副本' }).getByTestId('delete-project-row').click();
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="project-row"]').length === 1, null, { timeout: 10000 });
  await page.locator('[data-testid="projects-modal"] button[aria-label="关闭项目库"]').click();
  await page.waitForFunction(() => !document.querySelector('[data-testid="projects-modal"]'), null, { timeout: 10000 });
  assert.equal(await diag.dialogs.filter((message) => message.includes('未保存')).length, 0, '已保存项目切换时不应弹出丢失确认');
  log('✓ 项目库：保存项目可见、复制副本、新建空白项目、重新打开原项目、删除副本');

  // ---------------- 导出：取消 -> 重新导出 ----------------
  if (!SKIP_EXPORT) {
    await V('open-export').click();
    await page.waitForSelector('[data-testid="export-modal"]');
    await V('quality-480p').click();
    assert.equal(await V('quality-480p').getAttribute('aria-pressed'), 'true');
    await V('start-export').click();
    await page.waitForSelector('[data-testid="export-running"]');
    await V('cancel-export').click();
    await page.waitForSelector('[data-testid="export-cancelled"]', { timeout: 30000 });
    assert.ok((await page.locator('[data-testid="export-cancelled"]').innerText()).includes('已取消本次导出'));
    assert.equal(await page.locator('[data-testid="close-export"]').isDisabled(), false);
    await page.locator('[data-testid="export-modal"] footer button', { hasText: '关闭' }).click();
    await page.waitForFunction(() => !document.querySelector('[data-testid="export-modal"]'), null, { timeout: 10000 });
    assert.equal(await summary(), '5 段 · 7.0 秒', '取消导出不应改变时间轴');
    log('✓ 导出进行中取消：进入「已取消」状态，时间轴保持不变');

    await V('open-export').click();
    await page.waitForSelector('[data-testid="export-modal"]');
    await V('quality-480p').click();
    const overviewText = await page.locator('[data-testid="export-modal"]').innerText();
    assert.ok(overviewText.includes('9:16') && overviewText.includes('00:07.0') && overviewText.includes('music-loop.mp3'));
    await waitForDownloadDone(page, 'start-export', join(ARTIFACTS, 'manual-export.mp4'));
    await page.waitForSelector('[data-testid="export-preview"]');
    const manualMp4 = join(ARTIFACTS, 'manual-export.mp4');
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      V('download-export').click(),
    ]);
    await download.saveAs(manualMp4);
    assert.ok(/\.mp4$/i.test(download.suggestedFilename()), download.suggestedFilename());
    assert.ok(download.suggestedFilename().includes('_480p_'), download.suggestedFilename());
    log(`✓ 导出完成并下载：${download.suggestedFilename()}`);

    const { duration } = verifyMp4(manualMp4, { label: '手动项目导出', width: 480, height: 854, duration: 7.0 });
    log(`✓ ffprobe：480×854 · H.264/yuv420p · 30fps · AAC 48kHz 立体声 · ${duration.toFixed(2)}s`);

    // 逐段取色：WEBP(0–1) → A(1–2) → B(2–4) → C(4–6) → PNG(6–7)
    const crop = '40:20:40:340';
    const webpActual = sampleColor(manualMp4, 0.5, crop);
    const aActual = sampleColor(manualMp4, 1.5, crop);
    const bActual = sampleColor(manualMp4, 3.0, crop);
    const cActual = sampleColor(manualMp4, 5.0, crop);
    const pngActual = sampleColor(manualMp4, 6.5, crop);
    const pngRef = sampleImageColor(
      fx('photo-landscape.png'),
      'scale=480:270:force_original_aspect_ratio=decrease:force_divisible_by=2,crop=40:20:40:50',
    );
    assertColorNear(webpActual, [12, 146, 135], 60, '0.5s WebP 图片（Canvas 转 PNG）');
    assertColorNear(aActual, [36, 99, 235], 60, '1.5s 裁剪后的视频 A');
    assertColorNear(bActual, [235, 88, 12], 60, '3.0s 裁剪后的视频 B');
    assertColorNear(cActual, [22, 163, 74], 60, '5.0s 静音视频 C');
    assertColorNear(pngActual, pngRef, 65, '6.5s PNG 图片');
    log(
      `✓ 成片抽帧颜色校验通过：WebP ${webpActual.join('/')} · A ${aActual.join('/')} · B ${bActual.join('/')} · C ${cActual.join('/')} · PNG ${pngActual.join('/')}`,
    );

    // 字幕烧录：1.5s 有白色字幕像素，5.0s 无字幕
    // 字幕在预览中设为「顶部」，因此统计画面上方区域
    const whiteWithSub = countWhitePixels(manualMp4, 1.5, 480, 854, { x0: 0, x1: 480, y0: 0, y1: 260 });
    const whiteWithoutSub = countWhitePixels(manualMp4, 5.0, 480, 854, { x0: 0, x1: 480, y0: 0, y1: 260 });
    assert.ok(whiteWithSub > 250, `1.5s 顶部应有白色字幕像素，实际 ${whiteWithSub}`);
    assert.ok(whiteWithoutSub < 40, `5.0s 顶部不应出现字幕像素，实际 ${whiteWithoutSub}`);
    log(`✓ 字幕烧录校验通过：1.5s（顶部字幕）白色像素 ${whiteWithSub}，5.0s 白色像素 ${whiteWithoutSub}`);

    // 音频：整体有声；5s 之后仍有配乐（验证循环铺满）
    const rmsBeginning = audioRms(manualMp4, 0.4, 1.0);
    const rmsTail = audioRms(manualMp4, 5.3, 1.0);
    assert.ok(rmsBeginning > 0.0008, `开头音频应非静音，RMS=${rmsBeginning}`);
    assert.ok(rmsTail > 0.0008, `5.3s 后配乐循环应仍有声音，RMS=${rmsTail}`);
    log(`✓ 音频电平校验通过：开头 RMS=${rmsBeginning.toFixed(4)}，5.3s 后（配乐循环段）RMS=${rmsTail.toFixed(4)}`);

    saveFrame(manualMp4, 1.5, join(ARTIFACTS, 'manual-frame-1.5s.png'));
    saveFrame(manualMp4, 5.0, join(ARTIFACTS, 'manual-frame-5.0s.png'));
    await page.screenshot({ path: join(ARTIFACTS, 'desktop-export-done.png') });
    await page.locator('[data-testid="export-modal"] footer button', { hasText: '继续剪辑' }).click();
    await page.waitForFunction(() => !document.querySelector('[data-testid="export-modal"]'), null, { timeout: 10000 });
  } else {
    log('（已跳过手动项目导出）');
  }

  assert.deepEqual(diag.errors, [], `桌面端手动阶段出现浏览器错误：\n${diag.errors.join('\n')}`);
  await page.screenshot({ path: join(ARTIFACTS, 'desktop-manual-project.png') });
  await context.close();
}

async function testDesktopAi(browser) {
  log('== 阶段 B：AI 自动剪辑（生成 → 编辑方案 → 应用 → 继续手动修改 → 导出） ==');
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const page = await context.newPage();
  activePage = page;
  const diag = attachDiagnostics(page, 'desktop-ai');
  const { V, all, clips, clipNames, summary, selectClip, setInput, waitText } = makeHelpers(page);
  page.setDefaultTimeout(15000);

  await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-testid="media-input"]', { state: 'attached' });
  await waitForRestored(page);
  await page.setInputFiles('[data-testid="media-input"]', [
    fx('clip-a-blue.mp4'),
    fx('clip-b-orange.mp4'),
    fx('clip-c-silent.mp4'),
    fx('photo-landscape.png'),
    fx('photo-square.webp'),
    fx('music-loop.mp3'),
  ]);
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="timeline-clip"]').length === 5, null, { timeout: 30000 });

  await V('open-ai').click();
  await page.waitForSelector('[data-testid="ai-modal"]');
  const formText = await page.locator('[data-testid="ai-modal"]').innerText();
  assert.ok(formText.includes('本地规则方案（演示 Provider）'), '应显示当前 Provider 名称');
  assert.ok(formText.includes('不读取画面内容或语音'), '应明确标注规则 Provider 不做画面/语音分析');
  assert.ok((await V('ai-topic').isVisible()) && (await V('ai-target').isVisible()));

  await V('ai-topic').fill('周末露营的一整天');
  await V('ai-target').fill('8');
  await V('ai-style-vlog').click();
  await V('ai-order-shortFirst').click();
  await V('ai-subtitle-perShot').click();
  await V('ai-bgm-select').selectOption({ label: 'music-loop.mp3（5.0 秒）' });
  await page.waitForTimeout(150);
  assert.equal(await V('ai-bgm-volume').inputValue(), '0.22');
  await V('ai-bgm-volume').fill('0.3');
  await page.waitForTimeout(120);
  await page.locator('[data-testid="ai-modal"] .overflow-y-auto').first().evaluate((el) => { el.scrollTop = 0; });
  await page.screenshot({ path: join(ARTIFACTS, 'ai-form.png') });
  log('✓ AI 模式表单：主题、目标时长 8s、生活 Vlog、短素材优先、逐镜头字幕、配乐音量 30%');

  await V('generate-plan').click();
  await page.waitForSelector('[data-testid="ai-plan"]', { timeout: 15000 });
  await page.waitForFunction(() => !document.querySelector('[data-testid="generate-plan"]'), null, { timeout: 10000 });
  const planModal = page.locator('[data-testid="ai-modal"]');
  await planModal.locator('.overflow-y-auto').first().evaluate((el) => { el.scrollTop = 0; });
  await page.waitForTimeout(200);
  const planHeaderText = await planModal.innerText();
  assert.ok(planHeaderText.includes('周末露营的一整天 · 生活 Vlog方案'), '方案标题应包含主题与风格');
  assert.ok(planHeaderText.includes('本地规则 · 非大模型分析'), '方案应带规则方案标识');
  assert.ok(planHeaderText.includes('没有调用大模型') || planHeaderText.includes('不包含画面理解'), '应说明未使用真实 AI 分析');
  await page.screenshot({ path: join(ARTIFACTS, 'ai-plan.png') });

  const planShots = page.locator('[data-testid="plan-shot"]');
  const planShotNames = () => planShots.evaluateAll((els) => els.map((el) => el.dataset.assetName));
  const planDuration = async () => parseClock(await V('plan-duration').innerText());
  const planSubtitleCount = () => page.locator('[data-testid="plan-subtitle"]').count();
  const planSubtitleTexts = () => page.locator('[data-testid="plan-subtitle-text"]').evaluateAll((els) => els.map((el) => el.value));

  assert.equal(await planShots.count(), 3);
  assert.deepEqual(await planShotNames(), ['photo-landscape.png', 'photo-square.webp', 'clip-c-silent.mp4']);
  assert.ok(Math.abs((await planDuration()) - 8.0) <= 0.08, `方案时长应贴近 8s，实际 ${await planDuration()}`);
  assert.equal(await planSubtitleCount(), 3);
  assert.deepEqual(await planSubtitleTexts(), [
    '周末露营的一整天 · 01',
    '周末露营的一整天 · 02',
    '周末露营的一整天 · 03',
  ]);
  assert.equal(Number(await V('plan-bgm-volume').inputValue()).toFixed(2), '0.30');
  assert.equal(await V('plan-bgm-loop').getAttribute('aria-checked'), 'true');
  log('✓ 规则 Provider 生成 3 镜头 / 8.0s 方案：图片×2 + 静音视频×1，逐镜头字幕×3，配乐音量 30%');

  // 停用再启用镜头，触发字幕越界提示并适配
  await planShots.nth(1).locator('[data-testid="plan-shot-toggle"]').click();
  await page.waitForTimeout(200);
  const disabledDuration = await planDuration();
  assert.ok(Math.abs(disabledDuration - 5.64) <= 0.12, `停用第 2 镜头后时长应约 5.64s，实际 ${disabledDuration}`);
  await V('plan-fit-subtitles').waitFor({ state: 'visible' });
  await V('plan-fit-subtitles').click();
  await page.waitForTimeout(180);
  assert.equal(await V('plan-fit-subtitles').count(), 0, '适配后不应再显示越界提示');
  const fittedEnds = await page.locator('[data-testid="plan-subtitle-end"]').evaluateAll((els) => els.map((el) => Number(el.value)));
  const fittedTotal = await planDuration();
  assert.ok(fittedEnds.every((end) => end <= fittedTotal + 0.06), `适配后字幕结束时间 ${fittedEnds} 应不超过 ${fittedTotal}`);
  await page.locator('[data-testid="plan-shot"]').nth(1).locator('[data-testid="plan-shot-toggle"]').click();
  await page.waitForTimeout(180);
  assert.ok(Math.abs((await planDuration()) - 8.0) <= 0.08);
  assert.equal(await V('plan-fit-subtitles').count(), 0);
  log('✓ 方案内停用 / 恢复镜头、字幕越界提示与「适配到当前时长」生效');

  // 修改第 2 个图片镜头时长
  const secondDurationInput = page.locator('[data-testid="plan-shot"]').nth(1).locator('[data-testid="plan-shot-duration"]');
  await secondDurationInput.fill('2');
  await secondDurationInput.press('Enter');
  await page.waitForTimeout(200);
  const editedTotal = await planDuration();
  assert.ok(Math.abs(editedTotal - 7.64) <= 0.12, `第 2 镜头改为 2s 后总时长应约 7.64s，实际 ${editedTotal}`);

  // 编辑第 1 条字幕
  const firstText = page.locator('[data-testid="plan-subtitle-text"]').first();
  await firstText.fill('周末露营 · 开场');
  const firstStart = page.locator('[data-testid="plan-subtitle-start"]').first();
  await firstStart.fill('0.2');
  await firstStart.press('Enter');
  const firstEnd = page.locator('[data-testid="plan-subtitle-end"]').first();
  await firstEnd.fill('2.0');
  await firstEnd.press('Enter');
  await page.waitForTimeout(200);
  assert.equal(await firstText.inputValue(), '周末露营 · 开场');
  assert.equal(Number(await firstStart.inputValue()).toFixed(1), '0.2');
  assert.equal(Number(await firstEnd.inputValue()).toFixed(1), '2.0');

  // 新增 → 编辑 → 删除手动字幕
  await V('plan-add-subtitle').click();
  await page.waitForTimeout(200);
  assert.equal(await planSubtitleCount(), 4);
  const addedCard = page.locator('[data-testid="plan-subtitle"]').last();
  await addedCard.locator('[data-testid="plan-subtitle-text"]').fill('AI 方案补充字幕');
  await page.waitForTimeout(100);
  assert.equal(await addedCard.locator('[data-testid="plan-subtitle-text"]').inputValue(), 'AI 方案补充字幕');
  await addedCard.locator('[data-testid="plan-subtitle-remove"]').click();
  await page.waitForTimeout(180);
  assert.equal(await planSubtitleCount(), 3);
  log('✓ 方案内可编辑镜头时长、字幕文案与起止时间，并可增删字幕');

  // 镜头上下移动，再移除第 3 个镜头
  await planShots.nth(2).locator('[data-testid="plan-shot-up"]').click();
  await page.waitForTimeout(160);
  assert.deepEqual(await planShotNames(), ['photo-landscape.png', 'clip-c-silent.mp4', 'photo-square.webp']);
  await planShots.nth(1).locator('[data-testid="plan-shot-down"]').click();
  await page.waitForTimeout(160);
  assert.deepEqual(await planShotNames(), ['photo-landscape.png', 'photo-square.webp', 'clip-c-silent.mp4']);
  await planShots.nth(2).locator('[data-testid="plan-shot-remove"]').click();
  await page.waitForTimeout(200);
  assert.equal(await planShots.count(), 2);
  const twoShotTotal = await planDuration();
  assert.ok(Math.abs(twoShotTotal - 4.68) <= 0.12, `移除第 3 镜头后总时长应约 4.68s，实际 ${twoShotTotal}`);
  await V('plan-fit-subtitles').waitFor({ state: 'visible' });
  await V('plan-fit-subtitles').click();
  await page.waitForTimeout(180);
  assert.equal(await planSubtitleCount(), 2);
  const remainingEnds = await page.locator('[data-testid="plan-subtitle-end"]').evaluateAll((els) => els.map((el) => Number(el.value)));
  assert.ok(remainingEnds.every((end) => end <= twoShotTotal + 0.06), `剩余字幕 ${remainingEnds} 应位于 ${twoShotTotal}s 内`);
  assert.equal(await V('plan-fit-subtitles').count(), 0);
  log('✓ 方案内镜头上下移动、移除镜头，以及再次适配字幕成功');

  // 方案配乐、比例
  assert.ok((await V('plan-bgm-select').inputValue()).length > 0);
  await V('plan-bgm-volume').fill('0.45');
  await page.waitForTimeout(130);
  assert.equal(Number(await V('plan-bgm-volume').inputValue()).toFixed(2), '0.45');
  await V('plan-bgm-loop').click();
  await page.waitForTimeout(120);
  assert.equal(await V('plan-bgm-loop').getAttribute('aria-checked'), 'false');
  await V('plan-bgm-loop').click();
  await page.waitForTimeout(120);
  assert.equal(await V('plan-bgm-loop').getAttribute('aria-checked'), 'true');
  await V('plan-ratio-16x9').click();
  await page.waitForTimeout(120);
  assert.equal(await V('plan-ratio-16x9').getAttribute('aria-pressed'), 'true');
  await planModal.locator('.overflow-y-auto').first().evaluate((el) => { el.scrollTop = 0; });
  await page.waitForTimeout(150);
  await page.screenshot({ path: join(ARTIFACTS, 'ai-plan-edited.png') });

  // 应用到时间轴
  const dialogsBeforeApply = diag.dialogs.length;
  await V('apply-plan').click();
  await page.waitForFunction(() => !document.querySelector('[data-testid="ai-modal"]'), null, { timeout: 10000 });
  assert.equal(diag.dialogs.length, dialogsBeforeApply + 1, '替换既有时间轴前应弹出确认');
  assert.ok(diag.dialogs.at(-1).includes('替换') && diag.dialogs.at(-1).includes('素材库'), diag.dialogs.at(-1));
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="timeline-clip"]').length === 2, null, { timeout: 5000 });
  assert.deepEqual(await clipNames(), ['photo-landscape.png', 'photo-square.webp']);
  assert.ok(Math.abs(parseClock((await summary()).split('·')[1]) - 4.68) <= 0.12, `应用后时长应约 4.68s，实际 ${await summary()}`);
  assert.equal(await page.locator('[data-testid="timeline-subtitle"]').count(), 2);
  const appliedTitles = await page.locator('[data-testid="timeline-subtitle"]').evaluateAll((els) => els.map((el) => el.getAttribute('title')));
  assert.ok(appliedTitles[0].startsWith('周末露营 · 开场（00:00.2–00:02.0）'), appliedTitles[0]);
  const appliedBgm = await page.locator('[data-testid="timeline-bgm"]').getAttribute('title');
  assert.ok(appliedBgm.includes('音量 45%') && appliedBgm.includes('循环'), appliedBgm);
  assert.equal(await V('ratio-16x9').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('[data-testid="preview-stage"]').getAttribute('data-ratio'), '16:9');
  assert.equal(await all('asset-card').count(), 6, '应用 AI 方案应保留素材库');
  assert.ok(await page.locator('[data-testid="preview-stage"] img[alt="photo-landscape.png"]').isVisible());
  log('✓ 确认应用方案：时间轴替换为 2 个镜头 + 2 条字幕 + 配乐 45%，比例切到 16:9，素材库保留');

  // AI 结果继续手动修改
  await selectClip(0);
  await setInput('image-duration-input', 2);
  assert.equal(await summary(), '2 段 · 4.0 秒');
  assert.equal(await V('image-duration-input').inputValue(), '2');
  assert.ok((await V('clip-panel').innerText()).includes('photo-landscape.png'));
  assert.equal(await page.locator('[data-testid="timeline-subtitle"]').count(), 2);
  await V('inspector-tab-subtitle').click();
  await page.waitForSelector('[data-testid="subtitle-row"]:visible');
  assert.equal(await all('subtitle-row').count(), 2);
  log('✓ AI 应用后的时间轴可继续手动修改：将第 1 张图片改为 2 秒，总时长精确为 4.0 秒');

  if (!SKIP_EXPORT) {
    await V('open-export').click();
    await page.waitForSelector('[data-testid="export-modal"]');
    await V('quality-480p').click();
    const overview = await page.locator('[data-testid="export-modal"]').innerText();
    assert.ok(overview.includes('16:9') && overview.includes('00:04.0') && overview.includes('2 条'));
    await waitForDownloadDone(page, 'start-export', join(ARTIFACTS, 'ai-export.mp4'));
    await page.waitForSelector('[data-testid="export-preview"]');
    const aiMp4 = join(ARTIFACTS, 'ai-export.mp4');
    const [download] = await Promise.all([page.waitForEvent('download'), V('download-export').click()]);
    await download.saveAs(aiMp4);
    log(`✓ AI 方案成片导出并下载：${download.suggestedFilename()}`);

    const { duration } = verifyMp4(aiMp4, { label: 'AI 方案导出', width: 854, height: 480, duration: 4.0 });
    log(`✓ ffprobe：854×480 · H.264/yuv420p · 30fps · AAC 48kHz 立体声 · ${duration.toFixed(2)}s`);

    // 0.5s：PNG 渐变图；3.0s：WebP（转 PNG 后导出，居中并带左右黑边）
    const aiPngRef = sampleImageColor(
      fx('photo-landscape.png'),
      'scale=854:480:force_original_aspect_ratio=decrease:force_divisible_by=2,crop=40:20:40:60',
    );
    const aiPngActual = sampleColor(aiMp4, 0.5, '40:20:40:60');
    const aiWebpActual = sampleColor(aiMp4, 3.0, '40:20:220:60');
    const aiPillar = sampleColor(aiMp4, 3.0, '40:20:60:60');
    assertColorNear(aiPngActual, aiPngRef, 65, 'AI 方案 0.5s PNG 图片');
    assertColorNear(aiWebpActual, [12, 146, 135], 60, 'AI 方案 3.0s WebP 图片');
    assert.ok(aiPillar[0] < 25 && aiPillar[1] < 25 && aiPillar[2] < 25, `WebP 方图在 16:9 中应左右留黑边，实际 ${aiPillar}`);
    log(`✓ 成片抽帧校验通过：0.5s PNG ${aiPngActual.join('/')}，3.0s WebP ${aiWebpActual.join('/')}，左黑边 ${aiPillar.join('/')}`);

    // 字幕：0.5s 在字幕区间内，2.2s 位于两条字幕的空档
    const aiWhiteWithSub = countWhitePixels(aiMp4, 0.5, 854, 480, { x0: 0, x1: 854, y0: 380, y1: 480 });
    const aiWhiteGap = countWhitePixels(aiMp4, 2.2, 854, 480, { x0: 0, x1: 854, y0: 380, y1: 480 });
    assert.ok(aiWhiteWithSub > 250, `0.5s 应有白色字幕像素，实际 ${aiWhiteWithSub}`);
    assert.ok(aiWhiteGap < 40, `2.2s 字幕空档不应有白色字幕像素，实际 ${aiWhiteGap}`);
    log(`✓ 字幕烧录校验通过：0.5s 白色像素 ${aiWhiteWithSub}，2.2s 空档白色像素 ${aiWhiteGap}`);

    const aiRms = audioRms(aiMp4, 0.6, 1.0);
    assert.ok(aiRms > 0.0008, `AI 成片配乐应非静音，RMS=${aiRms}`);
    log(`✓ 配乐电平校验通过：RMS=${aiRms.toFixed(4)}`);

    saveFrame(aiMp4, 0.5, join(ARTIFACTS, 'ai-frame-0.5s.png'));
    saveFrame(aiMp4, 3.0, join(ARTIFACTS, 'ai-frame-3.0s.png'));
    await page.locator('[data-testid="export-modal"] footer button', { hasText: '继续剪辑' }).click();
    await page.waitForFunction(() => !document.querySelector('[data-testid="export-modal"]'), null, { timeout: 10000 });
  } else {
    log('（已跳过 AI 方案导出）');
  }

  await page.waitForTimeout(300);
  await page.screenshot({ path: join(ARTIFACTS, 'desktop-ai-applied.png') });
  assert.deepEqual(diag.errors, [], `AI 阶段出现浏览器错误：\n${diag.errors.join('\n')}`);
  await context.close();
}

async function testMobile(browser) {
  log('== 阶段 C：手机视口（390×844）响应式与触控面板 ==');
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  });
  const page = await context.newPage();
  activePage = page;
  const diag = attachDiagnostics(page, 'mobile');
  page.setDefaultTimeout(15000);
  const { V, all, clips, summary, waitText } = makeHelpers(page);

  await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-testid="media-input"]', { state: 'attached' });
  await waitForRestored(page);
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
    scrollHeight: document.documentElement.scrollHeight,
    innerHeight: window.innerHeight,
    bodyOverflow: getComputedStyle(document.body).overflow,
  }));
  assert.equal(metrics.scrollWidth, metrics.innerWidth, '手机端不应出现横向滚动');
  assert.equal(metrics.scrollHeight, metrics.innerHeight, '手机端页面应固定在一屏内（面板内部滚动）');
  assert.ok(await page.locator('[data-testid="preview-empty"]').isVisible());
  assert.equal(await page.locator('aside:visible').count(), 0, '手机端不显示桌面左右栏');
  await page.screenshot({ path: join(ARTIFACTS, 'mobile-empty.png') });
  log('✓ 手机端初始布局：无横向滚动，桌面侧栏隐藏，手机面板显示');

  await page.setInputFiles('[data-testid="media-input"]', [fx('clip-a-blue.mp4'), fx('photo-landscape.png'), fx('music-loop.mp3')]);
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="timeline-clip"]').length === 2, null, { timeout: 30000 });
  await page.waitForFunction(() => document.body.innerText.includes('已导入 3 个素材'), null, { timeout: 10000 });
  await page.waitForTimeout(400);
  assert.equal(await all('asset-card').count(), 3);
  assert.equal(await summary(), '2 段 · 9.0 秒');

  const stageBox = await page.locator('[data-testid="preview-stage"]').boundingBox();
  const timelineBox = await page.locator('[data-testid="timeline"]').boundingBox();
  const panelBox = await page.locator('[data-testid="mobile-panel"]').boundingBox();
  assert.ok(stageBox && stageBox.x >= 0 && stageBox.x + stageBox.width <= 390 && stageBox.width >= 100 && stageBox.height >= 150, `预览区域应可见且合理：${JSON.stringify(stageBox)}`);
  assert.ok(timelineBox && timelineBox.height === 196, `手机时间轴高度应为 196：${JSON.stringify(timelineBox)}`);
  assert.ok(panelBox && panelBox.height >= 200, `底部手机面板应有足够高度：${JSON.stringify(panelBox)}`);
  assert.ok(Math.abs(panelBox.y + panelBox.height - 844) <= 1, '手机面板应贴底占满剩余高度');

  // 上传后默认停? 点击时间轴第 2 个片段（图片）选中并自动切到「片段」面板
  const secondsClip = clips.nth(1).locator('[role="button"]').first();
  await secondsClip.click({ position: { x: 20, y: 34 } });
  await page.waitForTimeout(180);
  assert.equal(await V('mobile-tab-clip').getAttribute('aria-selected'), 'true');
  await page.waitForSelector('[data-testid="clip-panel"]:visible');
  await waitText('clip-panel', 'photo-landscape.png');
  const imageDuration = V('image-duration-input');
  await imageDuration.fill('2');
  await imageDuration.press('Enter');
  await page.waitForTimeout(180);
  assert.equal(await summary(), '2 段 · 8.0 秒');
  log('✓ 手机端上传 2 段画面 + 1 首音乐；点击时间轴图片片段自动切到「片段」面板并改为 2 秒（总 8.0 秒）');
  await page.screenshot({ path: join(ARTIFACTS, 'mobile-clip.png') });

  // 字幕 tab
  await V('mobile-tab-subtitle').click();
  await page.waitForSelector('[data-testid="subtitle-panel"]:visible');
  await V('add-subtitle').click();
  await page.waitForSelector('[data-testid="subtitle-editor"]:visible');
  await V('subtitle-text').fill('手机端添加的字幕');
  await page.waitForTimeout(150);
  assert.equal(await V('subtitle-text').inputValue(), '手机端添加的字幕');
  assert.equal(await page.locator('[data-testid="timeline-subtitle"]').count(), 1);
  await page.screenshot({ path: join(ARTIFACTS, 'mobile-subtitle.png') });

  // 配乐 tab
  await V('mobile-tab-bgm').click();
  await page.waitForSelector('[data-testid="music-panel"]:visible');
  await V('music-option-0').click();
  await page.waitForTimeout(150);
  assert.equal(await page.locator('[data-testid="timeline-bgm"]').count(), 1);
  assert.equal(await V('bgm-volume').isVisible(), true);
  await V('bgm-volume').fill('0.35');
  await page.waitForTimeout(120);
  assert.ok((await page.locator('[data-testid="timeline-bgm"]').getAttribute('title')).includes('音量 35%'));
  await page.screenshot({ path: join(ARTIFACTS, 'mobile-bgm.png') });
  log('✓ 手机端字幕 tab、配乐 tab 可用：添加字幕、选配乐并调音量 35%');

  // 素材 tab 回看
  await V('mobile-tab-media').click();
  await page.waitForSelector('[data-testid="asset-list"]:visible');
  assert.equal(await all('asset-card').count(), 3);

  // 播放
  await V('play-toggle').click();
  await page.waitForFunction(() => document.querySelector('[data-testid="play-toggle"]')?.getAttribute('aria-label') === '暂停');
  const t0 = await page.locator('[data-testid="timeline-playhead"]').getAttribute('data-time');
  await sleep(800);
  const t1 = await page.locator('[data-testid="timeline-playhead"]').getAttribute('data-time');
  assert.ok(Number(t1) - Number(t0) > 0.3, `手机端播放应推进：${t0} → ${t1}`);
  await V('play-toggle').click();
  await page.waitForFunction(() => document.querySelector('[data-testid="play-toggle"]')?.getAttribute('aria-label') === '播放');

  // AI 弹窗手机布局
  await V('open-ai').click();
  await page.waitForSelector('[data-testid="ai-modal"]');
  const generateBox = await V('generate-plan').boundingBox();
  assert.ok(generateBox && generateBox.x >= 0 && generateBox.x + generateBox.width <= 390 && generateBox.y + generateBox.height <= 844, 'AI 底部按钮应在视口内');
  await page.screenshot({ path: join(ARTIFACTS, 'mobile-ai-form.png') });
  await V('close-ai').click();
  await page.waitForFunction(() => !document.querySelector('[data-testid="ai-modal"]'), null, { timeout: 5000 });

  // 导出弹窗手机布局
  await V('open-export').click();
  await page.waitForSelector('[data-testid="export-modal"]');
  const startBox = await V('start-export').boundingBox();
  assert.ok(startBox && startBox.x >= 0 && startBox.x + startBox.width <= 390 && startBox.y + startBox.height <= 844, '导出按钮应在视口内');
  await page.screenshot({ path: join(ARTIFACTS, 'mobile-export.png') });
  await V('close-export').click();
  await page.waitForFunction(() => !document.querySelector('[data-testid="export-modal"]'), null, { timeout: 5000 });

  // 再次检查整体
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
  await V('mobile-tab-clip').click();
  await page.waitForTimeout(150);
  await page.screenshot({ path: join(ARTIFACTS, 'mobile-final.png') });
  assert.deepEqual(diag.errors, [], `手机阶段出现浏览器错误：\n${diag.errors.join('\n')}`);
  await context.close();
  log('✓ 手机端 AI 表单与导出弹窗适配、播放控制与 tab 切换全部通过');
}

/* ---------------------------------- main ---------------------------------- */

async function main() {
  mkdirSync(ARTIFACTS, { recursive: true });
  for (const stale of ['manual-export.mp4', 'ai-export.mp4', 'failure.png']) {
    rmSync(join(ARTIFACTS, stale), { force: true });
  }
  for (const required of [
    'clip-a-blue.mp4',
    'clip-b-orange.mp4',
    'clip-c-silent.mp4',
    'photo-landscape.png',
    'photo-square.webp',
    'music-loop.mp3',
  ]) {
    if (!existsSync(fx(required))) throw new Error(`缺少测试素材 ${required}，请先运行 npm run fixtures`);
  }
  for (const binary of ['ffmpeg', 'ffprobe']) {
    const check = spawnSync(binary, ['-version'], { encoding: 'utf8' });
    if (check.status !== 0) throw new Error(`需要系统安装 ${binary} 用于生成本地测试素材校验成片`);
  }

  await ensureServer();
  log(`使用服务 ${BASE_URL}`);

  // 优先 Google Chrome：它内置 H.264/AAC 专有编解码器，能播放测试用的 MP4；
  // 部分 Linux 发行版 / CI 的 chromium 包不带 H.264，会导致视频素材无法导入。
  const executableCandidates = [
    process.env.CHROME_PATH,
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/opt/google/chrome/google-chrome',
    '/usr/local/bin/chromium-browser',
    '/usr/bin/chromium-browser',
    '/usr/bin/chromium',
    chromium.executablePath(),
  ].filter(Boolean);
  const executablePath = executableCandidates.find((candidate) => existsSync(candidate));
  if (!executablePath) {
    throw new Error('未找到 Chromium，请设置 CHROME_PATH 或执行 npx playwright-core install chromium');
  }
  log(`使用浏览器 ${executablePath}`);
  const browser = await chromium.launch({
    executablePath,
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--autoplay-policy=no-user-gesture-required'],
  });

  try {
    await testDesktopManual(browser);
    await testDesktopAi(browser);
    await testMobile(browser);
    log('全部端到端测试通过 ✅');
    log(`截图与成片保存在 ${ARTIFACTS}`);
  } catch (error) {
    if (activePage) {
      await activePage.screenshot({ path: join(ARTIFACTS, 'failure.png'), fullPage: false }).catch(() => undefined);
      log('已保存失败截图 e2e/artifacts/failure.png');
    }
    throw error;
  } finally {
    await browser.close().catch(() => undefined);
    if (serverProcess) {
      serverProcess.kill('SIGTERM');
      serverProcess = null;
    }
  }
}

main().catch((error) => {
  console.error('\n[e2e] 失败：', error);
  process.exitCode = 1;
});