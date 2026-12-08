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
export type Bridge = {
  importVideos: () => Promise<{ assets: Asset[]; errors: string[] }>
  relink: (asset: Asset) => Promise<Asset | null>
  proxy: (id: string) => Promise<void>
  importSubtitles: () => Promise<Transcript[] | null>
  transcribe: (id: string) => Promise<Transcript[]>
  analyzeClip: (project: Project, clipId: string) => Promise<ClipAnalysis>
  open: () => Promise<{ project: Project; name: string } | null>
  save: (project: Project, saveAs: boolean) => Promise<string | null>
  reset: () => Promise<void>
  exportMovie: (project: Project) => Promise<string | null>
  settings: () => Promise<Settings & { hasKey: boolean }>
  saveSettings: (settings: Settings, key: string, clear: boolean) => Promise<void>
  pickWhisper: (kind: 'exe' | 'model') => Promise<string | null>
  chat: (project: Project, context: AiContext) => Promise<{ project: Project; reply: string; edits: number }>
  cancel: (kind: 'ai' | 'export' | 'transcribe' | 'inspect') => Promise<void>
  onEvent: (listener: (event: UiEvent) => void) => () => void
}
