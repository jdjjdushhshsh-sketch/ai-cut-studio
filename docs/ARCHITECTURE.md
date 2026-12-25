# AI Cut Studio 技术方案

> 版本：v0.1 · 2026-12-25  
> 目标：在电脑与手机浏览器中提供真正可运行的手动剪辑器，并在其上叠加“可编辑、可替换”的 AI 剪辑方案层。

## 1. 现有代码检查结论

- 检查时本机 `gh auth status` 未登录，环境变量 `GITHUB_TOKEN` / `GH_TOKEN` 不存在，无法列出或创建账号下的仓库。
- 通过 GitHub 公开搜索发现同名项目 [`TSrain/ai-cut-studio`](https://github.com/TSrain/ai-cut-studio)，Apache-2.0 许可。该项目定位为面向 macOS 口播剪辑的本地优先工作流，依赖 Node + Python + FFmpeg/Remotion，渲染走 Remotion，不是本任务要求的“React + Tailwind + 纯浏览器 + HTML5 Video + FFmpeg.wasm + 移动端优先”形态。
- 另外的同名仓库为安装包分发、官网或私有源码，没有可复用的浏览器端剪辑模块。
- 结论：**独立实现**，不复制第三方代码；本地 Git 从第一阶段起持续提交。待用户完成 GitHub 登录后可直接推送。

## 2. 技术选型

| 层 | 选型 | 理由 |
| --- | --- | --- |
| UI | React 19 + TypeScript 5.9 + Tailwind CSS 3 | 类型安全、响应式快速迭代 |
| 构建 | Vite 8 | 轻量、静态部署友好，`base: './'` 可部署到子路径 |
| 状态 | Zustand 5 | 单 Store、动作内聚，时间轴修改可单测 |
| 预览 | HTML5 Video + Audio + DOM 字幕层 | 移动端硬件解码，内存占用低 |
| 导出 | `@ffmpeg/ffmpeg` 0.12 + 自托管 `@ffmpeg/core` 单线程核心 | 纯前端产出真正 MP4；不依赖 CDN 和跨源隔离响应头 |
| 存储 | IndexedDB | 项目快照与媒体 Blob 均保存在浏览器本地，可离线重新打开 |
| 单元测试 | Vitest | 与 Vite 共用配置 |
| 端到端测试 | Playwright Core + 系统 Chromium | 真实上传、编辑、导出、下载并校验 MP4 |

### 为什么选单线程 FFmpeg.wasm

- 多线程核心依赖 `SharedArrayBuffer`，静态托管（如 GitHub Pages）默认没有 COOP/COEP 响应头，会直接不可用。
- 单线程核心在任何支持 WebAssembly 的现代浏览器中都能运行，牺牲速度换取部署确定性。
- 手机端默认使用 480p 导出档位，720p 留给性能更好的设备；更复杂的渲染通过渲染后端接口交给服务器，见第 7 节。

## 3. 项目结构

```text
ai-cut-studio/
├─ docs/ARCHITECTURE.md          # 本文档
├─ docs/RENDER_SERVER_API.md     # 预留的服务器渲染协议
├─ public/
│  ├─ favicon.svg
│  └─ ffmpeg/                    # npm install 时从 @ffmpeg/core 复制，不入 Git
├─ scripts/
│  ├─ copy-ffmpeg-core.mjs
│  └─ make-fixtures.sh           # 生成测试用视频/图片/音乐
├─ src/
│  ├─ types/editor.ts            # 素材、片段、字幕、配乐、项目快照
│  ├─ lib/
│  │  ├─ timeline.ts             # 纯函数：总时长、时间映射、分割/裁剪计算
│  │  ├─ media.ts                # 媒体探测、缩略图、对象 URL
│  │  ├─ storage.ts              # IndexedDB 项目与媒体仓库
│  │  └─ format.ts               # 时间/字节/文件名格式化
│  ├─ store/
│  │  ├─ editorStore.ts          # 编辑动作与播放时钟
│  │  └─ toastStore.ts
│  ├─ ai/
│  │  ├─ types.ts                # AiEditProvider / 请求 / 方案类型
│  │  ├─ localRulesProvider.ts   # 默认 Provider：确定性的本地规则方案
│  │  ├─ httpProvider.ts         # 可选：把请求转给真实模型服务
│  │  └─ index.ts                # Provider 工厂（按环境变量切换）
│  ├─ render/
│  │  ├─ types.ts                # RenderJob / RenderBackend
│  │  ├─ commandBuilder.ts       # 纯函数：项目 -> FFmpeg 参数
│  │  ├─ subtitleCanvas.ts       # 字幕 -> 透明 PNG（使用浏览器字体）
│  │  ├─ browserFfmpegBackend.ts # 实际执行 FFmpeg.wasm
│  │  └─ index.ts
│  ├─ hooks/
│  │  └─ useElementSize.ts
│  ├─ components/                # TopBar / MediaPanel / PreviewStage / Timeline / Inspector / 弹窗
│  ├─ App.tsx
│  └─ main.tsx
├─ tests/                        # Vitest 单元测试
└─ e2e/                          # 浏览器端到端测试与产物
```

## 4. 数据模型

```ts
type AspectRatio = '9:16' | '16:9' | '1:1';

interface MediaAsset {
  id: string;
  kind: 'video' | 'image' | 'audio';
  name: string; mime: string; size: number;
  duration: number;              // 视频/音频真实时长；图片为 0
  width?: number; height?: number;
  thumbnail?: string;            // 视频取帧 / 图片缩略图（data URL）
  url: string;                   // 运行时 object URL，不持久化
  file?: File;                   // 运行时原始文件，不持久化
}

interface VisualClip {
  id: string; assetId: string;
  kind: 'video' | 'image';
  name: string;
  trimStart: number;             // 源素材入点（秒）；图片恒为 0
  trimEnd: number;               // 源素材出点（秒）；图片表示显示时长
  volume: number;                // 原声音量倍率 0–2
}

interface SubtitleCue {
  id: string; text: string;
  start: number; end: number;    // 时间轴绝对时间
  fontSize: number;              // 以设计宽度为基准的字号（px）
  color: string;                 // 预设色值
  position: 'top' | 'middle' | 'bottom';
}

interface BgmConfig {
  assetId: string; volume: number; loop: boolean;
}
```

- 时间轴时长 = 所有 `VisualClip` 的 `trimEnd - trimStart` 之和；配乐按时间轴对齐，循环时由 FFmpeg `-stream_loop -1` 延展。
- 所有编辑均为**非破坏式**：只修改入出点和排列，不改原始文件。
- AI 方案使用独立的数据结构，确认后才映射为上述 `VisualClip` / `SubtitleCue` / `BgmConfig`。

## 5. 手动剪辑能力与测试点

| 能力 | 实现方式 | 验证 |
| --- | --- | --- |
| 多视频、图片、音乐上传 | 文件选择 + 拖放；`<video>/<audio>/<img>` 读取元数据；视频取帧生成缩略图 | E2E 上传 |
| 预览 | 按时间轴激活当前片段；视频/图片/字幕层/配乐同步；全局时钟用 `requestAnimationFrame` | E2E 播放/暂停与空格 |
| 时间轴 | 标尺、字幕/画面/配乐三轨、可横向滚动、播放头点击/拖动 | E2E 点击定位与拖拽裁剪 |
| 裁剪 | 选中片段两侧把手拖动；右侧面板数字入出点；“以播放头为入/出点” | 单元 + E2E |
| 分割 | 播放头处切为两段，保持源时间连续 | 单元 + E2E |
| 删除、复制 | 删除选中片段；复制为相邻片段 | 单元 + E2E |
| 拖动排序 | 片段右上抓手 Pointer Events 拖拽，实时显示插入线；另有前移/后移按钮 | 单元 + E2E |
| 多段拼接 | 时间轴片段顺序即输出顺序，FFmpeg `concat` 滤镜 | E2E 导出校验 |
| 配乐与音量 | 单轨 BGM、循环开关、音量 0–100%；原声音量 0–200% | 单元 + E2E |
| 字幕 | 新增/编辑文本、起止时间、字号、颜色、位置；时间轴字幕块可点选 | 单元 + E2E |
| 画面比例 | 9:16 / 16:9 / 1:1；实时切换预览，导出使用对应分辨率 | 单元 + E2E |
| 导出 MP4 | 720p/480p；H.264 + AAC；进度、日志、取消、结果预览与下载 | E2E + ffprobe |
| 项目保存/重开 | IndexedDB 保存项目快照与媒体 Blob；启动恢复上次项目；项目管理器打开/复制/删除 | E2E 刷新后校验 |

## 6. 导出流水线

1. 冻结当前项目快照（素材、片段顺序、裁剪、字幕、配乐、比例、档位）。
2. 懒加载 FFmpeg.wasm（首次约 30 MB 核心文件，自托管）。
3. 写入唯一素材文件；用 `ffmpeg -i` 日志探测每个视频是否带音轨（避免对无声视频引用 `[i:a]` 导致失败）。
4. 在浏览器 Canvas 上把每条字幕绘制为与输出同尺寸的透明 PNG，中文排版使用系统字体，不依赖 FFmpeg 内的字体/ASS 支持。
5. 生成 `filter_complex`：
   - 每个画面片段：`trim → setpts → fps=30 → scale（保持比例）→ pad（黑边）→ setsar → yuv420p`；
   - 每个片段音频：有音轨则 `atrim → volume`，无音轨则 `anullsrc` 补静音，保证 `concat` 的音视频段数一致；
   - `concat=n=N:v=1:a=1` 完成拼接；
   - 每条字幕：`overlay=0:0:enable='between(t,start,end)'`；
   - 配乐：循环输入 → `aresample` → `volume` → `amix=duration=first:normalize=0`。
6. 输出：`libx264 + aac + yuv420p + faststart`，时长由时间轴总和锁定。
7. 读取 `output.mp4` 生成 Blob 下载链接，清理 FFmpeg 虚拟文件系统。

> 预览层与导出层都基于同一份项目数据，但预览是“实时低延迟优先”，导出是“帧精确优先”。E2E 会用 ffprobe 校验导出容器、分辨率、时长与音视频流，并抽帧确认画面非空。

## 7. 移动端与服务器渲染预留

- 手机布局：顶部精简栏 → 预览 → 播放控制 → 时间轴 → 底部标签面板（素材/片段/字幕/配乐）；桌面为三栏 + 底部时间轴。
- 移动端不使用 Canvas 实时合成视频，避免软解与高内存；预览直接使用 `<video>` 硬件解码。
- 手机导出默认 480p，720p 可选；提示长视频建议在电脑端处理。导出中可取消，释放 WASM 实例。
- `RenderBackend` 接口与 `RenderJob` 数据契约独立于编辑器。浏览器实现为 `BrowserFfmpegBackend`；后续接入服务器时，只需实现同一接口并上传 `RenderJob`，编辑器与 UI 不需要改数据结构。协议草案见 `docs/RENDER_SERVER_API.md`。

## 8. AI 自动剪辑设计

- `AiEditProvider.generatePlan(request, context)` 是唯一入口。默认 `LocalRulesProvider`，**明确标注为本地规则方案**：不分析画面内容、不做语音识别、不假装调用大模型。
- 输入字段：主题、目标时长、风格、镜头排列、字幕要求、配乐要求（可选曲目与音量）。
- 规则 Provider 真实完成：按目标时长与风格镜头节奏计算镜头数与每镜时长；从上传的视频/图片中选取源区间；按选择规则排序；生成可编辑的主题字幕草稿和开场/结尾标题；绑定已上传配乐并设置建议音量；给出可解释的镜头理由与提示。
- 方案编辑器允许：启用/停用镜头、修改源入出点、上下移动、删除/添加字幕并改文案与时间、更换配乐/音量、切换比例；总时长实时重算。
- 点击“应用到时间轴”才替换画面片段/字幕/配乐，素材库保留；应用后所有内容仍是普通手动时间轴对象，可继续裁剪、分割、排序。
- 若设置 `VITE_AI_PROVIDER_URL`，工厂切换到 `HttpAiProvider`，POST 同一请求结构到用户自己的服务；服务不可用或返回不合法时明确报错，不静默伪装成功。真实 Provider 可接入语音识别、画面理解与音乐推荐，协议见 `docs/AI_PROVIDER.md`。

## 9. 存储设计

- IndexedDB 数据库 `ai-cut-studio`：
  - `projects`：项目快照（不含 Blob / object URL）；
  - `media`：`id -> { file }`，跨项目复用；
  - `kv`：`lastProjectId`。
- 素材上传时立即写入 `media`；保存项目时写入快照与 `lastProjectId`。
- 重开项目时为每个素材创建新的 object URL；缩略图以 data URL 持久化，刷新后仍可显示。
- 不做跨设备云同步；清空浏览器站点数据会删除本地项目，README 中明确说明。

## 10. 阶段与提交

1. `docs: architecture and project scaffold`：结构、技术方案、配置。
2. `feat: manual editor core`：数据层、上传、预览、时间轴、裁剪/分割/删除/拖拽/字幕/配乐/比例。
3. `feat: ffmpeg export and project persistence`：真实 MP4 导出、IndexedDB 保存/重开、E2E 实测。
4. `feat: editable AI edit plans`：Provider 接口、本地规则生成、方案编辑器、应用到时间轴。
5. `test: end-to-end verification and release docs`：测试、截图、README、部署工作流。