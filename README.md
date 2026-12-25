# AI Cut Studio · 智能视频剪辑工作室

真正可运行的跨平台网页视频剪辑应用：**纯浏览器手动剪辑 + 可编辑、可替换的 AI 剪辑方案 + 浏览器内 FFmpeg MP4 导出**。支持电脑与手机浏览器，基于 React 19、TypeScript、Tailwind CSS、HTML5 Video 与 FFmpeg.wasm。

> **在线使用：<https://jdjjdushhshsh-sketch.github.io/ai-cut-studio/>**（GitHub Pages，首次打开后导出时需加载约 30 MB 的 FFmpeg 核心）

> 所有功能均在真实浏览器中验证：上传多段视频/图片/音乐 → 裁剪、分割、删除、拖动排序、配乐、字幕 → 导出 H.264/AAC MP4 并下载；AI 模式生成可编辑方案，确认后进入时间轴继续手动修改。

| 桌面剪辑器 | AI 方案编辑 | 手机端（390×844） |
| --- | --- | --- |
| ![桌面剪辑器](docs/screenshots/desktop-editor.png) | ![AI 方案编辑](docs/screenshots/ai-plan-editor.png) | ![手机端](docs/screenshots/mobile-editor.png) |

## 功能

### 手动剪辑（v0.1 已实现并可运行）

- **多素材上传**：一次选择/拖入多段视频、图片（PNG/JPG/WebP）和音乐（MP3/WAV/M4A 等），自动探测时长/分辨率/缩略图；视频与图片进入时间轴，音乐加入素材库。
- **预览播放**：HTML5 Video + 全局时钟 + DOM 字幕层 + HTMLAudio 预览，视频按裁剪入出点同步，图片按显示时长展示，比例切换实时生效。
- **时间轴**：视频/图片轨、字幕轨、配乐轨；标尺点击/拖动定位；片段可点选。
- **裁剪**：拖动片段两侧把手，或在右侧面板输入精确入出点、将入点/出点设为当前播放头；图片可直接设置显示时长（0.1–3600 秒）。
- **分割 / 删除 / 复制 / 前移后移**：播放头处分割，删除选中片段，复制或按钮调整顺序。
- **拖动排序**：拖片段右上角手柄跨片段排序，拖动中显示插入位置标线。
- **多段拼接**：时间轴顺序即成片顺序，导出通过 FFmpeg `concat` 滤镜真实拼接。
- **背景音乐**：选一首音乐设为配乐，调节音量 0–100%、开关循环；视频原声音量 0–200%。
- **字幕**：新增/编辑文本、起止时间、字号、颜色、顶部/中部/底部位置；时间轴字幕块可点选删除。
- **画面比例**：9:16、16:9、1:1，预览与导出同比例（导出分辨率 480p / 720p）。
- **导出 MP4**：浏览器内 FFmpeg.wasm 输出 H.264 + AAC、`yuv420p`、30fps、`faststart`；显示进度/阶段，可取消、失败重试、导出后在弹窗内预览并下载。
- **项目保存与重开**：项目快照与媒体 Blob 写入 IndexedDB；自动恢复上次项目，支持命名保存、项目管理器打开/复制/删除、新建项目；未保存离开提醒、`Ctrl/Cmd+S` 保存、空格播放暂停、`Delete/Backspace` 删除。
- **响应式**：桌面三栏 + 底部时间轴；手机视口预览 + 时间轴 + 素材/片段/字幕/配乐底部 Tab 面板。

### AI 自动剪辑（独立模式，方案可编辑、Provider 可替换）

1. 上传素材后点击顶部 **AI 自动剪辑**，填写：视频主题、目标时长、视频风格（生活 Vlog / 节奏卡点 / 电影感 / 教学讲解 / 旅行纪录）、镜头排列要求（短素材优先 / 上传顺序 / 长素材优先 / 交替排列）、字幕要求（无字幕 / 标题字幕 / 逐镜头主题字幕）、背景音乐与音量。
2. 生成**可编辑剪辑方案**：可切换画面比例、启停镜头、修改入出点/图片时长、上下移动/移除镜头；编辑字幕文案与起止时间、增删字幕、一键「适配到当前时长」；修改配乐曲目/音量/循环。方案面板明确显示 Provider 名称、生成说明与越界警告。
3. 点击 **应用到时间轴**（替换已有时间轴前弹出确认、素材库保留），之后可继续使用全部手动剪辑功能修改并导出。

**默认 Provider 是 `LocalRulesProvider`（本地规则方案 · 演示 Provider）**：

