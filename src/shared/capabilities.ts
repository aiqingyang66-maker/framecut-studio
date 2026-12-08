import { isModelConfigured, supportsGeminiVideo, transcriptionProvider, type DefaultPerception, type Settings } from './bridge'

import type { ConfiguredMediaModels } from './media-edit'

type Implementation = 'editor' | 'partial' | 'model' | 'frames' | 'transcription' | 'generation' | 'video-analysis' | 'clap' | 'faces' | 'speakers' | 'word-timing' | keyof ConfiguredMediaModels
type Capability = readonly [name: string, implementation?: Implementation, detail?: string]

export const capabilityGroups = [
  { title: '感知理解', capabilities: [
    ['语音识别', 'transcription'], ['逐字对时间', 'word-timing'],
    ['台词理解', 'model', '读取导入或转录的台词'], ['画面理解', 'frames', '按时间点提取画面'],
    ['视频理解', 'video-analysis'], ['镜头切分', 'editor', 'FFmpeg 检测镜头突变并切分'],
    ['画面质量检查', 'partial', '本地检测黑场和静止画面'], ['认人（人脸）', 'faces', 'YuNet 人脸框与 SFace 素材内分组'], ['说话人识别', 'speakers'],
    ['音乐听感', 'clap', '素材库 · CLAP 音频与文字相似度'], ['人物跟踪', 'faces', 'YuNet 与 OpenCV 模板匹配 · 包装属性中启用'],
  ] },
  { title: '素材管理', capabilities: [
    ['素材档案（场记库）', 'editor', '素材库 · 素材备注和按源时间记录场记'], ['人物库', 'editor', '素材库 · 关联素材中的人物'],
    ['素材搜索', 'editor', '按名称、台词、场记、节目或人物查找工程素材'], ['人名、节目名清单', 'editor', '随工程保存 · 可新增、修改和删除'],
  ] },
  { title: '联网检索', capabilities: [
    ['音效检索', 'editor', 'Wikimedia Commons 或 Freesound（后者需 API Token）'],
    ['图片检索', 'editor', 'Wikimedia Commons · 支持 JPEG、PNG、WebP 导入'],
    ['视频素材检索', 'editor', 'Wikimedia Commons · 支持 WebM、Ogg 和 MP4 等导入'],
    ['配乐检索', 'editor', 'Wikimedia Commons 或 Freesound（后者需 API Token）'],
    ['资料检索', 'editor', 'Wikipedia 中英文搜索 · 打开来源页面'],
  ] },
  { title: 'AI 生成', capabilities: [
    ['视频生成', 'generation'], ['图像生成和编辑', 'generation'], ['语音合成与声音克隆', 'generation'],
    ['音乐生成', 'generation'], ['音效生成', 'generation'], ['数字人与口型同步', 'generation'], ['3D 生成', 'generation'],
  ] },
  { title: '素材处理', capabilities: [
    ['剪辑、变速、转场', 'editor', '剪辑、变速与黑场／白场淡入淡出'],
    ['调色与滤镜', 'editor', '色彩预设及独立亮度、对比度和饱和度'], ['响度统一', 'editor', '导出时按片段应用 FFmpeg EBU R128 响度处理'],
    ['跟着拍子剪', 'editor', '按音轨低频瞬态自动切分所选片段'],
    ['剪口修整', 'editor', '按字幕压缩台词间隔'],
    ['人像抠像', 'masking', 'U²-Net · CPU 静态图片抠像与透明 PNG'],
    ['人声分离', 'stems', 'sherpa-onnx / Spleeter · CPU 输出两路 WAV'],
    ['降噪与人声增强', 'editor', '导出时对片段应用 FFT 降噪、均衡与压缩'],
    ['超分辨率与补帧', 'superres', 'FSRCNN 2× CPU 超分辨率 · 另有 Lanczos 放大与 60 FPS 运动补偿'],
    ['去水印与画面修复', 'partial', '手动框选固定区域并以周边像素修复'], ['代码处理素材', 'partial', 'JSON 处理步骤 · 裁剪、翻转、调色并生成新素材'],
  ] },
  { title: '包装设计', capabilities: [
    ['花字、贴纸、人名条', 'editor', '可编辑图层 · 内置问号、星星、爱心贴纸'],
    ['自由画', 'editor', '预览上拖动画线，图层可移动、改色、设动效'], ['代码动画', 'editor', 'JSON 关键帧 · 参数可编辑 · 预览与导出'], ['镜头运动', 'editor', '片段内的推拉与平移 · 预览与导出'], ['字幕', 'editor', 'SRT / VTT 与本地转录'],
  ] },
  { title: '质量把关', capabilities: [
    ['卡点核对', 'editor', '使用 FFmpeg 和从成片起点对齐的参考音频估算强拍偏差'], ['版面检查', 'editor', '检查包装贴边和图层遮挡'],
    ['挡脸检查', 'editor', '读取素材已识别的人脸，可定位包装及字幕遮挡'],
    ['字幕校对', 'editor', '按工程参考写法核对字幕，可选用已配置的主模型'],
  ] },
] as const satisfies readonly { title: string; capabilities: readonly Capability[] }[]

