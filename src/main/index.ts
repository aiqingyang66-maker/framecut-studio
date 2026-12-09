import { shell,app, BrowserWindow, dialog, ipcMain, protocol, safeStorage, type OpenDialogOptions } from 'electron'
import { createReadStream } from 'node:fs'
import { mkdir, mkdtemp, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, relative, extname, isAbsolute, join, resolve } from 'node:path'
import { Readable } from 'node:stream'
import { z } from 'zod'
import { processLabels, processModes, aiContextSchema, defaultSettings, settingsSchema, type Settings, type UiEvent } from '../shared/bridge'
import { freshProject,applyCommand,clipAt, assetSchema, parseSubtitles, readProject, type Asset } from '../shared/project'
import {executeCapability,discover,gateway} from './capability'
import {projectTools,readCapability,localIds} from '../shared/project-capabilities'
import {capRequest,type Settings as CapabilitySettings} from '../shared/bridge'
import { modelEndpoint, runAgent } from './agent'
import { audioExt, deriveMedia, scanAudio, compositionFrame, scanShots, checkVideoPath, exportMovie, grabFrame, inspectMedia, makeProxy, makeSounds, mediaTool } from './media'

protocol.registerSchemesAsPrivileged([
  { scheme: 'framecut-media', privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true } },
])
const supportedVideos = ['mp4', 'mov', 'mkv', 'webm', 'm4v', 'avi', 'mts']
const videoFilter = { name: '视频', extensions: [...supportedVideos,...audioExt] }
let window: BrowserWindow
let projectPath: string | null = null
let soundsPath: string
let proxiesPath: string
const assetPaths = new Map<string, string>()
const proxyPaths = new Map<string, string>()
const jobs = new Map<string, AbortController>()
const mimeTypes: Record<string, string> = {
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime',
  '.webm': 'video/webm', '.mkv': 'video/x-matroska', '.wav': 'audio/wav','.mp3':'audio/mpeg','.m4a':'audio/mp4','.aac':'audio/aac','.ogg':'audio/ogg','.flac':'audio/flac','.opus':'audio/ogg',
}

function remember(asset: Asset) {
  assetPaths.set(asset.id, asset.path)
  proxyPaths.delete(asset.id)
}

function registered(id: unknown) {
  const path = assetPaths.get(z.string().uuid().parse(id))
  if (!path) throw new Error('这个素材未导入或已失效')
  return path
}

async function openFile(options: OpenDialogOptions) {
  const result = await dialog.showOpenDialog(window, options)
  return result.canceled ? [] : result.filePaths
}

async function saveAtomic(path: string, data: string) {
  const partial = `${path}.${crypto.randomUUID()}.tmp`
  try {
    await writeFile(partial, data, 'utf8')
    await rename(partial, path)
  } finally {
    await rm(partial, { force: true })
  }
}

const loadConfig = async () => {
  try {
    const data = JSON.parse(await readFile(join(app.getPath('userData'), 'settings.json'), 'utf8'))
    return { settings: settingsSchema.parse(data.settings), encryptedKey: typeof data.key === 'string' ? data.key : '' }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { settings: defaultSettings, encryptedKey: '' }
    throw new Error('无法读取模型设置')
  }
}

function event(event: UiEvent) {
  if (!window.isDestroyed()) window.webContents.send('editor:event', event)
}

function handle(name: string, handler: (...args: unknown[]) => unknown) {
  ipcMain.handle(`editor:${name}`, (message, ...args: unknown[]) => {
    if (!window || message.sender !== window.webContents || message.senderFrame?.parent) {
      throw new Error('无法识别编辑器窗口')
    }
    return handler(...args)
  })
}

async function runJob<T>(name: string, action: (signal: AbortSignal) => Promise<T>) {
  if (jobs.has(name)) throw new Error('这项任务正在运行')
  const controller = new AbortController()
  jobs.set(name, controller)
  try {
    return await action(controller.signal)
  } catch (error) {
    if (controller.signal.aborted) throw new Error('已取消任务')
    throw error
  } finally {
    jobs.delete(name)
  }
}