- 它只做确定性的本地规则计算（按风格/排列要求挑选素材、分配镜头时长、生成主题字幕与配乐音量），**不分析画面内容，不做语音识别，不调用任何大模型**；界面与方案说明中也如实标注“本地规则 · 非大模型分析”。
- 通过 `AiEditProvider` 接口可替换：设置 `VITE_AI_PROVIDER_URL` 后自动切换为 `HttpAiProvider`，将请求 POST 到 `{VITE_AI_PROVIDER_URL}/edit-plan`，返回的 `AiEditPlan` 仍会经过运行时校验并进入同一个方案编辑器。协议与接入建议见 [docs/AI_PROVIDER.md](docs/AI_PROVIDER.md)。仓库内没有可用的在线 AI 服务地址，真实远端 Provider 未联调。

## 快速开始

环境要求：**Node.js ≥ 22.12**、npm。

```bash
npm install          # postinstall 会从 @ffmpeg/core 复制 ESM 核心到 public/ffmpeg（已 gitignore）
npm run dev          # 开发服务器：http://localhost:5173
```

生产构建与预览：

```bash
npm run build        # tsc --noEmit && vite build → dist/
npm run preview      # 预览生产构建：http://localhost:4173
```

`dist/` 是纯静态站点（`base: './'`，无需 COOP/COEP 响应头），可直接托管到任意静态服务器；首次导出时浏览器会加载自托管的 FFmpeg 核心（约 30 MB，可被浏览器缓存）。

## 测试

```bash
npm run typecheck    # TypeScript 类型检查
npm test             # Vitest 单元测试（26 项：时间轴纯函数、AI 方案校验/Provider、FFmpeg 命令生成）
npm run build        # 生产构建（含 tsc）

npm run fixtures     # 生成测试夹具 tests/fixtures（需要系统 ffmpeg）
npm run test:e2e     # 真实 Chromium 端到端验收（约 90 秒，自动启动/复用 127.0.0.1:4173）
```

`npm run test:e2e`（`e2e/run.mjs`）覆盖并校验：

- **手动项目**：上传 3 视频 + 2 图片 + 1 音乐；比例切换；播放/暂停与空格；输入框裁剪、播放头入点裁剪、拖把手裁剪；分割、删除右半段；拖动排序与前移/后移；配乐 40% + 循环开关；新增/编辑/定位字幕与预览叠层同步；保存、刷新后自动恢复；项目库复制/新建/打开/删除；导出取消后重试。
- **成片验证**：下载 `manual-export.mp4` 后用系统 `ffprobe` + `ffmpeg` 抽帧检验 480×854、H.264/yuv420p/30fps、AAC 48kHz 立体声、7.00s；逐段取色确认 `[WebP, A, B, C, PNG]` 的拼接顺序与裁剪结果；字幕白色像素存在/消失；5.3s 后仍有配乐（验证 5s 音乐循环铺满 7s）。
- **AI 模式**：表单与 Provider 说明校验；生成 3 镜头 8.0s 方案；停用/恢复镜头触发越界字幕并适配；改镜头时长、字幕文案/起止、增删字幕；镜头上下移/移除并再次适配；配乐 45% + 循环 + 切 16:9；确认替换并保留素材库；应用后手动把首镜头改为 2s（总 4.0s）；导出 `ai-export.mp4` 并校验 854×480、字幕烧录位置与配乐电平。
- **手机视口**：390×844 触控仿真下无横向滚动、单屏布局；上传、片段/字幕/配乐/素材 Tab、播放、AI 表单与导出弹窗的按钮均在视口内。

脚本默认按 `CHROME_PATH` → Google Chrome → `/usr/local/bin/chromium-browser` → 系统 Chromium → `playwright-core` 自带 Chromium 的顺序查找浏览器；**推荐使用带 H.264/AAC 编解码器的 Google Chrome**（部分 Linux 发行版的 Chromium 不带 H.264，测试 MP4 会无法导入），并需要系统安装 `ffmpeg`、`ffprobe` 用于生成夹具与校验导出。产物写入 `e2e/artifacts/`（截图与两段成片，已 gitignore）。环境变量：`E2E_BASE_URL` 指定已启动的服务，`E2E_SKIP_EXPORT=1` 跳过导出（调试交互用）。

GitHub Actions 工作流 `.github/workflows/ci.yml` 在 push / PR 时执行：安装依赖 → 类型检查 → 单元测试 → 构建 → 生成夹具 → 安装 Chromium → 完整 E2E → 上传截图/成片产物。

## 技术栈与架构

| 层 | 实现 |
| --- | --- |
| UI | React 19 + TypeScript 5.9 + Tailwind CSS 3 + lucide-react |
| 构建 | Vite 8，静态单页 |
| 状态 | Zustand 5（单一 `editorStore`，编辑动作与纯函数分离） |
| 预览 | HTML5 `<video>` / `<audio>` / `<img>` + `requestAnimationFrame` 全局时钟 + DOM 字幕 |
| 导出 | `@ffmpeg/ffmpeg` 0.12 + 自托管 `@ffmpeg/core` 0.12（单线程，ESM Worker）；单条 `filter_complex` 完成裁剪/缩放/拼接/字幕 overlay/配乐混音；字幕用浏览器 Canvas 绘制透明 PNG |
| 存储 | IndexedDB（项目快照 + 媒体 Blob），localStorage 记录上次项目 ID |
| AI | `AiEditProvider` 接口：`LocalRulesProvider`（默认，规则） / `HttpAiProvider`（环境变量启用） |
| 测试 | Vitest + Playwright Core（真实 Chromium） |

