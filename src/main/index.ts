import { app, BrowserWindow, dialog, ipcMain, protocol, safeStorage, shell, type OpenDialogOptions } from 'electron'
import { createReadStream } from 'node:fs'
import { mkdir, mkdtemp, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, extname, isAbsolute, join, resolve } from 'node:path'
import { Readable } from 'node:stream'
import { z } from 'zod'
import { aiContextSchema, defaultSettings, qualityReviewKind, settingsSchema, supportsGeminiVideo, transcriptionProvider, type Settings, type UiEvent } from '../shared/bridge'
import { clapQuerySchema } from '../shared/clap'
import { assetSchema, clipAt, clipLayout, parseSubtitles, readProject, type Asset, type Project } from '../shared/project'
import { faceReviewDataSchema, reviewFaceObstructions } from '../shared/face-review'
import { derivativeLabel, derivativeSchema, mediaModelFields } from '../shared/media-edit'
import { runAgent } from './agent'
import { analyzeBeatReference } from './beat-analysis'
import { registerGenerationHandlers } from './generation-ipc'
import { prepareGeminiVideo, understandGeminiVideo } from './gemini-video'
import { createModel, modelEndpoint, testModelConnection } from './model'
import { reviewSubtitlesWithModel } from './subtitle-review'
import { hasSenseVoice, probeSpeakerModel, speakerSegments, transcribeSenseVoice } from './sensevoice'
import { analyzeVideoClip, audioExtensions, checkAudioPath, checkVideoPath, exportMovie, grabFrame, inspectAudio, inspectMedia, makeProxy, makeSounds, mediaTool } from './media'
import { onlineLibrary, storeOnlineAsset } from './online'
import { clapStatus, rankMusic, setupClap } from './clap'
import { detectBeatCuts } from './media-beats'
import { renderMediaDerivative } from './media-derivatives'
import { renderSuperResolution } from './super-resolution'
import { configuredMediaModels, maskStillImage, separateClipStems } from './media-models'
import { perceptionModelAvailability, perceptionWorkspace, prepareSpeakerModels, scanFaces, testFaces, trackOverlay } from './perception'
import { checkWhisperModel, testFasterWhisper, transcribeFasterWhisper } from './perception-whisper'

