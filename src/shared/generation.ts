import { z } from 'zod'

export const generationGroups = [
  { label: '视频生成', operations: ['video'] },
  { label: '图像生成和编辑', operations: ['image', 'image-edit'] },
  { label: '语音合成与声音克隆', operations: ['tts', 'voice-clone'] },
  { label: '音乐生成', operations: ['music'] },
  { label: '音效生成', operations: ['sound-effects'] },
  { label: '数字人与口型同步', operations: ['avatar', 'lip-sync'] },
  { label: '3D 生成', operations: ['3d'] },
] as const

const extensionsByMime = {
  'video/mp4': 'mp4',
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'audio/wav': 'wav',
  'audio/mpeg': 'mp3',
  'model/gltf-binary': 'glb',
} as const
export type GenerationMime = keyof typeof extensionsByMime
export const generationExtension = (mime: GenerationMime) => extensionsByMime[mime]

export const referenceTypes = {
  image: { label: '参考图像', formats: { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg' } },
  audio: { label: '参考音频', formats: { wav: 'audio/wav', mp3: 'audio/mpeg' } },
  video: { label: '参考视频', formats: { mp4: 'video/mp4' } },
} as const
export const referenceKindSchema = z.enum(['image', 'audio', 'video'])
export type ReferenceKind = z.infer<typeof referenceKindSchema>

type Operation = {
  label: string
  prompt: string
  inputs: readonly ReferenceKind[]
  outputs: readonly GenerationMime[]
}
const videoOutputs = ['video/mp4'] as const
const imageOutputs = ['image/png', 'image/jpeg'] as const
const audioOutputs = ['audio/wav', 'audio/mpeg'] as const

export const generationOperations = {
  video: { label: '视频生成', prompt: '视频描述', inputs: [], outputs: videoOutputs },
  image: { label: '图像生成', prompt: '图像描述', inputs: [], outputs: imageOutputs },
  'image-edit': { label: '图像编辑', prompt: '编辑要求', inputs: ['image'], outputs: imageOutputs },
  tts: { label: '语音合成', prompt: '朗读文本', inputs: [], outputs: audioOutputs },
  'voice-clone': { label: '声音克隆', prompt: '朗读文本', inputs: ['audio'], outputs: audioOutputs },
  music: { label: '音乐生成', prompt: '音乐描述', inputs: [], outputs: audioOutputs },
  'sound-effects': { label: '音效生成', prompt: '音效描述', inputs: [], outputs: audioOutputs },
  avatar: { label: '数字人', prompt: '表情或动作要求（选填）', inputs: ['image', 'audio'], outputs: videoOutputs },
  'lip-sync': { label: '口型同步', prompt: '口型同步要求（选填）', inputs: ['video', 'audio'], outputs: videoOutputs },
  '3d': { label: '3D 生成', prompt: '模型描述', inputs: [], outputs: ['model/gltf-binary'] },
} as const satisfies Record<string, Operation>

export const generationOperationSchema = z.enum(['video', 'image', 'image-edit', 'tts', 'voice-clone', 'music', 'sound-effects', 'avatar', 'lip-sync', '3d'])
export type GenerationOperation = keyof typeof generationOperations
export const generationRequestSchema = z.object({
  operation: generationOperationSchema,
  prompt: z.string().trim().max(8000),
  references: z.partialRecord(referenceKindSchema, z.string().uuid()),
}).superRefine(({ operation, prompt, references }, ctx) => {
  if (!prompt && operation !== 'avatar' && operation !== 'lip-sync') {
    ctx.addIssue({ code: 'custom', path: ['prompt'], message: '请输入生成要求' })
  }
  const kinds: readonly ReferenceKind[] = generationOperations[operation].inputs
  if (Object.keys(references).length !== kinds.length || kinds.some((kind) => !references[kind])) {
    ctx.addIssue({ code: 'custom', path: ['references'], message: '请提供所需的参考文件' })
  }
})
export type GenerationRequest = z.infer<typeof generationRequestSchema>
export type GenerationReference = { id: string; name: string }
export type GeneratedFile = { id: string; name: string }
export type GenerationProgress = { status: 'queued' | 'running' | 'downloading' | 'importing' | 'cancelling'; progress?: number }
