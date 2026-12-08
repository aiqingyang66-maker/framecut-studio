# FrameCut Studio

Windows 10/11 x64 桌面视频编辑器。视频与工程存储在本机。可选的模型服务通过结构化工具调用编辑时间线。

## 启动

安装 Node.js 22.12 或更新版本，并将含 `ffmpeg.exe`、`ffprobe.exe` 的 FFmpeg 目录放入 PATH。重新打开终端后运行：

```powershell
npm.cmd ci
npm.cmd run build
npm.cmd start
```

如需构建 Windows x64 便携版，运行 `npm.cmd run package:win`，输出在 `release`。构建时会下载和校验 SenseVoiceSmall、Silero VAD、YuNet、SFace 与 CAMPPlus，将权重、出处与许可证随程序打包。便携版通过 PATH 使用 FFmpeg。

从源码运行时，先执行 `npm.cmd run models:download` 获取转录模型，再执行 `node scripts/download-perception.mjs` 获取人脸与声纹模型。总计约 400 MB，之后可离线运行。

## 使用

打开「设置 → AI 能力」可以查看各项能力的接入状态，并配置主模型、图片输入和本地转录。
在素材库搜索素材名、台词、场记、人物或节目。「档案与人物」随工程保存素材备注、源时间场记、人物资料和节目清单。在预览下方点击「质量检查」，可定位包装贴边、图层遮挡、字幕重叠和字幕截断。剪辑助手也可以读取这些检查结果。
「卡点核对」使用从成片起点对齐的参考音频，分析前五分钟的强起音与剪口、包装和音效的偏差。字幕校对可在工程中保存「误写 → 正写」，也可把文字与参考写法发给已配置的主模型。挡脸检查直接读取素材库中已完成的人脸分析，也可导入[带时间的人脸框 JSON](docs/face-obstruction-adapter.md)。结果可点击定位，符合条件的卡点和文字建议可逐条应用并撤销。
选中时间线上的视频后点击「镜头检测」，可检测镜头突变、黑场和静止画面，并按检测到的镜头边界切分。
添加花字后可在属性中改为贴纸或人名条。点「自由画」后在预览上拖动，松开会将笔迹保存成可编辑、可导出的包装图层。
选中视频片段后，可在属性面板中调节亮度、对比度、饱和度和镜头运动。放大画面后可设置横向和纵向平移，50% 为居中。花字的字体选项包含随包的六款中文字体，预览与导出使用同一字体。

点「代码动画」可在播放头处添加自定义动画。现有包装图层也可在「动效」中选择「自定义关键帧」。在属性面板调整图层时长、位移倍率、缩放倍率、旋转倍率和不透明度。展开「动画 JSON」可编辑或复制完整动画描述，点击「应用 JSON」后随工程保存。播放、拖动播放头和导出 MP4 都按成片时间采样同一套关键帧。

动画 JSON 的 `version` 为 `1`，包含 `parameters` 和 2～32 个 `keyframes`。每帧的 `at` 是图层进度，必须从 `0` 严格递增至 `1`。`x` 和 `y` 是相对图层锚点的位移，以画布宽、高为单位。`scale`、`rotation` 和 `opacity` 分别表示缩放倍数、旋转角度和 0～1 的不透明度。可为目标帧设置 `easing`，用于从上一帧过渡，取值为 `linear`、`ease-in`、`ease-out`、`ease-in-out` 或 `hold`。程序只解析规定字段的 JSON 数据。

1. 导入视频，点击素材添加到主轨。通过时间线选择片段、移动播放头、切分片段，或在右侧设置速度、音量和裁剪范围。
2. 导入与素材对应的 SRT/VTT，或选中有音轨的素材后点击「转录」。默认使用 CPU 上的 SenseVoiceSmall 和 Silero VAD，为普通话、粤语、英语、日语、韩语生成带时间段的台词。可在「设置 → 本地转录」切换到支持 `-osrt` 的 whisper.cpp CLI 和本地模型，旧设置会自动沿用。
   选中片段后，在属性面板点击「压缩台词间隔」，按字幕时间把至少 1.2 秒的内部间隔缩短到约 0.4 秒。该操作跳过与花字和音效重叠的剪口，后续图层随剪辑前移。也可以让剪辑助手对所选片段执行同样的操作。
