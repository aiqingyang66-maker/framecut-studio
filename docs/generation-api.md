# FrameCut Generation API v1

生成服务默认关闭。通过 **设置 → 生成接入** 输入兼容服务基址并启用，再到 **素材库 → AI 生成** 查询服务能力。FrameCut 只显示服务声明支持的操作。服务方负责对接实际模型、检查账户权限与额度，并处理生成任务及参考文件。远程基址使用 HTTPS，本机的 `localhost`、`127.0.0.1` 或 `[::1]` 可使用 HTTP。可选的密钥以 `Authorization: Bearer <key>` 发送给同一基址的各个接口，基址改变时清除旧密钥。FrameCut 使用系统加密存储密钥。

## 请求

以下路径相对于基址。例如基址为 `https://example.com/framecut/v1/`，能力路径为 `https://example.com/framecut/v1/capabilities`。接口返回 2xx 表示成功。FrameCut 拒绝重定向。JSON 状态响应上限为 64 KiB。

| 请求 | 成功响应 |
| --- | --- |
| `GET capabilities` | JSON `{"version":1,"operations":["tts","image-edit"]}`，仅列出当前账户可提交的操作 |
| `PUT jobs/{id}` | 提交 JSON 任务，返回任务状态。客户端生成 UUID，服务须在同一账户下按此 ID 幂等处理相同提交，避免重复计费 |
| `GET jobs/{id}` | 返回当前任务状态，客户端约每 1.2 秒查询 |
| `DELETE jobs/{id}` | 返回取消后的权威状态，仅可返回 `cancelled`、`succeeded` 或 `failed`。如果取消先抵达，服务须保留该 ID 的取消状态并禁止随后到达的同 ID 提交启动 |
| `GET jobs/{id}/result` | 成功任务的文件二进制内容，设置其真实 `Content-Type`。外部 CDN 或对象存储由服务方读取后返回 |

`PUT jobs/{id}` 提交示例（`data` 应替换为完整文件的 Base64 数据）：

```json
{
  "operation": "image-edit",
  "prompt": "替换背景为纯白",
  "inputs": [{"kind": "image", "mimeType": "image/png", "data": "<base64>"}]
}
```

状态对象形如 `{"status":"running","progress":0.4}`。`status` 可取 `queued`、`running`、`succeeded`、`failed` 或 `cancelled`。`progress` 可省略，范围 0–1。服务可将详细失败信息写入服务日志。FrameCut 最多等候 30 分钟，并会在用户取消或任务状态查询失败时尝试取消服务端任务。如果服务无法确认，FrameCut 会报告取消状态未知。完成或取消后的服务端数据保留策略由服务方设置。

## 操作与媒体

| operation | prompt | 必须提供的输入 | 结果 |
| --- | --- | --- | --- |
| `video` | 视频描述 | 无 | MP4 |
| `image` | 图像描述 | 无 | PNG 或 JPEG |
| `image-edit` | 编辑要求 | `image` | PNG 或 JPEG |
| `tts` | 朗读文本 | 无 | WAV 或 MP3 |
| `voice-clone` | 朗读文本 | `audio` | WAV 或 MP3 |
| `music` | 音乐描述 | 无 | WAV 或 MP3 |
| `sound-effects` | 音效描述 | 无 | WAV 或 MP3 |
| `avatar` | 表情或动作要求（可空） | `image`、`audio` | MP4 |
| `lip-sync` | 同步要求（可空） | `video`、`audio` | MP4 |
| `3d` | 模型描述 | 无 | GLB 2.0 |

`prompt` 最多 8000 字符。无参考素材时提交空 `inputs` 数组。参考文件由用户在系统对话框中选择，编码前合计最多 12 MiB。生成请求仅发送文本和选择的文件内容。

| 媒体 | MIME |
| --- | --- |
| MP4（返回结果使用 H.264、yuv420p 和可选 AAC） | `video/mp4` |
| PNG | `image/png` |
| JPEG | `image/jpeg` |
| WAV（RIFF） | `audio/wav` |
| MP3 | `audio/mpeg` |
| GLB | `model/gltf-binary` |

结果文件上限 250 MiB。FrameCut 将 MP4 导入素材库，将图片转为 4 秒静帧视频，将音频转为带声音的黑屏视频。这些素材可加入主轨。音频结果目前通过视频主轨剪辑。原始文件可在生成窗口保存。GLB 以原始文件保存供其他工具打开。

## 验证

`npm.cmd test` 用本地 HTTP 夹具验证十项操作的请求、轮询和下载，并用 FFmpeg 验证视频、静帧、音频和选中片段的处理。它还验证取消请求得到服务确认，以及 Gemini 原生视频请求的数据结构。独立供应商的模型效果、鉴权、额度和远程任务能力需要部署服务后实测。
