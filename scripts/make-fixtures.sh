#!/usr/bin/env bash
# 生成 E2E 测试用的小体积真实素材（需本机安装 ffmpeg）。
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$ROOT/tests/fixtures"
FFMPEG="${FFMPEG_BIN:-ffmpeg}"
FFPROBE="${FFPROBE_BIN:-ffprobe}"

if ! command -v "$FFMPEG" >/dev/null 2>&1; then
  echo "需要 ffmpeg 来生成测试素材" >&2
  exit 1
fi

mkdir -p "$OUT"

FONT=""
for candidate in \
  /usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc \
  /usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc \
  /usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf; do
  if [ -f "$candidate" ]; then FONT="$candidate"; break; fi
done

drawtext_filter() {
  local text="$1"
  local size="$2"
  if [ -n "$FONT" ]; then
    printf "drawtext=fontfile=%s:text='%s':fontcolor=white:fontsize=%s:x=(w-text_w)/2:y=(h-text_h)/2:box=1:boxcolor=black@0.35:boxborderw=18" "$FONT" "$text" "$size"
  else
    printf "drawtext=text='%s':fontcolor=white:fontsize=%s:x=(w-text_w)/2:y=(h-text_h)/2:box=1:boxcolor=black@0.35:boxborderw=18" "$text" "$size"
  fi
}

echo "→ 生成 A 素材（蓝色 6 秒，带 440Hz 音轨）"
"$FFMPEG" -hide_banner -loglevel error -y \
  -f lavfi -i "color=c=0x2563eb:s=640x360:r=24:d=6" \
  -f lavfi -i "sine=frequency=440:sample_rate=44100:duration=6" \
  -vf "$(drawtext_filter 'A · BLUE' 54),format=yuv420p" \
  -c:v libx264 -preset veryfast -crf 28 -pix_fmt yuv420p -c:a aac -b:a 96k -shortest \
  "$OUT/clip-a-blue.mp4"

echo "→ 生成 B 素材（橙色 7 秒，带 660Hz 音轨）"
"$FFMPEG" -hide_banner -loglevel error -y \
  -f lavfi -i "color=c=0xea580c:s=640x360:r=24:d=7" \
  -f lavfi -i "sine=frequency=660:sample_rate=44100:duration=7" \
  -vf "$(drawtext_filter 'B · ORANGE' 54),format=yuv420p" \
  -c:v libx264 -preset veryfast -crf 28 -pix_fmt yuv420p -c:a aac -b:a 96k -shortest \
  "$OUT/clip-b-orange.mp4"

echo "→ 生成 C 素材（绿色 4 秒，无音轨，验证静音补轨）"
"$FFMPEG" -hide_banner -loglevel error -y \
  -f lavfi -i "color=c=0x16a34a:s=640x360:r=24:d=4" \
  -vf "$(drawtext_filter 'C · GREEN' 54),format=yuv420p" \
  -c:v libx264 -preset veryfast -crf 28 -pix_fmt yuv420p -an \
  "$OUT/clip-c-silent.mp4"

echo "→ 生成图片素材（PNG 横图 + WebP 方图）"
"$FFMPEG" -hide_banner -loglevel error -y \
  -f lavfi -i "gradients=s=1280x720:c0=0x7c3aed:c1=0x06b6d4:r=1:d=1:n=2" \
  -vf "$(drawtext_filter 'PHOTO · PNG' 72),format=rgb24" -frames:v 1 \
  "$OUT/photo-landscape.png"

"$FFMPEG" -hide_banner -loglevel error -y \
  -f lavfi -i "color=c=0x0d9488:s=600x600:r=1:d=1" \
  -vf "$(drawtext_filter 'PHOTO · WEBP' 48),format=rgb24" -frames:v 1 -quality 82 \
  "$OUT/photo-square.webp"

echo "→ 生成背景音乐（MP3 5 秒，用于验证循环铺满）"
"$FFMPEG" -hide_banner -loglevel error -y \
  -f lavfi -i "sine=frequency=523.25:sample_rate=44100:duration=5" \
  -af "tremolo=f=4:d=0.5,afade=t=in:st=0:d=0.3,afade=t=out:st=4.6:d=0.4" \
  -c:a libmp3lame -b:a 128k \
  "$OUT/music-loop.mp3"

echo
echo "测试素材已生成：$OUT"
for f in "$OUT/clip-a-blue.mp4" "$OUT/clip-b-orange.mp4" "$OUT/clip-c-silent.mp4" "$OUT/music-loop.mp3"; do
  printf '  %-22s ' "$(basename "$f")"
  "$FFPROBE" -v error -show_entries format=duration -of default=noprint_wrappers=1:nokey=1 "$f"
done