```text
src/
├─ types/editor.ts           素材、片段、字幕、配乐、项目快照
├─ lib/                      纯函数：时间轴计算、媒体探测、IndexedDB、项目动作、格式化
├─ store/                    editorStore（编辑/播放/保存）、toastStore
├─ hooks/                    useElementSize、usePlaybackClock
├─ components/               TopBar、MediaPanel、PreviewStage、TransportBar、Timeline、Inspector、
│                            ProjectsModal、ExportModal、AiEditModal、NumericInput、Toaster
├─ render/                   RenderBackend 接口、commandBuilder（纯函数）、subtitleCanvas、
│                            browserFfmpegBackend、job 取消/进度、dimensions
├─ ai/                       types、catalog、planUtils（校验/清洗/适配）、localRulesProvider、
│                            httpProvider、index（Provider 工厂）
├─ App.tsx / main.tsx
scripts/                     copy-ffmpeg-core.mjs（复制 ESM 核心）、make-fixtures.sh
tests/                       Vitest 单元测试 + 生成夹具
e2e/run.mjs                  完整浏览器端到端验收
docs/                        架构、AI Provider、服务器渲染协议
```

更详细的数据模型、时间轴算法与渲染流程见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)；服务器渲染协议见 [docs/RENDER_SERVER_API.md](docs/RENDER_SERVER_API.md)。

### 为手机性能与服务器渲染预留

- 预览走浏览器原生硬件解码（HTML5 Video/Audio），不做 Canvas 逐帧预览。
- 导出在浏览器内用单线程 FFmpeg.wasm（兼容无 `SharedArrayBuffer` 的静态托管）；手机端默认 480p 档，720p 留给性能更好的设备。
- 渲染层抽象为 `RenderBackend` 接口（`renderJob` / 进度 / 取消）；`RenderJob` 只包含稳定的 `assetId` 与源时间，不依赖 object URL。后续接入服务端渲染时实现同一接口即可，无需改编辑器数据模型；**服务端实现本身不在本仓库内**。

## 真实边界与已知限制

- **AI 默认不是真实大模型分析**：`LocalRulesProvider` 为可解释的本地规则（不读画面、不做语音识别）；`HttpAiProvider` 只是已写好的协议客户端，仓库没有配套在线服务，未与真实模型联调。
- **浏览器导出性能**：FFmpeg.wasm 单线程受 CPU 与内存限制，长视频/大量 720p 素材导出较慢，移动端建议使用 480p 与较短素材；超长/4K/批量渲染应走预留的服务器 `RenderBackend`。
- **存储是本地优先**：项目与媒体保存在当前浏览器 IndexedDB，不上传云端；清理站点数据、无痕窗口或换浏览器/设备后不可见。
- **移动端验证范围**：手机布局与触控交互在 Chromium 390×844 触控仿真下完成端到端验证，未在 iOS Safari / Android 真机做专项测试；横屏矮屏手机未专门适配；手机端真实导出未做真机耗时测量。
- **字幕样式**：导出时用浏览器 Canvas 与系统字体栅格化为透明 PNG 叠加，因此不同系统字体的字形/字宽可能略有差异；不支持逐字动画或高级 ASS 特效；字幕文本按画幅宽度自动换行，并带半透明圆角底衬，保证在复杂画面上可读。
- **画面适配**：图片/视频按比例 `contain` 放入目标画幅，比例不一致时留黑边（已用 16:9 画幅中的方形 WebP 验证）。
- **测试环境**：E2E 在 Linux + 系统 Chromium（headless）下运行；`tests/fixtures/` 为 `scripts/make-fixtures.sh` 生成的合成素材（纯色/渐变画面 + 正弦音）。

## 推送到 GitHub

本仓库使用 Git 管理并保留分阶段提交。若尚未关联远程（例如本机未登录 GitHub），登录后执行：

```bash
gh auth login
gh repo create ai-cut-studio --public --source . --push
# 或者手动添加远程：
# git remote add origin git@github.com:<你的账号>/ai-cut-studio.git
# git push -u origin main
```

首次 push 后，`.github/workflows/ci.yml` 会自动在 GitHub Actions 上重新跑类型检查、单元测试、构建与完整 E2E。

## 许可

[MIT](LICENSE) © 2026 AI Cut Studio contributors