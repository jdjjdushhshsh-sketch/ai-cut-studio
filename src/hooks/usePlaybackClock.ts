import { useEffect } from 'react';
import { totalDuration } from '../lib/timeline';
import { useEditorStore } from '../store/editorStore';

/**
 * 全局播放时钟：只在播放时以 requestAnimationFrame 推进，视频本身由
 * PreviewStage 同步。任何 seek / 裁剪都会增加 seekVersion，从而重设时钟锚点。
 */
export function usePlaybackClock(): void {
  const isPlaying = useEditorStore((s) => s.isPlaying);
  const seekVersion = useEditorStore((s) => s.seekVersion);

  useEffect(() => {
    if (!isPlaying) return;
    const store = useEditorStore.getState();
    const duration = totalDuration(store.clips);
    if (duration <= 0) {
      useEditorStore.setState({ isPlaying: false });
      return;
    }
    const anchorTime = Math.min(store.currentTime, duration);
    const anchorPerf = performance.now();
    let raf = 0;

    const tick = () => {
      const state = useEditorStore.getState();
      if (!state.isPlaying) return;
      const currentDuration = totalDuration(state.clips);
      if (currentDuration <= 0) {
        state.pause();
        return;
      }
      const next = anchorTime + (performance.now() - anchorPerf) / 1000;
      if (next >= currentDuration) {
        state.finishPlayback();
        return;
      }
      useEditorStore.setState({ currentTime: next });
      raf = requestAnimationFrame(tick);
    };

    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [isPlaying, seekVersion]);
}