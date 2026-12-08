import { z } from 'zod'
import type { GeneratedFile, GenerationOperation, GenerationProgress, GenerationReference, GenerationRequest, ReferenceKind } from './generation'
import { type Asset, type Project, type Transcript } from './project'
import type { ReviewResult } from './review'
import type { OnlineResult, OnlineSearch } from './online'
import type { ClapQuery, ClapRank, ClapStatus } from './clap'
import type { ConfiguredMediaModels, MediaDerivative, MediaModelField } from './media-edit'
import type { FaceScan, FaceTrack, SpeakerSegment } from './perception'

export const settingsSchema = z.object({
  modelProvider: z.enum(['openai', 'claude-code']).default('openai'),
  apiBase: z.string().trim().max(2048),
  model: z.string().trim().max(200),
  claudeModel: z.string().trim().max(200).regex(/^(?:[a-zA-Z0-9][a-zA-Z0-9_.:/-]*)?$/, 'Claude 模型名格式不正确').default(''),
  allowFrames: z.boolean(),
  allowVideo: z.boolean().default(false),
  transcriptionProvider: z.enum(['auto', 'sensevoice', 'whisper-cpp', 'faster-whisper']).default('auto'),
  whisperExe: z.string().trim().max(2048),
  whisperModel: z.string().trim().max(2048),
  u2netPython: z.string().trim().max(2048).optional(),
  u2netModel: z.string().trim().max(2048).optional(),
  superresPython: z.string().trim().max(2048).optional(),
  superresModel: z.string().trim().max(2048).optional(),
  spleeterExe: z.string().trim().max(2048).optional(),
  spleeterModelDir: z.string().trim().max(2048).optional(),
  localPython: z.string().trim().max(2048).default(''),
  perceptionModels: z.string().trim().max(2048).default(''),
  fasterWhisperModel: z.string().trim().max(2048).default(''),
})
export type Settings = z.infer<typeof settingsSchema>
export const defaultSettings: Settings = {
  modelProvider: 'openai', apiBase: '', model: '', claudeModel: '',
  allowFrames: false, allowVideo: false, transcriptionProvider: 'auto', whisperExe: '', whisperModel: '',
  localPython: '', perceptionModels: '', fasterWhisperModel: '',
}
export const isModelConfigured = (settings: Settings) =>
  settings.modelProvider === 'claude-code' || Boolean(settings.apiBase && settings.model)
export function supportsGeminiVideo(settings: Settings) {
  return settings.modelProvider === 'openai' && /^gemini-[a-z0-9][a-z0-9.-]*$/i.test(settings.model) &&
    /^https:\/\/generativelanguage\.googleapis\.com\/v1beta\/openai\/?$/i.test(settings.apiBase)
}
export function transcriptionProvider(settings: Settings) {
  if (settings.transcriptionProvider !== 'auto') return settings.transcriptionProvider
  return settings.whisperExe && settings.whisperModel ? 'whisper-cpp' : 'sensevoice'
}
export const selectionSchema = z.object({
  track: z.enum(['video', 'effects', 'sound']),
  id: z.string().uuid(),
})
export type Selection = z.infer<typeof selectionSchema>
export type DefaultPerception = { faceModels: boolean; speakerModel: boolean }
export const aiContextSchema = z.object({
  prompt: z.string().trim().min(1).max(8000),
  time: z.number().min(0).max(86400),
  selection: selectionSchema.nullable(),
  includeSelectedVideo: z.boolean().optional(),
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
  generationSettings: () => Promise<{ enabled: boolean; base: string; hasKey: boolean }>
  saveGenerationSettings: (config: { enabled: boolean; base: string }, key: string, clear: boolean) => Promise<void>
  generationCapabilities: () => Promise<GenerationOperation[]>
  pickGenerationReference: (kind: ReferenceKind) => Promise<GenerationReference | null>
  startGeneration: (request: GenerationRequest) => Promise<{ file: GeneratedFile; asset?: Asset; importError?: string }>
  cancelGeneration: () => Promise<void>
  saveGeneratedFile: (id: string) => Promise<string | null>
  onGenerationProgress: (listener: (progress: GenerationProgress) => void) => () => void
  importVideos: () => Promise<{ assets: Asset[]; errors: string[] }>
  searchOnline: (input: OnlineSearch) => Promise<OnlineResult[]>
  fetchOnlineAsset: (id: string) => Promise<Asset>
  openOnlineSource: (id: string) => Promise<void>
  clapStatus: () => Promise<ClapStatus>
  setupClap: () => Promise<ClapStatus>
  rankClap: (project: Project, query: ClapQuery) => Promise<ClapRank>
  relink: (asset: Asset) => Promise<Asset | null>
  proxy: (id: string) => Promise<void>
  importSubtitles: () => Promise<Transcript[] | null>
  transcribe: (id: string) => Promise<Transcript[]>
  scanFaces: (asset: Asset) => Promise<FaceScan>
  scanSpeakers: (id: string) => Promise<SpeakerSegment[]>
  trackOverlay: (project: Project, effectId: string) => Promise<FaceTrack>
  analyzeClip: (project: Project, clipId: string) => Promise<ClipAnalysis>
  runQualityReview: (project: Project, kind: QualityReviewKind) => Promise<ReviewResult | null>
  analyzeBeats: (project: Project, clipId: string) => Promise<number[]>
  repairFrame: (project: Project, clipId: string, time: number) => Promise<string>
  processClip: (project: Project, clipId: string, options: MediaDerivative) => Promise<Asset | null>
  maskStillImage: () => Promise<string | null>
  separateStems: (project: Project, clipId: string) => Promise<string | null>
  open: () => Promise<{ project: Project; name: string } | null>
  save: (project: Project, saveAs: boolean) => Promise<string | null>
  reset: () => Promise<void>
  exportMovie: (project: Project) => Promise<string | null>
  settings: () => Promise<Settings & { hasKey: boolean; hasSenseVoice: boolean; mediaModels: ConfiguredMediaModels; defaultPerception: DefaultPerception }>
  saveSettings: (settings: Settings, key: string, clear: boolean) => Promise<void>
  testModel: (settings: Settings, key: string, clear: boolean) => Promise<void>
  pickWhisper: (kind: 'exe' | 'model') => Promise<string | null>
  pickMediaModel: (field: MediaModelField) => Promise<string | null>
  pickPerception: (kind: 'python' | 'models' | 'faster-whisper') => Promise<string | null>
  testPerception: (settings: Settings, kind: 'faces' | 'speakers' | 'faster-whisper') => Promise<void>
  chat: (project: Project, context: AiContext) => Promise<{ project: Project; reply: string; edits: number }>
  cancel: (kind: 'ai' | 'export' | 'transcribe' | 'inspect' | 'model-test' | 'clap') => Promise<void>
  onEvent: (listener: (event: UiEvent) => void) => () => void
}
