# AI Provider 接入说明

默认 Provider 是 `localRulesProvider`，只运行可解释的本地规则。它不会分析视频画面、不会做语音识别，也不会把规则结果伪装成大模型输出。

## 切换为真实服务

在构建环境设置：

```bash
VITE_AI_PROVIDER_URL=https://your-api.example.com
```

`src/ai/httpProvider.ts` 会向 `{VITE_AI_PROVIDER_URL}/edit-plan` 发送 `POST application/json`：

```json
{
  "request": {
    "topic": "周末露营",
    "targetDuration": 30,
    "style": "vlog",
    "shotOrdering": "upload",
    "subtitleMode": "title",
    "bgmAssetId": "asset-id-or-null",
    "bgmVolume": 0.25
  },
  "context": {
    "aspectRatio": "9:16",
    "visualAssets": [
      { "id": "a1", "name": "IMG_0001.MP4", "kind": "video", "duration": 18.2 }
    ],
    "audioAssets": [
      { "id": "b1", "name": "music.mp3", "kind": "audio", "duration": 95 }
    ]
  }
}
```

服务需返回 `AiEditPlan`（见 `src/ai/types.ts`）。客户端会进行运行时校验：引用的素材必须存在、时间区间必须有效、时长必须大于 0；校验失败会向用户显示错误，不会应用半成品。

## 真实 AI 能力建议分工

- 画面理解 / 高光检测：返回每个镜头的源入出点与理由。
- 语音识别：生成真实字幕，时间戳对齐源素材；由于时间轴会重排，建议返回“基于源素材时间”的字幕并让服务端或客户端完成时间映射。
- 音乐推荐：只从用户已上传曲目中选择，避免版权与跨域问题。
- 任何 AI 结果都进入方案编辑器，由用户确认后才替换时间轴。