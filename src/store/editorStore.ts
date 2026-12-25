import { create } from 'zustand';
import type {
  AspectRatio,
  BgmConfig,
  ExportQuality,
  InspectorTab,
  MediaAsset,
  MobilePanel,
  ProjectSnapshot,
  StoredMediaAsset,
  SubtitleCue,
  TimelineActionResult,
  VisualClip,
} from '../types/editor';
import { createId } from '../lib/id';
import { clamp } from '../lib/format';
import type { AiEditPlan } from '../ai/types';
import {
  MIN_CLIP_DURATION,
  MIN_SUBTITLE_DURATION,
  clipDuration,
  computeSplit,
  findClipAtTime,
  getClipSpans,
  moveItem,
  normalizeClipPatch,
  normalizeSubtitles,
  totalDuration,
} from '../lib/timeline';

export function defaultExportQuality(): ExportQuality {
  if (typeof window !== 'undefined' && window.innerWidth < 768) return '480p';
  return '720p';
}

export function storedAsset(asset: MediaAsset): StoredMediaAsset {
  const { url: _url, file: _file, ...rest } = asset;
  return rest;
}

export function createProjectSnapshot(
  state: Pick<
    EditorState,
    'projectId' | 'projectName' | 'createdAt' | 'updatedAt' | 'aspectRatio' | 'exportQuality' | 'assets' | 'clips' | 'subtitles' | 'bgm'
  >,
  updatedAt = Date.now(),
): ProjectSnapshot {
  return {
    schemaVersion: 1,
    id: state.projectId,
    name: state.projectName.trim() || '未命名项目',
    createdAt: state.createdAt,
    updatedAt,
    aspectRatio: state.aspectRatio,
    exportQuality: state.exportQuality,
    assets: state.assets.map(storedAsset),
    clips: state.clips,
    subtitles: state.subtitles,
    bgm: state.bgm,
  };
}

function newProjectIdentity() {
  const now = Date.now();
  return {
    projectId: createId('project'),
    projectName: '未命名项目',
    createdAt: now,
    updatedAt: now,
  };
}

function defaultSubtitleFontSize(aspectRatio: AspectRatio): number {
  return aspectRatio === '16:9' ? 54 : 52;
}

interface EditorState {
  projectId: string;
  projectName: string;
  createdAt: number;
  updatedAt: number;
  aspectRatio: AspectRatio;
  exportQuality: ExportQuality;
  assets: MediaAsset[];
  clips: VisualClip[];
  subtitles: SubtitleCue[];
  bgm: BgmConfig | null;
  selectedClipId: string | null;
  selectedSubtitleId: string | null;
  currentTime: number;
  isPlaying: boolean;
  seekVersion: number;
  hasUnsavedChanges: boolean;
  isBooting: boolean;
  isSaving: boolean;
  lastSavedAt: number | null;
  inspectorTab: InspectorTab;
  mobilePanel: MobilePanel;

  hydrateFromSnapshot: (snapshot: ProjectSnapshot, assets: MediaAsset[]) => void;
  resetToNewProject: () => void;
  setBooting: (value: boolean) => void;
  updateProjectName: (name: string) => void;
  setAspectRatio: (ratio: AspectRatio) => void;
  setExportQuality: (quality: ExportQuality) => void;
  markSaving: () => void;
  markSaved: (updatedAt: number) => void;
  markSaveFailed: () => void;

  addAsset: (asset: MediaAsset) => void;
  removeAsset: (assetId: string) => void;
  addClipFromAsset: (assetId: string) => TimelineActionResult;
  duplicateClip: (clipId: string) => void;
  deleteClip: (clipId?: string) => boolean;
  reorderClips: (from: number, to: number) => void;
  moveClipBy: (clipId: string, delta: number) => void;
  updateClip: (clipId: string, patch: Partial<Pick<VisualClip, 'trimStart' | 'trimEnd' | 'volume'>>) => void;
  splitAtPlayhead: () => TimelineActionResult;

  selectClip: (id: string | null, focusPanel?: boolean) => void;
  selectSubtitle: (id: string | null, focusPanel?: boolean) => void;
  setInspectorTab: (tab: InspectorTab) => void;
  setMobilePanel: (panel: MobilePanel) => void;