type ConfiguredCapability = {
  status: '可用' | '部分可用' | '已配置' | '需配置' | '需开启' | '需检测' | '待接入'
  detail: string
  configurable?: boolean
  mediaConfig?: boolean
}

export function capabilityStatus(capability: Capability, settings: Settings, hasSenseVoice: boolean, generationEnabled = false, hasClap = false, mediaModels?: ConfiguredMediaModels, verified?: 'faces' | 'speakers' | 'faster-whisper' | null, models?: DefaultPerception): ConfiguredCapability {
  const [, implementation, detail = ''] = capability
  const hasModel = isModelConfigured(settings)
  const claude = settings.modelProvider === 'claude-code'
  const modelName = claude ? settings.claudeModel || 'Claude Code' : settings.model
  switch (implementation) {
    case 'editor':
      return { status: '可用', detail }
    case 'partial':
      return { status: '部分可用', detail }
    case 'clap':
      return { status: hasClap ? '可用' : '需配置', detail: hasClap ? detail : `${detail} · 需在「音乐相似度」中准备模型` }
    case 'masking':
    case 'stems':
    case 'superres':
      return { status: mediaModels?.[implementation] ? '已配置' : '需配置', detail, configurable: true, mediaConfig: true }
    case 'transcription':
      if (transcriptionProvider(settings) === 'sensevoice') {
        return hasSenseVoice
          ? { status: '可用', detail: 'SenseVoiceSmall · CPU 离线转录', configurable: true }
          : { status: '需配置', detail: '使用随包模型，或在源码目录下载模型', configurable: true }
      }
      if (transcriptionProvider(settings) === 'faster-whisper') {
        return settings.localPython && settings.fasterWhisperModel
          ? { status: verified === 'faster-whisper' ? '可用' : '已配置', detail: 'faster-whisper · 本地 CUDA', configurable: true }
          : { status: '需配置', detail: '选择 Python 和本地 faster-whisper 模型', configurable: true }
      }
      return settings.whisperExe && settings.whisperModel
        ? { status: '已配置', detail: 'whisper.cpp · 本地转录', configurable: true }
        : { status: '需配置', detail: '选择 whisper.cpp 和本地模型', configurable: true }
    case 'word-timing':
      return transcriptionProvider(settings) === 'faster-whisper' && settings.localPython && settings.fasterWhisperModel
        ? { status: verified === 'faster-whisper' ? '可用' : '已配置', detail: 'faster-whisper · 词级时间戳', configurable: true }
        : { status: '需配置', detail: '切换到本地 CUDA faster-whisper', configurable: true }
    case 'faces':
      return settings.localPython && (settings.perceptionModels || models?.faceModels)
        ? { status: verified === 'faces' ? '可用' : '已配置', detail, configurable: true }
        : { status: '需配置', detail: '配置本机 OpenCV 和人脸模型', configurable: true }
    case 'speakers':
      return (settings.perceptionModels || models?.speakerModel) && hasSenseVoice
        ? { status: verified === 'speakers' ? '可用' : '已配置', detail: 'Silero VAD + CAMPPlus · 素材内分组', configurable: true }
        : { status: '需配置', detail: '配置 CAMPPlus 和随包 Silero VAD', configurable: true }
    case 'model':
      return { status: hasModel ? '已配置' : '需配置', detail: hasModel ? `${modelName} · ${detail}` : detail, configurable: true }
    case 'frames':
      if (claude) return { status: '需配置', detail: '选择支持图片输入的 Chat Completions 模型', configurable: true }
      return {
        status: !hasModel ? '需配置' : settings.allowFrames ? '已配置' : '需开启',
        detail: hasModel ? `${settings.model} · ${detail}` : `${detail} · 需要支持图片输入的模型`,
        configurable: true,
      }
    case 'video-analysis':
      if (supportsGeminiVideo(settings) && settings.allowVideo) {
        return { status: '已配置', detail: 'Gemini 视频输入 · 可附上选中片段的前 20 秒', configurable: true }
      }
      return {
        status: !hasModel || claude ? '需配置' : settings.allowFrames ? '已配置' : '需开启',
        detail: '支持图片输入的兼容模型可读取参考素材的多帧画面与台词', configurable: true,
      }
    case 'generation':
      return generationEnabled
        ? { status: '需检测', detail: '服务已启用，可在生成窗口查询支持的类型', configurable: true }
        : { status: '需配置', detail: '需要兼容 FrameCut Generation API v1 的生成服务', configurable: true }
    default:
      return { status: '待接入', detail }
  }
}