3. 可手动添加字幕、花字、标签、问号和内置音效。通过「设置 → 模型接入」选择主模型，点击「测试连接」会用一条独立请求验证工具调用。保存后即可通过对话剪辑。
4. 例如：选中片段后输入「他说『太贵了』的时候加『钱包告急』，配一个叮声」。AI 可以读取带时间的台词、按需取帧，再提交可编辑的包装图层。大模型调用期间会发送请求文本、相关工程上下文和工具返回给配置的服务。开启允许取帧后，模型也能请求发送画面。可撤销操作会按整轮应用。
5. 保存工程并按需导出 H.264/AAC MP4。工程保存素材的绝对路径，移动原片后应重新链接素材。

### 素材处理

- 选中时间线片段，在「入场转场」选择黑场或白场。边界前后各最多约 0.25 秒淡出和淡入画面与原音，成片时长和图层位置保持不变。
- 在片段属性中启用「导出响度统一」或「导出降噪与人声增强」。响度统一在片段音量和音效混合之前以 −16 LUFS、−2 dBTP 为目标。降噪与增强包括高通、FFT 降噪、对白频段均衡和压缩。
- 「属性 → 素材处理 → 按节拍切分」按低频瞬态切分当前片段，可一次撤销。每次可分析最多 5 分钟源音频，输出最多 500 个切点。用节拍明显的素材效果较好。
- 「Lanczos 放大」「60 帧补帧」和「框选修复区域」读取所选片段的源区间，另存 MP4 后导入素材库。放大至多 2 倍，限制在横屏 3840×2160 或其竖屏尺寸内。补帧使用 FFmpeg 运动补偿。框选修复用周边像素填补固定矩形。工程导出仍使用当前画布和 30 FPS，单独生成的 MP4 保留提高后的尺寸或帧率。
- 「JSON 素材处理」读取源片段，按版本 1 JSON 的 `steps` 顺序应用归一化裁剪（`crop`）、水平或垂直翻转（`flip`）和调色（`grade`），保存为新素材。面板里有可直接修改的示例。

### 本地素材模型

在「设置 → 本地素材模型」选择下列本机文件并保存。这些功能使用 CPU，模型、图片和音频保存在本机。可选模型、Python 环境和分轨程序需单独安装。