async function serveMedia(request: Request) {
  const url = new URL(request.url)
  const key = url.pathname.slice(1)
  let file: string | undefined
  if (url.hostname === 'asset') file = assetPaths.get(key)
  if (url.hostname === 'proxy') file = proxyPaths.get(key)
  if (url.hostname === 'cue' && ['ding', 'hit', 'whoosh'].includes(key)) file = join(soundsPath, `${key}.wav`)
  if (!file) return new Response(null, { status: 404 })
  try {
    const info = await stat(file)
    if (!info.isFile() || !info.size) return new Response(null, { status: 404 })
    const headers = new Headers({
      'Content-Type': mimeTypes[extname(file).toLowerCase()] ?? 'application/octet-stream',
      'Accept-Ranges': 'bytes',
    })
    let start = 0
    let end = info.size - 1
    const range = request.headers.get('range')
    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range)
      if (!match || (!match[1] && !match[2])) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${info.size}` } })
      start = match[1] ? Number(match[1]) : Math.max(0, info.size - Number(match[2]))
      if (match[1] && match[2]) end = Math.min(end, Number(match[2]))
      if (start > end) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${info.size}` } })
      headers.set('Content-Range', `bytes ${start}-${end}/${info.size}`)
    }
    headers.set('Content-Length', String(end - start + 1))
    const body = request.method === 'HEAD' ? null : Readable.toWeb(createReadStream(file, { start, end })) as ReadableStream<Uint8Array>
    return new Response(body, { status: range ? 206 : 200, headers })
  } catch {
    return new Response(null, { status: 404 })
  }
}

