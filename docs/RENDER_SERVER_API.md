# 服务器渲染接口（预留）

浏览器单线程 FFmpeg.wasm 足以支持短片和普通手机素材；长视频、4K 转码或批量渲染可把同一个 `RenderJob` 发到服务器。编辑器只依赖 `RenderBackend` 接口，替换后端不会改变项目数据模型。

## 请求

`POST {RENDER_SERVER_URL}/render`，`multipart/form-data`：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `manifest` | JSON 字符串 | `RenderJob`：分辨率、比例、片段（assetId/入出点/音量）、字幕、配乐、画质档位 |
| `asset:<assetId>` | 文件 | 每个被引用的原始素材一次 |
| `bgm` | 文件 | 配乐素材（可与 `asset:<id>` 复用） |

`manifest` 不含任何 object URL，只有稳定的 `assetId` 与源时间。

## 响应

- 成功：`200 application/json` `{ "jobId": "...", "status": "done", "downloadUrl": "https://..." }`，或直接返回 `video/mp4` 二进制。
- 异步：`202 { "jobId": "..." }`，客户端轮询 `GET /jobs/:jobId` 获取 `queued | rendering | done | failed`。
- 失败：`4xx/5xx { "error": "可读的错误信息" }`。

## 约定

- 服务器必须对上传文件做大小/时长/类型限制并用任务隔离运行 FFmpeg。
- 输出参数与浏览器实现保持一致：H.264 + AAC、`yuv420p`、30fps、`faststart`。
- 进度事件字段：`{ "phase": "rendering", "progress": 0.42 }`（WebSocket/SSE 均可）。
- 浏览器端通过 `RenderBackend.cancel(jobId)` 调用 `DELETE /jobs/:jobId` 取消任务。