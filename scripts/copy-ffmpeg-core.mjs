#!/usr/bin/env node
/**
 * Copies the single-threaded FFmpeg.wasm core into public/ffmpeg so the app
 * never depends on a third-party CDN at runtime. The files are intentionally
 * ignored by Git and are recreated by `npm install` (postinstall).
 */
import { copyFileSync, existsSync, mkdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const srcDir = join(root, 'node_modules', '@ffmpeg', 'core', 'dist', 'umd');
const dstDir = join(root, 'public', 'ffmpeg');
const files = ['ffmpeg-core.js', 'ffmpeg-core.wasm'];

if (!existsSync(srcDir)) {
  console.error('[prepare:ffmpeg] @ffmpeg/core is not installed yet. Run npm install first.');
  process.exit(1);
}

mkdirSync(dstDir, { recursive: true });
for (const file of files) {
  const from = join(srcDir, file);
  const to = join(dstDir, file);
  if (!existsSync(from)) {
    console.error(`[prepare:ffmpeg] missing ${from}`);
    process.exit(1);
  }
  copyFileSync(from, to);
  const mb = (statSync(to).size / 1024 / 1024).toFixed(1);
  console.log(`[prepare:ffmpeg] ${file} -> public/ffmpeg (${mb} MB)`);
}
console.log('[prepare:ffmpeg] ready. Self-hosted, no CDN needed.');