async function runCap(input:unknown,settings:CapabilitySettings,signal:AbortSignal){
 const result=await executeCapability(input,{settings,directory:join(app.getPath('userData'),'ability-media'),script:join(__dirname,'offline.py'),source:registered,signal,
 confirm:async detail=>(await dialog.showMessageBox(window,{type:'question',message:'运行外部能力？',detail,buttons:['取消','允许一次'],defaultId:0,cancelId:0})).response===1})
 if(result.asset)remember(result.asset)
 return result
}
function registerHandlers() {
  handle('cap-reveal',async(id,format)=>{
    const path=join(app.getPath('userData'),'ability-media',z.string().uuid().parse(id)+'.'+z.enum(['glb','png']).parse(format))
    if(!(await stat(path)).isFile())throw Error('能力产物不存在');shell.showItemInFolder(path)
  })
  handle('prompt-check',()=>runJob('prompt-check',async signal=>{
    const {settings,encryptedKey}=await loadConfig()
    if(!settings.apiBase||!settings.model)throw Error('请先保存模型名和 API 基址')
    const origin=modelEndpoint(settings.apiBase).origin
    const consent=await dialog.showMessageBox(window,{type:'question',message:'发送提示词调用自检？',detail:'将向 '+origin+' 的 '+settings.model+' 发送已接入的剪辑提示词和虚构工程，可能产生模型费用。不发送你的工程、素材或聊天记录。',buttons:['取消','开始自检'],defaultId:0,cancelId:0})
    if(consent.response!==1)return '已取消，未发送。'
    const at=(20+Math.floor(Math.random()*55))/30
    const asset:Asset={id:crypto.randomUUID(),name:'样例',path:'synthetic-demo.mp4',duration:4,hasAudio:true,transcript:[{start:at,end:at+.5,text:'开箱'}]}
    const project=applyCommand({...freshProject(),assets:[asset]},'insert_clip',{assetId:asset.id})
    const calls:string[]=[]
    const r=await runAgent({project,settings:{...settings,allowFrames:false},key:encryptedKey?safeStorage.decryptString(Buffer.from(encryptedKey,'base64')):'',signal:AbortSignal.any([signal,AbortSignal.timeout(120000)]),
      context:{time:0,selection:null,history:[],prompt:'这是独立测试工程。请查台词，在说到「开箱」的句首添加文字为「开箱啦」的花字，同时加叮声。不要猜时间。'},
      progress:()=>{},frame:async()=>{throw Error('测试不读取文件')},onToolSuccess:n=>calls.push(n)})
    const ok=calls.some(n=>n==='get_transcript'||n==='read_transcript'||n==='search_assets')&&r.project.effects.some(e=>e.text==='开箱啦'&&Math.abs(e.start-at)<.001)&&r.project.sounds.some(s=>s.preset==='ding'&&Math.abs(s.start-at)<.001)
    return (ok?'通过：真实模型查台词并把花字和音效放在正确帧。':'未通过：真实模型未完成规定动作或落点不符。')+' 工具记录：'+(calls.join(' → ')||'未调用')
  }))
  handle('cap-paths',async()=>{
    const root=join('D:/Edigent','models'),python=join('D:/Edigent','runtime','python','python.exe')
    if(!await stat(join(root,'sensevoice-small','model.int8.onnx')).then(s=>s.isFile()).catch(()=>false) || !await stat(python).then(s=>s.isFile()).catch(()=>false))throw Error('未找到已知安装，请手动选择本机路径。')
    return {modelsDir:root,pythonExe:python}
  })
  handle('cap-discover',(url)=>discover(z.string().max(2048).parse(url)))
  handle('cap-run',q=>runJob('derive',async s=>runCap(q,(await loadConfig()).settings,s)))

  handle('import', async () => {
    const files = await openFile({ properties: ['openFile', 'multiSelections'], filters: [videoFilter] })
    const assets: Asset[] = []
    const errors: string[] = []
    for (const file of files) {
      try {
        const asset = await inspectMedia(file)
        remember(asset)
        assets.push(asset)
      } catch (error) {
        errors.push(`${basename(file)} · ${(error as Error).message}`)
      }
    }
    return { assets, errors }
  })
  handle('relink', async (value) => {
    const previous = assetSchema.parse(value)
    registered(previous.id)
    const [file] = await openFile({ properties: ['openFile'], filters: [videoFilter] })
    if (!file) return null
    const asset = await inspectMedia(file)
    if((asset.kind??"video")!==(previous.kind??"video"))throw new Error("替换素材类型不同")
    if (asset.duration + 1e-6 < previous.duration) throw new Error('替换素材比原视频短，可能导致已剪片段超出范围')
    const linked = { ...asset, id: previous.id, transcript: previous.transcript }
    const result = assetSchema.parse(linked)
    remember(result)
    return result
  })
  handle('proxy', async (id) => {
    const key = z.string().uuid().parse(id)
    const file = registered(key)
    await checkVideoPath(file)
    const output = join(proxiesPath, `${crypto.randomUUID()}.mp4`)
    try {
      await makeProxy(file, output)
      if (assetPaths.get(key) === file) proxyPaths.set(key, output)
    } catch (error) {
      await rm(output, { force: true })
      throw error
    }
  })
  handle('subtitles', async () => {
    const [path] = await openFile({ properties: ['openFile'], filters: [{ name: '字幕', extensions: ['srt', 'vtt'] }] })
    if (!path) return null
    if ((await stat(path)).size > 20 * 1024 * 1024) throw new Error('字幕文件过大')
    const buffer = await readFile(path)
    const utf16 = buffer[0] === 0xff && buffer[1] === 0xfe
    return parseSubtitles(buffer.toString(utf16 ? 'utf16le' : 'utf8'))
  })
  handle('derive',(id,value)=>runJob('derive', async signal=>{
    const input=registered(id), mode=z.enum(processModes).parse(value)
    const folder=join(app.getPath('userData'),'processed-media')
    await mkdir(folder,{recursive:true})
    const output=join(folder,crypto.randomUUID()+'.mp4')
    try{
      await deriveMedia(input,output,mode,signal)
      const a=await inspectMedia(output)
      a.name=basename(input)+' · '+processLabels[mode]
      remember(a)
      return a
    }catch(e){await rm(output,{force:true});throw e}
  }))
  handle('transcribe', (id) => runJob('transcribe', async (signal) => {
    const video = registered(id)
    await checkVideoPath(video)
    const { settings } = await loadConfig()
    if (!settings.whisperExe || !settings.whisperModel) throw new Error('请先在设置中选择 whisper.cpp 程序和模型')
    const workspace = await mkdtemp(join(tmpdir(), 'framecut-asr-'))
    try {
      const audio = join(workspace, 'audio.wav')
      const target = join(workspace, 'transcript')
      await mediaTool('ffmpeg', ['-v', 'error', '-nostdin', '-y', '-protocol_whitelist', 'file', '-i', video,
        '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', audio], 20 * 60_000, signal)
      await mediaTool(settings.whisperExe, ['-m', settings.whisperModel, '-f', audio, '-l', 'auto', '-osrt', '-of', target],
        90 * 60_000, signal)
      return parseSubtitles(await readFile(`${target}.srt`, 'utf8'))
    } finally {
      await rm(workspace, { force: true, recursive: true })
    }
  }))
  handle('open', async () => {
    const [path] = await openFile({ properties: ['openFile'], filters: [{ name: 'FrameCut 工程', extensions: ['json'] }] })
    if (!path) return null
    if ((await stat(path)).size > 100 * 1024 * 1024) throw new Error('工程文件过大')
    const project = readProject(JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, '')))
    for (const asset of project.assets) {
      if(!isAbsolute(asset.path)){
        const local=resolve(dirname(path),asset.path),rel=relative(dirname(path),local)
        if(!rel||rel.startsWith('..')||isAbsolute(rel))throw new Error('相对素材路径不能越出工程目录')
        asset.path=local
      }
      if (!isAbsolute(asset.path) || ![...supportedVideos,...audioExt].includes(extname(asset.path).slice(1).toLowerCase())) {
        throw new Error('工程包含无效的视频路径')
      }
    }
    projectPath = path
    assetPaths.clear()
    proxyPaths.clear()
    for (const asset of project.assets) remember(asset)
    return { project, name: basename(path) }
  })
  handle('save', async (value, saveAs) => {
    const project = readProject(value)
    let target = projectPath
    if (!target || saveAs === true) {
      const result = await dialog.showSaveDialog(window, {
        defaultPath: `${project.title.replace(/[<>:"/\\|?*]/g, '_')}.framecut.json`,
        filters: [{ name: 'FrameCut 工程', extensions: ['json'] }],
      })
      if (result.canceled || !result.filePath) return null
      target = result.filePath
      if (extname(target).toLowerCase() !== '.json') target += '.framecut.json'
    }
    const home=dirname(target)
    const assets=project.assets.map(a=>{
      const rel=relative(home,a.path)
      return rel && !rel.startsWith('..') && !isAbsolute(rel)?{...a,path:rel.split('\\').join('/')}:a
    })
    await saveAtomic(target, JSON.stringify({...project,assets}, null, 2))
    projectPath = target
    return basename(target)
  })
  handle('reset', () => {
    projectPath = null
    assetPaths.clear()
    proxyPaths.clear()
  })
  handle('export', (value) => runJob('export', async (signal) => {
    const project = readProject(value)
    const result = await dialog.showSaveDialog(window, {
      defaultPath: `${project.title.replace(/[<>:"/\\|?*]/g, '_')}.mp4`,
      filters: [{ name: 'MP4 视频', extensions: ['mp4'] }],
    })
    if (result.canceled || !result.filePath) return null
    signal.throwIfAborted()
    const output = extname(result.filePath).toLowerCase() === '.mp4' ? result.filePath : `${result.filePath}.mp4`
    const destination = await realpath(output).catch(() => resolve(output))
    for (const asset of project.assets) {
      if (assetPaths.get(asset.id) !== asset.path) throw new Error('请重新导入或链接素材')
      const source = await realpath(asset.path).catch(() => resolve(asset.path))
      if (source.toLowerCase() === destination.toLowerCase()) throw new Error('导出位置不能覆盖原素材')
    }
    await exportMovie(project, output, soundsPath, signal, (progress) => event({ type: 'export', progress }))
    return output
  }))
  handle('settings', async () => {
    const config = await loadConfig()
    return { ...config.settings, hasKey: Boolean(config.encryptedKey) }
  })
  handle('pick-whisper', async (value) => {
    const kind = z.enum(['exe', 'model']).parse(value)
    const [path] = await openFile({ properties: ['openFile'], filters: kind === 'exe'
      ? [{ name: 'whisper.cpp CLI', extensions: ['exe'] }]
      : [{ name: 'Whisper 模型', extensions: ['bin'] }] })
    return path ?? null
  })
  handle('save-settings', async (value, keyValue, clear) => {
    const settings: Settings = settingsSchema.parse(value)
    const key = z.string().trim().max(4096).parse(keyValue)
    if(settings.workerUrl)gateway(settings.workerUrl,'capabilities')
    if (settings.apiBase) modelEndpoint(settings.apiBase)
    const old = await loadConfig()
    if ([settings.whisperExe, settings.whisperModel].some((p) => p && !isAbsolute(p))) throw new Error('请选择完整的本地路径')
    if (key && !safeStorage.isEncryptionAvailable()) throw new Error('Windows 密钥存储当前不可用')
    const encryptedKey = key ? safeStorage.encryptString(key).toString('base64')
      : clear === true || old.settings.apiBase !== settings.apiBase ? '' : old.encryptedKey
    await saveAtomic(join(app.getPath('userData'), 'settings.json'), JSON.stringify({ settings, key: encryptedKey }))
  })
  handle('chat', (value, ctx) => runJob('ai', async (signal) => {
    const project = readProject(value)
    const context = aiContextSchema.parse(ctx)
    const config = await loadConfig()
    const local=localIds
    const external=config.settings.workerUrl?await discover(config.settings.workerUrl).catch(()=>[]):[]
    return runAgent({
      capabilities:{local,external,invoke:async(input,edited)=>{
        const q=capRequest.parse(input)
        if(q.assetId && !edited.assets.some(a=>a.id===q.assetId && assetPaths.get(a.id)===a.path))throw Error('不属于当前工程的素材')
        if(q.id==='cap01' && edited.locked.includes('captions'))throw Error('字幕轨已锁定')
        if(!q.external&&projectTools[q.id])return readCapability(edited,q)
        return runCap(q,config.settings,signal)
      }},
      project, context, settings: config.settings,
      key: config.encryptedKey ? safeStorage.decryptString(Buffer.from(config.encryptedKey, 'base64')) : '',
      signal,
      composed: async (edited,time,s) => {
        if(edited.assets.some(a=>assetPaths.get(a.id)!==a.path))throw new Error('素材未获准读取')
        return compositionFrame(edited,time,s)
      },
      audio: async (id,from,duration,s) => {
        const asset=project.assets.find(a=>a.id===id)
        if(!asset?.hasAudio || assetPaths.get(id)!==asset.path) throw new Error('音轨不存在或素材未获准读取')
        return scanAudio(asset.path,from,duration,s)
      },
      scan: async (id,from,duration,s) => {
        const asset=project.assets.find(a=>a.id===id)
        if(!asset || assetPaths.get(id)!==asset.path) throw new Error('素材未获准读取')
        return scanShots(asset.path,from,duration,s)
      },
      frame: async (path, time, frameSignal) => {
        if (!project.assets.some((asset) => asset.path === path && assetPaths.get(asset.id) === path)) {
          throw new Error('素材已失效，请重新链接')
        }
        return grabFrame(path, time, frameSignal)
      },
      progress: (message) => event({ type: 'ai', message }),
    })
  }))
  handle('cancel', (kind) => jobs.get(z.enum(['ai', 'export', 'transcribe','derive']).parse(kind))?.abort())
}

