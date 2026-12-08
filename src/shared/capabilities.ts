import type { Settings } from './bridge'

type Implementation = 'editor' | 'partial' | 'model' | 'frames' | 'whisper'
type Capability = readonly [name: string, implementation?: Implementation, detail?: string]

export const capabilityGroups = [
  { title: '感知理解', capabilities: [
    ['语音识别', 'whisper'], ['逐字对时间'],
    ['台词理解', 'model', '读取导入或转录的台词'], ['画面理解', 'frames', '按时间点提取画面'],
    ['视频理解'], ['镜头切分', 'editor', 'FFmpeg 检测镜头突变并切分'],
    ['画面质量检查', 'partial', '本地检测黑场和静止画面'], ['认人（人脸）'], ['说话人识别'],
    ['音乐听感'], ['人物跟踪'],
  ] },
  { title: '素材管理', capabilities: [
    ['素材档案（场记库）'], ['人物库'], ['素材搜索', 'editor', '按素材名和台词查找工程内的视频'], ['人名、节目名清单'],
  ] },
  { title: '联网检索', capabilities: [
    ['音效检索'], ['图片检索'], ['视频素材检索'], ['配乐检索'], ['资料检索'],
  ] },
  { title: 'AI 生成', capabilities: [
    ['视频生成'], ['图像生成和编辑'], ['语音合成与声音克隆'], ['音乐生成'], ['音效生成'],
    ['数字人与口型同步'], ['3D 生成'],
  ] },
  { title: '素材处理', capabilities: [
    ['剪辑、变速、转场', 'partial', '剪辑、变速可用 · 转场待接入'],
    ['调色与滤镜'], ['响度统一'], ['跟着拍子剪'],
    ['剪口修整', 'editor', '按字幕压缩台词间隔'],
    ['人像抠像'], ['人声分离'], ['降噪与人声增强'], ['超分辨率与补帧'],
    ['去水印与画面修复'], ['代码处理素材'],
  ] },
  { title: '包装设计', capabilities: [
    ['花字、贴纸、人名条', 'editor', '可编辑图层 · 内置问号、星星、爱心贴纸'],
    ['自由画', 'editor', '预览上拖动画线，图层可移动、改色、设动效'], ['代码动画'], ['镜头运动'], ['字幕', 'editor', 'SRT / VTT 与本地转录'],
  ] },
  { title: '质量把关', capabilities: [
    ['卡点核对'], ['版面检查', 'editor', '检查包装贴边和图层遮挡'],
    ['挡脸检查'], ['字幕校对', 'partial', '检查字幕重叠及截断 · 字词校对待接入'],
  ] },
] as const satisfies readonly { title: string; capabilities: readonly Capability[] }[]

type ConfiguredCapability = {
  status: '可用' | '部分可用' | '已配置' | '需配置' | '需开启' | '待接入'
  detail: string
  configurable?: boolean
}

export function capabilityStatus(capability: Capability, settings: Settings): ConfiguredCapability {
  const [, implementation, detail = ''] = capability
  const hasModel = Boolean(settings.apiBase && settings.model)
  switch (implementation) {
    case 'editor':
      return { status: '可用', detail }
    case 'partial':
      return { status: '部分可用', detail }
    case 'whisper':
      return settings.whisperExe && settings.whisperModel
        ? { status: '已配置', detail: 'whisper.cpp · 本地转录', configurable: true }
        : { status: '需配置', detail: '选择 whisper.cpp 和本地模型', configurable: true }
    case 'model':
      return { status: hasModel ? '已配置' : '需配置', detail: hasModel ? `${settings.model} · ${detail}` : detail, configurable: true }
    case 'frames':
      return {
        status: !hasModel ? '需配置' : settings.allowFrames ? '已配置' : '需开启',
        detail: hasModel ? `${settings.model} · ${detail}` : `${detail} · 需要支持图片输入的模型`,
        configurable: true,
      }
    default:
      return { status: '待接入', detail }
  }
}
