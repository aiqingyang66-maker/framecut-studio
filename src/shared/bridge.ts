import { z } from 'zod'
import { type Asset, type Project, type Transcript } from './project'
import type { ReviewResult } from './review'

export const settingsSchema = z.object({
  modelProvider: z.enum(['openai', 'claude-code']).default('openai'),
  apiBase: z.string().trim().max(2048),
  model: z.string().trim().max(200),
  claudeModel: z.string().trim().max(200).regex(/^(?:[a-zA-Z0-9][a-zA-Z0-9_.:/-]*)?$/, 'Claude 模型名格式不正确').default(''),
  allowFrames: z.boolean(),
  transcriptionProvider: z.enum(['auto', 'sensevoice', 'whisper-cpp']).default('auto'),
  whisperExe: z.string().trim().max(2048),
  whisperModel: z.string().trim().max(2048),
})
export type Settings = z.infer<typeof settingsSchema>
export const defaultSettings: Settings = {
  modelProvider: 'openai', apiBase: '', model: '', claudeModel: '',
  allowFrames: false, transcriptionProvider: 'auto', whisperExe: '', whisperModel: '',
}
export const isModelConfigured = (settings: Settings) =>
  settings.modelProvider === 'claude-code' || Boolean(settings.apiBase && settings.model)
export function transcriptionProvider(settings: Settings) {
  if (settings.transcriptionProvider !== 'auto') return settings.transcriptionProvider
  return settings.whisperExe && settings.whisperModel ? 'whisper-cpp' : 'sensevoice'
}
export const selectionSchema = z.object({
  track: z.enum(['video', 'effects', 'sound']),
  id: z.string().uuid(),
})
export type Selection = z.infer<typeof selectionSchema>
export const aiContextSchema = z.object({
  prompt: z.string().trim().min(1).max(8000),
  time: z.number().min(0).max(86400),
  selection: selectionSchema.nullable(),
  history: z.array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().max(8000) })).max(8),
})
export type AiContext = z.infer<typeof aiContextSchema>
export type UiEvent =
  | { type: 'ai'; message: string }
  | { type: 'export'; progress: number }
export type ClipAnalysis = {
  cuts: number[]
  intervals: { kind: 'black' | 'freeze'; start: number; end: number }[]
}
export const qualityReviewKind = z.enum(['beats', 'faces', 'model-subtitles'])
export type QualityReviewKind = z.infer<typeof qualityReviewKind>
export type Bridge = {
  importVideos: () => Promise<{ assets: Asset[]; errors: string[] }>
  relink: (asset: Asset) => Promise<Asset | null>
  proxy: (id: string) => Promise<void>
  importSubtitles: () => Promise<Transcript[] | null>
  transcribe: (id: string) => Promise<Transcript[]>
  analyzeClip: (project: Project, clipId: string) => Promise<ClipAnalysis>
  runQualityReview: (project: Project, kind: QualityReviewKind) => Promise<ReviewResult | null>
  open: () => Promise<{ project: Project; name: string } | null>
  save: (project: Project, saveAs: boolean) => Promise<string | null>
  reset: () => Promise<void>
  exportMovie: (project: Project) => Promise<string | null>
  settings: () => Promise<Settings & { hasKey: boolean; hasSenseVoice: boolean }>
  saveSettings: (settings: Settings, key: string, clear: boolean) => Promise<void>
  testModel: (settings: Settings, key: string, clear: boolean) => Promise<void>
  pickWhisper: (kind: 'exe' | 'model') => Promise<string | null>
  chat: (project: Project, context: AiContext) => Promise<{ project: Project; reply: string; edits: number }>
  cancel: (kind: 'ai' | 'export' | 'transcribe' | 'inspect' | 'model-test') => Promise<void>
  onEvent: (listener: (event: UiEvent) => void) => () => void
}