void app.whenReady().then(async () => {
  soundsPath = join(app.getPath('userData'), 'sounds-v1')
  proxiesPath = await mkdtemp(join(app.getPath('temp'), 'framecut-proxy-'))
  await mkdir(app.getPath('userData'), { recursive: true })
  await makeSounds(soundsPath)
  protocol.handle('framecut-media', serveMedia)
  registerHandlers()

  window = new BrowserWindow({
    title: 'FrameCut Studio', width: 1536, height: 960, minWidth: 1080, minHeight: 710,
    backgroundColor: '#121218', autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, preload: join(__dirname, 'preload.cjs') },
  })
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', (navigation) => navigation.preventDefault())
  window.webContents.on('will-prevent-unload', (close) => {
    const discard = dialog.showMessageBoxSync(window, {
      type: 'warning', message: '还有未保存的修改。退出并放弃这些修改？',
      buttons: ['继续编辑', '退出'], defaultId: 0, cancelId: 0,
    })
    if (discard === 1) close.preventDefault()
  })
  await window.loadFile(join(__dirname, '../renderer/index.html'))
}).catch((error: Error) => {
  dialog.showErrorBox('FrameCut Studio 无法启动', error.message)
  app.exit(1)
})

app.on('window-all-closed', () => app.quit())
app.on('before-quit', () => {
  for (const job of jobs.values()) job.abort()
})
app.on('will-quit', () => {
  if (proxiesPath) void rm(proxiesPath, { recursive: true, force: true }).catch(() => {})
})