protocol.registerSchemesAsPrivileged([
  { scheme: 'framecut-media', privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true } },
])
const supportedVideos = ['mp4', 'mov', 'mkv', 'webm', 'm4v', 'avi', 'mts']
const videoFilter = { name: '视频', extensions: supportedVideos }
const audioFilter = { name: '音频', extensions: audioExtensions }
const mediaFilter = { name: '视频或音频', extensions: [...supportedVideos, ...audioExtensions] }
const online = onlineLibrary()
let window: BrowserWindow
let projectPath: string | null = null
let soundsPath: string
let proxiesPath: string
const assetPaths = new Map<string, string>()
const proxyPaths = new Map<string, string>()
const jobs = new Map<string, AbortController>()
const localModels = () => join(app.isPackaged ? process.resourcesPath : join(app.getAppPath(), '.models'), 'SenseVoiceSmall')
const clapDirectory = () => join(app.getPath('userData'), 'clap')
const defaultPerceptionModels = () => join(app.isPackaged ? process.resourcesPath : join(app.getAppPath(), '.models'), 'Perception')
const perceptionConfig = (settings: Settings) => ({ ...settings, perceptionModels: settings.perceptionModels || defaultPerceptionModels() })
const mimeTypes: Record<string, string> = {
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime',
  '.webm': 'video/webm', '.mkv': 'video/x-matroska', '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.flac': 'audio/flac', '.ogg': 'audio/ogg', '.opus': 'audio/ogg',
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

function registeredClip(project: Project, id: string) {
  const clip = clipLayout(project).find((item) => item.id === id)
  if (!clip) throw new Error('请选中要分析的视频片段')
  const asset = project.assets.find((item) => item.id === clip.assetId)
  const path = registered(clip.assetId)
  if (path !== asset?.path) throw new Error('素材已失效，请重新链接')
  return { path, clip, asset }
}

function analyzeClip(project: Project, id: string, signal: AbortSignal) {
  const { path, clip } = registeredClip(project, id)
  return analyzeVideoClip(path, clip, signal)
}

async function chooseProcessedOutput(name: string, ext: string, additionalSources: string[] = []) {
  const result = await dialog.showSaveDialog(window, {
    defaultPath: `${name}.${ext}`, filters: [{ name: ext.toUpperCase(), extensions: [ext] }],
  })
  if (result.canceled || !result.filePath) return null
  const output = extname(result.filePath).toLowerCase() === `.${ext}` ? result.filePath : `${result.filePath}.${ext}`
  const canonical = async (file: string) => (await realpath(file).catch(() => resolve(file))).toLowerCase()
  const destination = await canonical(output)
  for (const source of [...assetPaths.values(), ...additionalSources]) {
    if (await canonical(source) === destination) throw new Error('输出位置不能覆盖原素材')
  }
  return output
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

const apiKeySchema = z.string().trim().max(4096)
function getApiKey(settings: Settings, stored: Awaited<ReturnType<typeof loadConfig>>, entered = '', clear = false) {
  if (settings.modelProvider !== 'openai') return ''
  if (entered) return entered
  if (clear || settings.apiBase !== stored.settings.apiBase || !stored.encryptedKey) return ''
  return safeStorage.decryptString(Buffer.from(stored.encryptedKey, 'base64'))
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

function registerHandlers() {
  registerGenerationHandlers(handle, () => window, remember)
  handle('clap-status', () => clapStatus(clapDirectory()))
  handle('clap-setup', () => runJob('clap', (signal) => setupClap(clapDirectory(), signal)))
  handle('clap-rank', (value, input) => runJob('clap', (signal) => {
    const { assets } = readProject(value)
    const registeredAudio = assets.filter((asset) => asset.hasAudio && assetPaths.get(asset.id) === asset.path)
    return rankMusic(clapDirectory(), clapQuerySchema.parse(input), registeredAudio, signal)
  }))
  handle('search-online', (input) => runJob('search-online', () => online.search(input)))
  handle('fetch-online-asset', (id) => runJob('fetch-online-asset', async () => {
    const entry = online.get(z.string().uuid().parse(id))
    const asset = await storeOnlineAsset(entry, join(app.getPath('userData'), 'online-assets'))
    remember(asset)
    return asset
  }))
  handle('open-online-source', async (id) => {
    const entry = online.get(z.string().uuid().parse(id))
    await shell.openExternal(entry.result.sourceUrl)
  })
  handle('import', async () => {
    const files = await openFile({ properties: ['openFile', 'multiSelections'], filters: [mediaFilter] })
    const assets: Asset[] = []
    const errors: string[] = []
    for (const file of files) {
      try {
        const asset = await (audioExtensions.includes(extname(file).slice(1).toLowerCase()) ? inspectAudio(file) : inspectMedia(file))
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
    const audio = previous.kind === 'audio'
    const [file] = await openFile({ properties: ['openFile'], filters: [audio ? audioFilter : videoFilter] })
    if (!file) return null
    const asset = await (audio ? inspectAudio(file) : inspectMedia(file))
    if (asset.duration + 1e-6 < previous.duration) throw new Error('替换文件比原素材短，可能导致已剪片段超出范围')
    const linked = { ...previous, path: asset.path, hasAudio: asset.hasAudio }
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
  handle('transcribe', (id) => runJob('transcribe', async (signal) => {
    const media = registered(id)
    await (audioExtensions.includes(extname(media).slice(1).toLowerCase()) ? checkAudioPath(media) : checkVideoPath(media))
    const { settings } = await loadConfig()
    const provider = transcriptionProvider(settings)
    const senseVoice = provider === 'sensevoice'
    const models = localModels()
    if (senseVoice && !await hasSenseVoice(models)) throw new Error('未找到 SenseVoiceSmall 模型。请使用完整 Windows 便携版，或在源码目录运行 npm run models:download')
    if (provider === 'whisper-cpp' && (!settings.whisperExe || !settings.whisperModel)) throw new Error('请先在设置中选择 whisper.cpp 程序和模型')
    if (provider === 'faster-whisper') await checkWhisperModel(settings.fasterWhisperModel)
    const workspace = await mkdtemp(join(tmpdir(), 'framecut-asr-'))
    try {
      const audio = join(workspace, senseVoice ? 'audio.pcm' : 'audio.wav')
      const target = join(workspace, 'transcript')
      const format = senseVoice ? ['-af', 'aresample=async=1:first_pts=0', '-f', 's16le']
        : provider === 'faster-whisper' ? ['-af', 'aresample=async=1:first_pts=0'] : []
      await mediaTool('ffmpeg', ['-v', 'error', '-nostdin', '-y', '-protocol_whitelist', 'file', '-i', media,
        '-map', '0:a:0', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', ...format, audio], 20 * 60_000, signal)
      if (senseVoice) return await transcribeSenseVoice(audio, models, signal)
      if (provider === 'faster-whisper') return await transcribeFasterWhisper(audio, settings, signal)
      await mediaTool(settings.whisperExe, ['-m', settings.whisperModel, '-f', audio, '-l', 'auto', '-osrt', '-of', target],
        90 * 60_000, signal)
      return parseSubtitles(await readFile(`${target}.srt`, 'utf8'))
    } finally {
      await rm(workspace, { force: true, recursive: true })
    }
  }))
  handle('analyze-clip', (value, id) => runJob('inspect', (signal) => analyzeClip(
    readProject(value), z.string().uuid().parse(id), signal,
  )))
  handle('quality-review', (value, action) => runJob('inspect', async (signal) => {
    const project = readProject(value)
    const kind = qualityReviewKind.parse(action)
    if (kind === 'model-subtitles') {
      const config = await loadConfig()
      return reviewSubtitlesWithModel(project, createModel(config.settings, getApiKey(config.settings, config)), signal)
    }
    const [path] = await openFile({ properties: ['openFile'], filters: kind === 'faces'
      ? [{ name: '人脸框 JSON', extensions: ['json'] }]
      : [{ name: '参考音频', extensions: ['wav', 'mp3', 'flac', 'aac', 'm4a', 'ogg', 'opus', 'mp4', 'mov'] }],
    })
    if (!path) return null
    signal.throwIfAborted()
    if (kind === 'beats') return analyzeBeatReference(project, path, signal)
    if ((await stat(path)).size > 32 * 1024 * 1024) throw new Error('人脸框文件超过 32 MB，请选用较低采样频率')
    const json = await readFile(path, { encoding: 'utf8', signal })
    let data
    try {
      data = faceReviewDataSchema.parse(JSON.parse(json.replace(/^\uFEFF/, '')))
    } catch {
      throw new Error('无法读取人脸框 JSON。请检查版本、素材 ID、采样时间顺序和归一化坐标')
    }
    return reviewFaceObstructions(project, data)
  }))
  handle('analyze-beats', (value, id) => runJob('inspect', (signal) => {
    const { path, clip, asset } = registeredClip(readProject(value), z.string().uuid().parse(id))
    if (!asset.hasAudio) throw new Error('所选视频没有音轨')
    return detectBeatCuts(path, clip, signal)
  }))
  handle('repair-frame', (value, id, position) => runJob('inspect', (signal) => {
    const { path, clip } = registeredClip(readProject(value), z.string().uuid().parse(id))
    const time = z.number().min(0).parse(position)
    const selected = Math.max(clip.from, Math.min(clip.to - clip.speed / 30, clip.from + (time - clip.start) * clip.speed))
    return grabFrame(path, selected, signal)
  }))
  handle('process-clip', (value, id, rawOptions) => runJob('inspect', async (signal) => {
    const { path, clip } = registeredClip(readProject(value), z.string().uuid().parse(id))
    const options = derivativeSchema.parse(rawOptions)
    const output = await chooseProcessedOutput(`${basename(path, extname(path))}-${derivativeLabel[options.kind]}`, 'mp4')
    if (!output) return null
    signal.throwIfAborted()
    if (options.kind === 'superres') await renderSuperResolution(path, clip, output, (await loadConfig()).settings, signal)
    else await renderMediaDerivative(path, clip, options, output, signal)
    const asset = await inspectMedia(output)
    remember(asset)
    return asset
  }))
  handle('mask-still-image', () => runJob('inspect', async (signal) => {
    const { settings } = await loadConfig()
    if (!(await configuredMediaModels(settings)).masking) throw new Error('请先在设置 → 本地素材模型中配置 U²-Net')
    const [source] = await openFile({ properties: ['openFile'], filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp'] }] })
    if (!source) return null
    const output = await chooseProcessedOutput(`${basename(source, extname(source))}-抠像`, 'png', [source])
    if (!output) return null
    signal.throwIfAborted()
    await maskStillImage(source, output, settings, signal)
    return output
  }))
  handle('separate-stems', (value, id) => runJob('inspect', async (signal) => {
    const { path, clip, asset } = registeredClip(readProject(value), z.string().uuid().parse(id))
    if (!asset.hasAudio) throw new Error('所选视频没有音轨')
    const { settings } = await loadConfig()
    if (!(await configuredMediaModels(settings)).stems) throw new Error('请先在设置 → 本地素材模型中配置 Spleeter')
    const [directory] = await openFile({ title: '选择人声与伴奏 WAV 的输出目录', properties: ['openDirectory', 'createDirectory'] })
    if (!directory) return null
    signal.throwIfAborted()
    return separateClipStems(path, clip, directory, settings, signal)
  }))
  handle('scan-faces', (value) => runJob('inspect', async (signal) => {
    const asset = assetSchema.parse(value)
    if (registered(asset.id) !== asset.path) throw new Error('素材已失效，请重新链接')
    const verified = await inspectMedia(asset.path)
    return scanFaces({ ...asset, duration: verified.duration }, perceptionConfig((await loadConfig()).settings), signal)
  }))
  handle('scan-speakers', (id) => runJob('inspect', async (signal) => {
    const video = registered(id)
    await (audioExtensions.includes(extname(video).slice(1).toLowerCase()) ? checkAudioPath(video) : checkVideoPath(video))
    const { settings } = await loadConfig()
    return perceptionWorkspace(async (cwd) => {
      await prepareSpeakerModels(perceptionConfig(settings).perceptionModels, localModels(), cwd)
      const audio = join(cwd, 'audio.pcm')
      await mediaTool('ffmpeg', ['-v', 'error', '-nostdin', '-protocol_whitelist', 'file', '-i', video,
        '-map', '0:a:0', '-af', 'aresample=async=1:first_pts=0', '-ac', '1', '-ar', '16000', '-f', 's16le', audio],
      20 * 60_000, signal)
      return speakerSegments(audio, cwd, signal)
    })
  }))
  handle('track-overlay', (value, effectId) => runJob('inspect', async (signal) => {
    const project = readProject(value)
    const id = z.string().uuid().parse(effectId)
    const effect = project.effects.find((item) => item.id === id)
    if (!effect || project.locked.includes('effects')) throw new Error('请选中可编辑的包装')
    const clip = clipAt(project, effect.start)
    const asset = project.assets.find((item) => item.id === clip?.assetId)
    if (!asset || registered(asset.id) !== asset.path) throw new Error('请把包装的起点放在已链接的视频片段内')
    await checkVideoPath(asset.path)
    return trackOverlay(project, effect, asset, perceptionConfig((await loadConfig()).settings), signal)
  }))
  handle('open', async () => {
    const [path] = await openFile({ properties: ['openFile'], filters: [{ name: 'FrameCut 工程', extensions: ['json'] }] })
    if (!path) return null
    if ((await stat(path)).size > 100 * 1024 * 1024) throw new Error('工程文件过大')
    const project = readProject(JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, '')))
    for (const asset of project.assets) {
      const extensions = asset.kind === 'audio' ? audioExtensions : supportedVideos
      if (!isAbsolute(asset.path) || !extensions.includes(extname(asset.path).slice(1).toLowerCase())) {
        throw new Error('工程包含无效的素材路径')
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
    await saveAtomic(target, JSON.stringify(project, null, 2))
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
    const fonts = app.isPackaged
      ? join(process.resourcesPath, 'app.asar.unpacked/build/renderer/edigent/fonts')
      : join(__dirname, '../renderer/edigent/fonts')
    await exportMovie(project, output, soundsPath, signal, (progress) => event({ type: 'export', progress }), fonts)
    return output
  }))
  handle('settings', async () => {
    const config = await loadConfig()
    const [hasSpeech, defaultPerception] = await Promise.all([hasSenseVoice(localModels()), perceptionModelAvailability(defaultPerceptionModels())])
    return { ...config.settings, hasKey: Boolean(config.encryptedKey), hasSenseVoice: hasSpeech, defaultPerception,
      mediaModels: await configuredMediaModels(config.settings) }
  })
  handle('pick-media-model', async (value) => {
    const field = z.enum(mediaModelFields).parse(value)
    const [file] = await openFile(field === 'spleeterModelDir' ? { properties: ['openDirectory'] } : {
      properties: ['openFile'],
      filters: field === 'u2netModel' ? [{ name: 'ONNX 模型', extensions: ['onnx'] }]
        : field === 'superresModel' ? [{ name: 'FSRCNN 模型', extensions: ['pb'] }] : [{ name: '程序', extensions: ['exe'] }],
    })
    return file ?? null
  })
  handle('pick-whisper', async (value) => {
    const kind = z.enum(['exe', 'model']).parse(value)
    const [path] = await openFile({ properties: ['openFile'], filters: kind === 'exe'
      ? [{ name: 'whisper.cpp CLI', extensions: ['exe'] }]
      : [{ name: 'Whisper 模型', extensions: ['bin'] }] })
    return path ?? null
  })
  handle('pick-perception', async (value) => {
    const kind = z.enum(['python', 'models', 'faster-whisper']).parse(value)
    const [path] = await openFile(kind === 'python'
      ? { properties: ['openFile'], filters: [{ name: 'Python', extensions: ['exe'] }] }
      : { properties: ['openDirectory'] })
    return path ?? null
  })
  handle('test-perception', (value, kind) => runJob('model-test', async (signal) => {
    const settings = perceptionConfig(settingsSchema.parse(value))
    const test = z.enum(['faces', 'speakers', 'faster-whisper']).parse(kind)
    if (test === 'faces') await testFaces(settings, signal)
    else if (test === 'faster-whisper') await testFasterWhisper(settings, signal)
    else await perceptionWorkspace(async (cwd) => {
      await prepareSpeakerModels(settings.perceptionModels, localModels(), cwd)
      await probeSpeakerModel(cwd, signal)
    })
  }))
  handle('save-settings', async (value, keyValue, clear) => {
    const settings: Settings = settingsSchema.parse(value)
    const key = apiKeySchema.parse(keyValue)
    if (settings.apiBase) modelEndpoint(settings.apiBase)
    const old = await loadConfig()
    if ([settings.whisperExe, settings.whisperModel, settings.localPython, settings.perceptionModels, settings.fasterWhisperModel]
      .some((p) => p && !isAbsolute(p))) throw new Error('请选择完整的本地路径')
    if (key && !safeStorage.isEncryptionAvailable()) throw new Error('Windows 密钥存储当前不可用')
    const encryptedKey = key ? safeStorage.encryptString(key).toString('base64')
      : clear === true || old.settings.apiBase !== settings.apiBase ? '' : old.encryptedKey
    await saveAtomic(join(app.getPath('userData'), 'settings.json'), JSON.stringify({ settings, key: encryptedKey }))
  })
  handle('test-model', (value, keyValue, clear) => runJob('model-test', async (signal) => {
    const settings = settingsSchema.parse(value)
    const key = getApiKey(settings, await loadConfig(), apiKeySchema.parse(keyValue), clear === true)
    await testModelConnection(createModel(settings, key), signal)
  }))
  handle('chat', (value, ctx) => runJob('ai', async (signal) => {
    const project = readProject(value)
    const context = aiContextSchema.parse(ctx)
    const config = await loadConfig()
    const key = getApiKey(config.settings, config)
    let videoEvidence: Parameters<typeof runAgent>[0]['videoEvidence']
    if (context.includeSelectedVideo) {
      if (!config.settings.allowVideo || !supportsGeminiVideo(config.settings) || !key) {
        throw new Error('请配置 Gemini API 密钥并开启选中片段的发送权限')
      }
      const clip = context.selection?.track === 'video' && clipLayout(project).find((item) => item.id === context.selection?.id)
      if (!clip) throw new Error('请选中要发送的视频片段')
      const path = registered(clip.assetId)
      if (!project.assets.some((asset) => asset.id === clip.assetId && asset.path === path)) {
        throw new Error('素材已失效，请重新链接')
      }
      event({ type: 'ai', message: '正在准备选中片段…' })
      const { video, seconds } = await prepareGeminiVideo(path, clip, signal)
      event({ type: 'ai', message: 'Gemini 正在分析视频和声音…' })
      const observations = await understandGeminiVideo(config.settings, key, video, context.prompt, signal)
      videoEvidence = { observations, timelineStart: clip.start, sourceSeconds: seconds, speed: clip.speed }
    }
    return runAgent({
      project, context, settings: config.settings,
      key, videoEvidence,
      signal,
      analyze: async (working, id) => {
        try {
          return await analyzeClip(working, id, signal)
        } catch {
          signal.throwIfAborted()
          throw new Error('无法分析这个片段，请检查素材、片段时长和 FFmpeg')
        }
      },
      frame: async (path, time, frameSignal) => {
        if (!project.assets.some((asset) => asset.path === path && assetPaths.get(asset.id) === path)) {
          throw new Error('素材已失效，请重新链接')
        }
        try {
          return await grabFrame(path, time, frameSignal)
        } catch {
          frameSignal.throwIfAborted()
          throw new Error('无法提取画面，请检查素材和 FFmpeg')
        }
      },
      progress: (message) => event({ type: 'ai', message }),
    })
  }))
  handle('cancel', (kind) => jobs.get(z.enum(['ai', 'export', 'transcribe', 'inspect', 'model-test', 'clap']).parse(kind))?.abort())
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
    icon: join(__dirname, '../renderer/edigent/icon.ico'), backgroundColor: '#121316', autoHideMenuBar: true,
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
