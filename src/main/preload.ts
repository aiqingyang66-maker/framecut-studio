import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { Bridge, UiEvent } from '../shared/bridge'
import type { GenerationProgress } from '../shared/generation'

const call = <T>(name: string, ...args: unknown[]): Promise<T> => ipcRenderer.invoke(`editor:${name}`, ...args)
const bridge: Bridge = {
  generationSettings: () => call('generation-settings'),
  saveGenerationSettings: (config, key, clear) => call('generation-save-settings', config, key, clear),
  generationCapabilities: () => call('generation-capabilities'),
  pickGenerationReference: (kind) => call('generation-pick', kind),
  startGeneration: (request) => call('generation-start', request),
  cancelGeneration: () => call('generation-cancel'),
  saveGeneratedFile: (id) => call('generation-save-result', id),
  onGenerationProgress: (listener) => {
    const wrapped = (_event: IpcRendererEvent, progress: GenerationProgress) => listener(progress)
    ipcRenderer.on('editor:generation-progress', wrapped)
    return () => ipcRenderer.off('editor:generation-progress', wrapped)
  },
  importVideos: () => call('import'),
  searchOnline: (input) => call('search-online', input),
  fetchOnlineAsset: (id) => call('fetch-online-asset', id),
  openOnlineSource: (id) => call('open-online-source', id),
  clapStatus: () => call('clap-status'),
  setupClap: () => call('clap-setup'),
  rankClap: (project, query) => call('clap-rank', project, query),
  relink: (asset) => call('relink', asset),
  proxy: (id) => call('proxy', id),
  importSubtitles: () => call('subtitles'),
  transcribe: (id) => call('transcribe', id),
  scanFaces: (asset) => call('scan-faces', asset),
  scanSpeakers: (id) => call('scan-speakers', id),
  trackOverlay: (project, effectId) => call('track-overlay', project, effectId),
  analyzeClip: (project, clipId) => call('analyze-clip', project, clipId),
  runQualityReview: (project, kind) => call('quality-review', project, kind),
  analyzeBeats: (project, clipId) => call('analyze-beats', project, clipId),
  repairFrame: (project, clipId, time) => call('repair-frame', project, clipId, time),
  processClip: (project, clipId, options) => call('process-clip', project, clipId, options),
  maskStillImage: () => call('mask-still-image'),
  separateStems: (project, clipId) => call('separate-stems', project, clipId),
  open: () => call('open'),
  save: (project, saveAs) => call('save', project, saveAs),
  reset: () => call('reset'),
  exportMovie: (project) => call('export', project),
  settings: () => call('settings'),
  saveSettings: (settings, key, clear) => call('save-settings', settings, key, clear),
  testModel: (settings, key, clear) => call('test-model', settings, key, clear),
  pickWhisper: (kind) => call('pick-whisper', kind),
  pickMediaModel: (field) => call('pick-media-model', field),
  pickPerception: (kind) => call('pick-perception', kind),
  testPerception: (settings, kind) => call('test-perception', settings, kind),
  chat: (project, context) => call('chat', project, context),
  cancel: (kind) => call('cancel', kind),
  onEvent: (listener) => {
    const wrapped = (_event: IpcRendererEvent, data: UiEvent) => listener(data)
    ipcRenderer.on('editor:event', wrapped)
    return () => ipcRenderer.off('editor:event', wrapped)
  },
}
contextBridge.exposeInMainWorld('framecut', bridge)