  seekTo: (time: number) => void;
  play: () => void;
  pause: () => void;
  togglePlay: () => void;
  finishPlayback: () => void;

  addSubtitle: (atTime?: number) => string | null;
  updateSubtitle: (id: string, patch: Partial<Omit<SubtitleCue, 'id'>>) => void;
  deleteSubtitle: (id: string) => void;
  setBgm: (assetId: string | null) => void;
  updateBgm: (patch: Partial<Pick<BgmConfig, 'volume' | 'loop'>>) => void;

  applyAiEditPlan: (plan: AiEditPlan) => TimelineActionResult;
}

const initialIdentity = newProjectIdentity();

export const useEditorStore = create<EditorState>((set, get) => ({
  ...initialIdentity,
  aspectRatio: '9:16',
  exportQuality: defaultExportQuality(),
  assets: [],
  clips: [],
  subtitles: [],
  bgm: null,
  selectedClipId: null,
  selectedSubtitleId: null,
  currentTime: 0,
  isPlaying: false,
  seekVersion: 0,
  hasUnsavedChanges: false,
  isBooting: true,
  isSaving: false,
  lastSavedAt: null,
  inspectorTab: 'clip',
  mobilePanel: 'media',

  hydrateFromSnapshot: (snapshot, assets) => {
    const duration = totalDuration(snapshot.clips);
    set({
      projectId: snapshot.id,
      projectName: snapshot.name || '未命名项目',
      createdAt: snapshot.createdAt || Date.now(),
      updatedAt: snapshot.updatedAt || Date.now(),
      aspectRatio: snapshot.aspectRatio || '9:16',
      exportQuality: snapshot.exportQuality || defaultExportQuality(),
      assets,
      clips: snapshot.clips,
      subtitles: normalizeSubtitles(snapshot.subtitles ?? [], duration),
      bgm: snapshot.bgm ?? null,
      selectedClipId: null,
      selectedSubtitleId: null,
      currentTime: 0,
      isPlaying: false,
      seekVersion: get().seekVersion + 1,
      hasUnsavedChanges: false,
      isSaving: false,
      lastSavedAt: snapshot.updatedAt || null,
      inspectorTab: 'clip',
      mobilePanel: 'media',
    });
  },

  resetToNewProject: () => {
    const identity = newProjectIdentity();
    set((state) => ({
      ...identity,
      aspectRatio: '9:16',
      exportQuality: defaultExportQuality(),
      assets: [],
      clips: [],
      subtitles: [],
      bgm: null,
      selectedClipId: null,
      selectedSubtitleId: null,
      currentTime: 0,
      isPlaying: false,
      seekVersion: state.seekVersion + 1,
      hasUnsavedChanges: false,
      isSaving: false,
      lastSavedAt: null,
      inspectorTab: 'clip',
      mobilePanel: 'media',
    }));
  },

  setBooting: (value) => set({ isBooting: value }),

  updateProjectName: (name) =>
    set((state) => ({
      projectName: name,
      hasUnsavedChanges: state.hasUnsavedChanges || name.trim() !== state.projectName.trim(),
    })),

  setAspectRatio: (ratio) =>
    set((state) => (state.aspectRatio === ratio ? state : { aspectRatio: ratio, hasUnsavedChanges: true })),

  setExportQuality: (quality) =>
    set((state) => (state.exportQuality === quality ? state : { exportQuality: quality, hasUnsavedChanges: true })),

  markSaving: () => set({ isSaving: true }),
  markSaved: (updatedAt) => set({ isSaving: false, hasUnsavedChanges: false, lastSavedAt: updatedAt, updatedAt }),
  markSaveFailed: () => set({ isSaving: false }),

  addAsset: (asset) => {
    set((state) => {
      if (state.assets.some((a) => a.id === asset.id)) return state;
      const assets = [...state.assets, asset];
      if (asset.kind === 'audio') {
        return { assets, hasUnsavedChanges: true };
      }
      const clip: VisualClip =
        asset.kind === 'video'
          ? {
              id: createId('clip'),
              assetId: asset.id,
              kind: 'video',
              name: asset.name,
              trimStart: 0,
              trimEnd: asset.duration,
              volume: 1,
            }
          : {
              id: createId('clip'),
              assetId: asset.id,
              kind: 'image',
              name: asset.name,
              trimStart: 0,
              trimEnd: 3,
              volume: 1,
            };
      return {
        assets,
        clips: [...state.clips, clip],
        selectedClipId: clip.id,
        selectedSubtitleId: null,
        inspectorTab: 'clip' as InspectorTab,
        hasUnsavedChanges: true,
      };
    });
  },

  removeAsset: (assetId) => {
    const target = get().assets.find((a) => a.id === assetId);
    if (!target) return;
    if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
      try {
        URL.revokeObjectURL(target.url);
      } catch {
        /* noop */
      }
    }
    set((state) => {
      const assets = state.assets.filter((a) => a.id !== assetId);
      const removedClipIds = new Set(state.clips.filter((c) => c.assetId === assetId).map((c) => c.id));
      const clips = state.clips.filter((c) => c.assetId !== assetId);
      const duration = totalDuration(clips);
      const subtitles = normalizeSubtitles(state.subtitles, duration);
      const bgm = state.bgm?.assetId === assetId ? null : state.bgm;
      const selectedClipId =
        state.selectedClipId && removedClipIds.has(state.selectedClipId) ? null : state.selectedClipId;
      const selectedSubtitleId =
        state.selectedSubtitleId && subtitles.some((s) => s.id === state.selectedSubtitleId)
          ? state.selectedSubtitleId
          : null;
      const currentTime = clamp(state.currentTime, 0, duration);
      return {
        assets,
        clips,
        subtitles,
        bgm,
        selectedClipId,
        selectedSubtitleId,
        currentTime,
        isPlaying: duration > 0 ? state.isPlaying : false,
        seekVersion: state.seekVersion + 1,
        hasUnsavedChanges: true,
      };
    });
  },

  addClipFromAsset: (assetId) => {
    const state = get();
    const asset = state.assets.find((a) => a.id === assetId);
    if (!asset) return { ok: false, message: '素材不存在' };
    if (asset.kind === 'audio') {
      get().setBgm(assetId);
      return { ok: true };
    }
    const clip: VisualClip =
      asset.kind === 'video'
        ? {
            id: createId('clip'),
            assetId,
            kind: 'video',
            name: asset.name,
            trimStart: 0,
            trimEnd: asset.duration,
            volume: 1,
          }
        : {
            id: createId('clip'),
            assetId,
            kind: 'image',
            name: asset.name,
            trimStart: 0,
            trimEnd: 3,
            volume: 1,
          };
    set({
      clips: [...state.clips, clip],
      selectedClipId: clip.id,
      selectedSubtitleId: null,
      inspectorTab: 'clip',
      hasUnsavedChanges: true,
    });
    return { ok: true };
  },

  duplicateClip: (clipId) => {
    set((state) => {
      const index = state.clips.findIndex((c) => c.id === clipId);
      if (index < 0) return state;
      const source = state.clips[index];
      const copy: VisualClip = { ...source, id: createId('clip') };
      const clips = state.clips.slice();
      clips.splice(index + 1, 0, copy);
      return {
        clips,
        selectedClipId: copy.id,
        selectedSubtitleId: null,
        inspectorTab: 'clip' as InspectorTab,
        seekVersion: state.seekVersion + 1,
        hasUnsavedChanges: true,
      };
    });
  },

  deleteClip: (clipId) => {
    const id = clipId ?? get().selectedClipId;
    if (!id) return false;
    let removed = false;
    set((state) => {
      const index = state.clips.findIndex((c) => c.id === id);
      if (index < 0) return state;
      removed = true;
      const clips = state.clips.filter((c) => c.id !== id);
      const duration = totalDuration(clips);
      const nextSelected =
        clips.length === 0 ? null : clips[Math.min(index, clips.length - 1)]?.id ?? null;
      const currentTime = clamp(state.currentTime, 0, duration);
      return {
        clips,
        subtitles: normalizeSubtitles(state.subtitles, duration),
        selectedClipId: nextSelected,
        currentTime,
        isPlaying: duration > 0 ? state.isPlaying : false,
        seekVersion: state.seekVersion + 1,
        inspectorTab: nextSelected ? ('clip' as InspectorTab) : state.inspectorTab,
        hasUnsavedChanges: true,
      };
    });
    return removed;
  },

  reorderClips: (from, to) => {
    set((state) => {
      if (from === to || from < 0 || from >= state.clips.length) return state;
      const clips = moveItem(state.clips, from, to);
      return {
        clips,
        seekVersion: state.seekVersion + 1,
        hasUnsavedChanges: true,
      };
    });
  },

  moveClipBy: (clipId, delta) => {
    const state = get();
    const index = state.clips.findIndex((c) => c.id === clipId);
    if (index < 0) return;
    const target = index + delta;
    if (target < 0 || target >= state.clips.length) return;
    state.reorderClips(index, target);
  },

  updateClip: (clipId, patch) => {
    set((state) => {
      const index = state.clips.findIndex((c) => c.id === clipId);
      if (index < 0) return state;
      const clip = state.clips[index];
      const asset = state.assets.find((a) => a.id === clip.assetId);
      const next = normalizeClipPatch(clip, asset, patch);
      if (
        Math.abs(next.trimStart - clip.trimStart) < 1e-6 &&
        Math.abs(next.trimEnd - clip.trimEnd) < 1e-6 &&
        Math.abs(next.volume - clip.volume) < 1e-6
      ) {
        return state;
      }
      const clips = state.clips.slice();
      clips[index] = next;
      const oldDuration = totalDuration(state.clips);
      const duration = totalDuration(clips);
      const currentTime = clamp(state.currentTime, 0, duration);
      const durationChanged = Math.abs(duration - oldDuration) > 1e-6;
      return {
        clips,
        subtitles: durationChanged ? normalizeSubtitles(state.subtitles, duration) : state.subtitles,
        currentTime,
        isPlaying: duration > 0 ? state.isPlaying : false,
        seekVersion: state.seekVersion + 1,
        hasUnsavedChanges: true,
      };
    });
  },

  splitAtPlayhead: () => {
    const state = get();
    const span = findClipAtTime(state.clips, state.currentTime);
    if (!span) return { ok: false, message: '时间轴上还没有画面片段' };
    const offset = state.currentTime - span.start;
    const result = computeSplit(span.clip, offset, createId('clip'));
    if (!result) {
      return { ok: false, message: `播放头需位于片段内部，且切分后每段不少于 ${MIN_CLIP_DURATION.toFixed(1)} 秒` };
    }
    const clips = state.clips.slice();
    clips.splice(span.index, 1, result.left, result.right);
    set({
      clips,
      selectedClipId: result.right.id,
      selectedSubtitleId: null,
      inspectorTab: 'clip',
      seekVersion: state.seekVersion + 1,
      hasUnsavedChanges: true,
    });
    return { ok: true };
  },

  selectClip: (id, focusPanel = true) => {
    if (!id) {
      set({ selectedClipId: null });
      return;
    }
    if (!get().clips.some((c) => c.id === id)) return;
    set((state) => ({
      selectedClipId: id,
      selectedSubtitleId: null,
      inspectorTab: 'clip',
      mobilePanel: focusPanel ? 'clip' : state.mobilePanel,
    }));
  },

  selectSubtitle: (id, focusPanel = true) => {
    if (!id) {
      set({ selectedSubtitleId: null });
      return;
    }
    if (!get().subtitles.some((s) => s.id === id)) return;
    set((state) => ({
      selectedSubtitleId: id,
      selectedClipId: null,
      inspectorTab: 'subtitle',
      mobilePanel: focusPanel ? 'subtitle' : state.mobilePanel,
    }));
  },

  setInspectorTab: (tab) => set({ inspectorTab: tab }),

  setMobilePanel: (panel) => {
    const map: Record<MobilePanel, InspectorTab> = {
      media: 'clip',
      clip: 'clip',
      subtitle: 'subtitle',
      bgm: 'bgm',
    };
    set({ mobilePanel: panel, inspectorTab: map[panel] });
  },

  seekTo: (time) => {
    set((state) => {
      const duration = totalDuration(state.clips);
      const nextTime = clamp(time, 0, duration);
      return {
        currentTime: nextTime,
        seekVersion: state.seekVersion + 1,
      };
    });
  },

  play: () => {
    const state = get();
    const duration = totalDuration(state.clips);
    if (duration <= 0) return;
    const atEnd = state.currentTime >= duration - 0.03;
    set({
      isPlaying: true,
      currentTime: atEnd ? 0 : state.currentTime,
      seekVersion: state.seekVersion + (atEnd ? 1 : 0),
    });
  },

  pause: () => set({ isPlaying: false }),

  togglePlay: () => {
    const state = get();
    if (state.isPlaying) state.pause();
    else state.play();
  },

  finishPlayback: () => {
    set((state) => {
      const duration = totalDuration(state.clips);
      return {
        currentTime: duration,
        isPlaying: false,
        seekVersion: state.seekVersion + 1,
      };
    });
  },

  addSubtitle: (atTime) => {
    const state = get();
    const duration = totalDuration(state.clips);
    if (duration < MIN_SUBTITLE_DURATION) return null;
    let start = clamp(atTime ?? state.currentTime, 0, duration);
    let end = Math.min(duration, start + 3);
    if (end - start < 0.5) {
      start = Math.max(0, duration - Math.min(3, duration));
      end = duration;
    }
    start = Math.round(start * 100) / 100;
    end = Math.round(end * 100) / 100;
    if (end - start < MIN_SUBTITLE_DURATION) start = Math.max(0, Math.round((end - MIN_SUBTITLE_DURATION) * 100) / 100);
    const cue: SubtitleCue = {
      id: createId('sub'),
      text: '新字幕',
      start,
      end,
      fontSize: defaultSubtitleFontSize(state.aspectRatio),
      color: '#ffffff',
      position: 'bottom',
    };
    set({
      subtitles: normalizeSubtitles([...state.subtitles, cue], duration),
      selectedSubtitleId: cue.id,
      selectedClipId: null,
      inspectorTab: 'subtitle',
      mobilePanel: 'subtitle',
      hasUnsavedChanges: true,
    });
    return cue.id;
  },

  updateSubtitle: (id, patch) => {
    set((state) => {
      const index = state.subtitles.findIndex((s) => s.id === id);
      if (index < 0) return state;
      const duration = totalDuration(state.clips);
      if (duration < MIN_SUBTITLE_DURATION) return state;
      const cue = state.subtitles[index];
      let start = clamp(patch.start ?? cue.start, 0, duration);
      let end = clamp(patch.end ?? cue.end, 0, duration);

      if (patch.start !== undefined && patch.end === undefined && end - start < MIN_SUBTITLE_DURATION) {
        start = Math.max(0, end - MIN_SUBTITLE_DURATION);
      }
      if (patch.end !== undefined && patch.start === undefined && end - start < MIN_SUBTITLE_DURATION) {
        end = Math.min(duration, start + MIN_SUBTITLE_DURATION);
        if (end - start < MIN_SUBTITLE_DURATION) start = Math.max(0, end - MIN_SUBTITLE_DURATION);
      }
      if (end - start < MIN_SUBTITLE_DURATION) {
        end = Math.min(duration, start + MIN_SUBTITLE_DURATION);
        if (end - start < MIN_SUBTITLE_DURATION) start = Math.max(0, end - MIN_SUBTITLE_DURATION);
      }
      const fontSize = clamp(patch.fontSize ?? cue.fontSize, 20, 140);
      const next: SubtitleCue = {
        ...cue,
        ...patch,
        start: Math.round(start * 100) / 100,
        end: Math.round(end * 100) / 100,
        fontSize,
      };
      const unchanged =
        next.text === cue.text &&
        next.start === cue.start &&
        next.end === cue.end &&
        next.fontSize === cue.fontSize &&
        next.color === cue.color &&
        next.position === cue.position;
      if (unchanged) return state;
      const subtitles = state.subtitles
        .map((item, i) => (i === index ? next : item))
        .sort((a, b) => a.start - b.start || a.end - b.end);
      return { subtitles, hasUnsavedChanges: true };
    });
  },

  deleteSubtitle: (id) => {
    set((state) => {
      if (!state.subtitles.some((s) => s.id === id)) return state;
      return {
        subtitles: state.subtitles.filter((s) => s.id !== id),
        selectedSubtitleId: state.selectedSubtitleId === id ? null : state.selectedSubtitleId,
        hasUnsavedChanges: true,
      };
    });
  },

  setBgm: (assetId) => {
    const state = get();
    if (assetId === null) {
      if (!state.bgm) return;
      set({ bgm: null, hasUnsavedChanges: true });
      return;
    }
    const asset = state.assets.find((a) => a.id === assetId);
    if (!asset || asset.kind !== 'audio') return;
    if (state.bgm?.assetId === assetId) {
      set({ inspectorTab: 'bgm', mobilePanel: 'bgm' });
      return;
    }
    set({
      bgm: { assetId, volume: 0.25, loop: true },
      inspectorTab: 'bgm',
      mobilePanel: 'bgm',
      hasUnsavedChanges: true,
    });
  },

  updateBgm: (patch) => {
    set((state) => {
      if (!state.bgm) return state;
      const next: BgmConfig = {
        ...state.bgm,
        volume: clamp(patch.volume ?? state.bgm.volume, 0, 1),
        loop: patch.loop ?? state.bgm.loop,
      };
      if (next.volume === state.bgm.volume && next.loop === state.bgm.loop) return state;
      return { bgm: next, hasUnsavedChanges: true };
    });
  },

  applyAiEditPlan: (plan) => {
    const state = get();
    const assetMap = new Map(state.assets.map((asset) => [asset.id, asset]));
    const clips: VisualClip[] = [];

    for (const shot of plan.shots) {
      if (!shot.enabled) continue;
      const asset = assetMap.get(shot.assetId);
      if (!asset || (asset.kind !== 'video' && asset.kind !== 'image')) {
        return { ok: false, message: '方案引用了不存在的画面素材，请重新生成方案' };
      }
      const sourceMax = asset.kind === 'video' ? asset.duration : 3600;
      const trimStart = asset.kind === 'image' ? 0 : clamp(shot.trimStart, 0, Math.max(0, sourceMax - MIN_CLIP_DURATION));
      const trimEnd = clamp(shot.trimEnd, trimStart, sourceMax);
      if (trimEnd - trimStart < MIN_CLIP_DURATION) {
        return { ok: false, message: `镜头「${asset.name}」的时长无效，请调整后再应用` };
      }
      clips.push({
        id: createId('clip'),
        assetId: asset.id,
        kind: asset.kind,
        name: asset.name,
        trimStart: Math.round(trimStart * 1000) / 1000,
        trimEnd: Math.round(trimEnd * 1000) / 1000,
        volume: 1,
      });
    }
    if (clips.length === 0) return { ok: false, message: '方案中没有已启用的镜头，请至少启用一个镜头' };

    let bgm: BgmConfig | null = null;
    if (plan.bgm) {
      const bgmAsset = assetMap.get(plan.bgm.assetId);
      if (!bgmAsset || bgmAsset.kind !== 'audio') {
        return { ok: false, message: '方案引用的配乐素材不存在，请重新选择配乐' };
      }
      bgm = { assetId: bgmAsset.id, volume: clamp(plan.bgm.volume, 0, 1), loop: plan.bgm.loop !== false };
    }

    const duration = totalDuration(clips);
    const fontSize = defaultSubtitleFontSize(plan.aspectRatio);
    const subtitles = normalizeSubtitles(
      plan.subtitles
        .filter((cue) => cue.text.trim().length > 0)
        .map((cue) => ({
          id: createId('sub'),
          text: cue.text.trim().slice(0, 160),
          start: cue.start,
          end: cue.end,
          fontSize,
          color: '#ffffff',
          position: 'bottom' as const,
        })),
      duration,
    );

    set({
      clips,
      subtitles,
      bgm,
      aspectRatio: plan.aspectRatio,
      selectedClipId: clips[0]?.id ?? null,
      selectedSubtitleId: null,
      currentTime: 0,
      isPlaying: false,
      seekVersion: state.seekVersion + 1,
      hasUnsavedChanges: true,
      inspectorTab: 'clip',
      mobilePanel: 'clip',
    });
    return { ok: true };
  },
}));

/** 时间轴跨度缓存友好选择器（直接读状态，不创建新数组）。 */
export function selectDuration(state: Pick<EditorState, 'clips'>): number {
  return totalDuration(state.clips);
}

export function getProjectDuration(): number {
  return totalDuration(useEditorStore.getState().clips);
}

export { getClipSpans, clipDuration };