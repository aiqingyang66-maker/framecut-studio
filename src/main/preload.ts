import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { Bridge, UiEvent } from '../shared/bridge'

const call = <T>(name: string, ...args: unknown[]): Promise<T> => ipcRenderer.invoke(`editor:${name}`, ...args)
const bridge: Bridge = {
  promptCheck:()=>call('prompt-check'),capReveal:(id,f)=>call('cap-reveal',id,f),capPaths:()=>call('cap-paths'),capRun:(i)=>call('cap-run',i),capDiscover:(u)=>call('cap-discover',u),
  importVideos: () => call('import'),
  relink: (asset) => call('relink', asset),
  proxy: (id) => call('proxy', id),
  importSubtitles: () => call('subtitles'),
  derive: (id,mode) => call('derive',id,mode),
  transcribe: (id) => call('transcribe', id),
  open: () => call('open'),
  save: (project, saveAs) => call('save', project, saveAs),
  reset: () => call('reset'),
  exportMovie: (project) => call('export', project),
  settings: () => call('settings'),
  saveSettings: (settings, key, clear) => call('save-settings', settings, key, clear),
  pickWhisper: (kind) => call('pick-whisper', kind),
  chat: (project, context) => call('chat', project, context),
  cancel: (kind) => call('cancel', kind),
  onEvent: (listener) => {
    const wrapped = (_event: IpcRendererEvent, data: UiEvent) => listener(data)
    ipcRenderer.on('editor:event', wrapped)
    return () => ipcRenderer.off('editor:event', wrapped)
  },
}
contextBridge.exposeInMainWorld('framecut', bridge)