- **FSRCNN 2× 超分辨率**。创建 Python 环境并安装 `opencv-contrib-python-headless==4.11.0.86 numpy==2.2.6`，在设置选择该环境的 `python.exe` 与 [FSRCNN_x2.pb](https://github.com/Saafke/FSRCNN_Tensorflow/blob/master/models/FSRCNN_x2.pb)。模型 SHA-256 为 `366b33f0084c7b3f2bf6724f0a2c77bca94fcec9d7b6d72389d330073b380d5c`。在片段属性展开「素材处理」，点击「FSRCNN 2× AI 超分辨率」，输出新 MP4 素材。CPU 模型逐帧处理最高 1080p 源画面，放大两倍并保留源区间和音轨，输出为 30 FPS。另有 Lanczos 放大和 60 FPS 运动补偿。模型来源及 Apache-2.0 许可见 [FSRCNN TensorFlow](https://github.com/Saafke/FSRCNN_Tensorflow)。

- **U²-Net 静态图片抠像**。在 Windows x64 安装 Python 3.13 和 [Microsoft Visual C++ x64 可再发行组件](https://learn.microsoft.com/cpp/windows/latest-supported-vc-redist)。创建独立的 Python 环境并安装 CPU 运行依赖。

  ```powershell
  py -3.13 -m venv .models\u2net-python
  .\.models\u2net-python\Scripts\python.exe -m pip install onnxruntime==1.23.2 numpy pillow
  ```

  在设置中选择该环境的 `Scripts\python.exe` 和 [u2netp.onnx](https://github.com/danielgatis/rembg/releases/download/v0.0.0/u2netp.onnx)。模型 SHA-256 为 `309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8`。[U²-Net 源码和许可（Apache-2.0）](https://github.com/xuebinqin/U-2-Net/blob/master/LICENSE)由原项目提供。点击素材库的「图片抠像」打开 JPEG、PNG 或 WebP 并保存带透明通道的 PNG。U²-Net 是显著前景检测模型，适用于静态人像和其他清楚的主体。
- **sherpa-onnx / Spleeter 人声与伴奏**。解压 [sherpa-onnx v1.13.3 Windows x64 CPU 静态版](https://github.com/k2-fsa/sherpa-onnx/releases/download/v1.13.3/sherpa-onnx-v1.13.3-win-x64-static-MT-Release-no-tts.tar.bz2) 和 [Spleeter 两轨 FP16 模型](https://github.com/k2-fsa/sherpa-onnx/releases/download/source-separation-models/sherpa-onnx-spleeter-2stems-fp16.tar.bz2)。选择 `bin\sherpa-onnx-offline-source-separation.exe`，再选择包含 `vocals.fp16.onnx` 和 `accompaniment.fp16.onnx` 的目录。选中带音轨的片段，点击「素材处理 → 导出人声与伴奏 WAV」在指定位置新建分轨文件夹。每次最多处理 10 分钟，输出为两份独立的 44.1 kHz 双声道 WAV。此流程无需安装 Spleeter Python 包。[sherpa-onnx 许可（Apache-2.0）](https://github.com/k2-fsa/sherpa-onnx/blob/v1.13.3/LICENSE) · [Spleeter 许可（MIT）](https://github.com/deezer/spleeter/blob/master/LICENSE)。

## 验证

```powershell
npm.cmd test
npm.cmd run build
```

如需运行可选媒体模型实际推理用例，设置 `FRAMECUT_U2NET_PYTHON`、`FRAMECUT_U2NET_ONNX`、`FRAMECUT_U2NET_IMAGE` 指向 Python、模型和带清楚前景的测试图片，设置 `FRAMECUT_SPLEETER_EXE`、`FRAMECUT_SPLEETER_MODELS`、`FRAMECUT_SPLEETER_AUDIO` 指向 CLI、模型目录以及 [sherpa-onnx 示例音频](https://github.com/k2-fsa/sherpa-onnx/releases/download/source-separation-models/audio_example.wav)，然后运行 `npm.cmd test`。

## 在线素材与本地音乐相似度

- 「素材库 → 在线检索」可使用 Wikimedia Commons 查找图片、视频、音效和配乐，也可使用 Wikipedia 搜索资料。选择 Freesound 时需要自己的 API Token。如需原始音频，请从 Freesound 的素材页面获取。应用使用该站提供的 MP3 预览音频，并在素材档案中标明。API 的商用用途遵守 [Freesound API 条款](https://freesound.org/docs/api/terms_of_use.html)。
- 支持导入的在线素材会存放在应用数据的 `online-assets` 目录。素材档案保留原作者、许可、来源链接与转码说明。请按素材原许可署名。图片导入为 5 秒画面，音频通过素材库的加号放到当前播放头的音轨，输出长度由视频主轨决定。
- 「素材库 → 音乐相似度」会显示本机的运行库安装命令。安装 Node.js 22.12 或更新版本并在 PowerShell 运行该命令，随后点击「下载并测试模型」。首次下载约 162 MB。模型通过音频和文字推理测试后，可完全离线比较最多 12 个候选素材的前 10 秒，支持文字描述及参考音频两种模式。下载目录包含许可证与出处。[LAION CLAP HTSAT Unfused（Apache-2.0）](https://huggingface.co/laion/clap-htsat-unfused) · [Xenova 量化 ONNX 转换](https://huggingface.co/Xenova/clap-htsat-unfused/tree/c28f2883575e590e04d3146ff0713c2448d691ba)

## 本地人脸、说话人和词级时间戳

便携版以随包的 CPU SenseVoiceSmall 为默认转录引擎。人脸、说话人和 CUDA 分析都在本机运行。

### 人脸和说话人

人脸分析使用 Python 3.12 或 3.13 的 x64 环境。

```powershell
python -m venv .models\perception-env
.models\perception-env\Scripts\python.exe -m pip install opencv-python-headless==4.11.0.86 numpy==2.2.6
node scripts/download-perception.mjs
```

下载器校验 YuNet、SFace、CAMPPlus 权重的 SHA-256，并将上游许可证及来源保存到 `.models/Perception`。使用便携版可直接用随包权重，省略下载步骤。「设置 → 本地感知」中，选择本机虚拟环境的 `Scripts\python.exe`，使用默认模型文件夹或选择包含自定义权重的文件夹，执行相应的模型测试后保存。区分说话人使用随包的 Silero VAD 和 sherpa-onnx，无需安装 Python。

- 在素材库点击「识别人脸」，预览可显示人脸框和素材内编号。分析从每秒一帧开始，长素材降低采样频率。结果随工程保存，SFace 嵌入只在分析期间留在内存中。
- 在包装起点，把包装放到目标附近，然后从包装属性选择「跟踪人脸」。YuNet 与 SFace 识别同一目标，模板匹配用于短时补跟踪。跟踪只覆盖起点所在片段的可见范围（最多 300 秒源视频）。位置偏移可与原有属性一起编辑，会出现在预览和导出中。换成另一种画幅后需重新跟踪。
- 在有音轨的素材上点击「区分说话人」，预览会显示当前说话人的素材内编号。它按语音区域提取 CAMPPlus 特征，连续讲话中的快速换人、重叠人声和较短的语音可能无法区分。

### CUDA 转录

在有 NVIDIA CUDA 显卡的 Windows 电脑上安装兼容的驱动、CUDA 12 和 cuDNN 9，并让库可在 PATH 中找到。把 faster-whisper 安装进上述 Python 虚拟环境：

```powershell
.models\perception-env\Scripts\python.exe -m pip install faster-whisper==1.2.1 ctranslate2==4.6.0 setuptools==80.9.0
```

从 Systran 的 CTranslate2 模型下载 `medium` 或 `large-v3` 的完整权重目录，至少包含 `config.json`、`model.bin` 和 `tokenizer.json`。在「设置 → 本地转录」选择 faster-whisper、本机 Python 和下载的模型文件夹。点「测试 CUDA 推理」，通过后保存。该引擎的词级时间戳随台词保存在工程中，打开自动字幕时可在预览栏查看当前词。

[medium](https://huggingface.co/Systran/faster-whisper-medium) · [large-v3](https://huggingface.co/Systran/faster-whisper-large-v3) · [faster-whisper 的 CUDA 依赖说明](https://github.com/SYSTRAN/faster-whisper#gpu)

### 验证本地推理

```powershell
node scripts/prepare-perception-fixtures.mjs
$env:FRAMECUT_TEST_PYTHON = ".models/perception-env/Scripts/python.exe"
npm.cmd test
npm.cmd run build
.\node_modules\.bin\electron.cmd tests/perception-electron.cjs
```

测试素材按需获取到 `.models/fixtures`。人脸素材来自 NASA 和美国海军的公开肖像，语音来自 sherpa-onnx 发布的说话人测试样本。
验证解包后的 Windows 构建时，在运行 Electron 测试前将 `FRAMECUT_TEST_RESOURCES` 设置为构建输出的 `resources` 目录。

## 主模型连接

- **OpenAI 兼容 API**。填写支持函数调用的 Chat Completions API 基址（通常以 `/v1` 结尾）、模型名及供应商要求的 API Key。远端地址使用 HTTPS，本机服务也可用 HTTP。图片输入需要模型支持，并在设置开启截图。
- **本机 Claude Code**。安装并登录最新原生 Claude Code，确认 Windows 上能运行 `claude`，然后在 FrameCut 选择「本机 Claude Code」。模型名可留空，使用 Claude Code 的默认模型。此接口使用文字和结构化剪辑工具。FrameCut 通过标准输入传递请求，并由本地编辑器执行剪辑命令。
- 连接测试支持在保存前使用表单中的值。它只发送测试指令和随机校验值，不会发送工程内容或修改项目。测试成功代表模型能返回工具调用。图片输入、模型额度和连续多轮执行还取决于所选模型和服务。
- 启用画面输入后，可导入参考视频并在对话中指定文件名和分析区间，例如「分析参考.mp4 前 20 秒的构图和配色，再给选中片段添加相近风格的花字」。兼容 API 收到均匀抽取的静帧及工程中已有的台词时间，参考素材可以只放在素材库。

- **Gemini 选中视频分析**。主模型选择 OpenAI 兼容 API，填写 `https://generativelanguage.googleapis.com/v1beta/openai/`、支持视频理解和工具调用的 Gemini 模型 ID 与 Developer API 密钥。在设置开启视频附件权限后，选中片段并在当次对话勾选「发给 Gemini」。FrameCut 只发送该剪辑入点起最多 20 秒的原画面与声音，用 Gemini 的原生视频接口分析，再把观察文本交给剪辑助手。时间线速度用于换算观察中的时间戳。普通对话和已有截图功能可独立使用。[Gemini 视频理解文档](https://ai.google.dev/gemini-api/docs/video-understanding)

## 外部生成服务

通过「设置 → 生成接入」启用并配置服务，在「素材库 → AI 生成」查询支持的操作和提交任务。生成服务默认关闭，需要部署或接入实现 [FrameCut Generation API v1](docs/generation-api.md) 的服务。支持接入视频、图像生成与编辑、语音合成与克隆、音乐、音效、数字人与口型同步和 3D。视频和图片可加入主轨，生成的配音、音乐和音效可加入音轨。生成窗口可保存原始媒体，包括 GLB。

当前版本提供顺序视频主轨和独立文字、动效、音效轨。包装支持片段内人脸跟踪。

界面图形、提示音和字体来自 Edigent 2.0.7 开发参考包，版权和许可文件位于 `public/edigent`。界面提示音对应 Freesound 的 #824189、#528561、#760369 和 #571513。
