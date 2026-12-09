import { z } from 'zod'
import { type Asset, type Project, type Transcript } from './project'

export const settingsSchema = z.object({
  apiBase: z.string().trim().max(2048),
  model: z.string().trim().max(200),
  allowFrames: z.boolean(),
  whisperExe: z.string().trim().max(2048),
  whisperModel: z.string().trim().max(2048),
})
export type Settings = z.infer<typeof settingsSchema>
export const defaultSettings: Settings = {
  apiBase: '', model: '', allowFrames: false, whisperExe: '', whisperModel: '',
}
export const selectionSchema = z.object({
  track: z.enum(['video', 'effects', 'sound','v2','v3','a1','a2']),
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
export const processModes = ['normalize','denoise','voice','upscale','interpolate'] as const
export type ProcessMode = typeof processModes[number]
export const processLabels:Record<ProcessMode,string> = {normalize:'统一响度',denoise:'频谱降噪',voice:'增强对白',upscale:'放大 2 倍',interpolate:'运动补帧 60 fps'}
export type Bridge = {
  importVideos: () => Promise<{ assets: Asset[]; errors: string[] }>
  relink: (asset: Asset) => Promise<Asset | null>
  proxy: (id: string) => Promise<void>
  importSubtitles: () => Promise<Transcript[] | null>
  derive: (id:string,mode:ProcessMode)=>Promise<Asset>
  transcribe: (id: string) => Promise<Transcript[]>
  open: () => Promise<{ project: Project; name: string } | null>
  save: (project: Project, saveAs: boolean) => Promise<string | null>
  reset: () => Promise<void>
  exportMovie: (project: Project) => Promise<string | null>
  settings: () => Promise<Settings & { hasKey: boolean }>
  saveSettings: (settings: Settings, key: string, clear: boolean) => Promise<void>
  pickWhisper: (kind: 'exe' | 'model') => Promise<string | null>
  chat: (project: Project, context: AiContext) => Promise<{ project: Project; reply: string; edits: number }>
  cancel: (kind: 'derive' | 'ai' | 'export' | 'transcribe') => Promise<void>
  onEvent: (listener: (event: UiEvent) => void) => () => void
}
