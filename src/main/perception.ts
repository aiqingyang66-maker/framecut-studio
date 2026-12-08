import { execFile } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { promisify } from 'node:util'
import { z } from 'zod'
import { canvasSize, clipAt, clipCamera, type Asset, type Effect, type Project } from '../shared/project'
import { faceBoxSchema, faceScanSchema, faceTrackSchema } from '../shared/perception'
import { mediaTool } from './media'

const run = promisify(execFile)
const faceFiles = ['face_detection_yunet_2023mar.onnx', 'face_recognition_sface_2021dec.onnx']
export const speakerModelFile = 'campplus.onnx'
export const isFile = (file: string) => stat(file).then((info) => info.isFile(), () => false)
const bundledWorker = (name: string) => join(__dirname, 'perception', name)
const maxFrames = 1200

export async function perceptionModelAvailability(directory: string) {
  if (!isAbsolute(directory)) return { faceModels: false, speakerModel: false }
  const [yunet, sface, speakerModel] = await Promise.all([...faceFiles, speakerModelFile].map((file) => isFile(join(directory, file))))
  return { faceModels: yunet && sface, speakerModel }
}

export async function prepareSpeakerModels(directory: string, senseVoice: string, cwd: string) {
  if (!isAbsolute(directory)) throw new Error('请在设置中选择 CAMPPlus 模型所在的文件夹')
  const campPlus = join(directory, speakerModelFile)
  const vad = join(senseVoice, 'silero_vad.onnx')
  if (!await isFile(campPlus)) throw new Error(`未找到模型 ${speakerModelFile}`)
  if (!await isFile(vad)) throw new Error('未找到 Silero VAD 模型。请使用完整便携版或下载随包模型')
  await Promise.all([copyFile(campPlus, join(cwd, speakerModelFile)), copyFile(vad, join(cwd, 'silero_vad.onnx'))])
}

type FaceConfig = { localPython: string; perceptionModels: string }

export async function runPython(python: string, name: 'faces.py' | 'whisper.py', cwd: string, args: string[], signal: AbortSignal, timeout: number) {
  if (!isAbsolute(python) || !await isFile(python)) throw new Error('请在设置中选择本地 Python 环境的 python.exe')
  await copyFile(bundledWorker(name), join(cwd, name))
  try {
    await run(python, ['-I', '-X', 'utf8', name, ...args], {
      cwd, timeout, windowsHide: true, signal, maxBuffer: 1024 * 1024,
    })
  } catch (error) {
    if (signal.aborted) throw signal.reason
    const detail = (error as { stderr?: string }).stderr?.trim().split(/\r?\n/).at(-1)
    throw new Error(detail || (error as Error).message)
  }
}

export async function perceptionWorkspace<T>(callback: (cwd: string) => Promise<T>) {
  const cwd = await mkdtemp(join(tmpdir(), 'framecut-perception-'))
  try {
    return await callback(cwd)
  } finally {
    await rm(cwd, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
  }
}

async function prepareModels(config: FaceConfig, cwd: string) {
  if (!isAbsolute(config.perceptionModels)) throw new Error('请在设置中选择 YuNet 和 SFace 模型所在的文件夹')
  await mkdir(join(cwd, 'models'))
  for (const file of faceFiles) {
    const path = join(config.perceptionModels, file)
    if (!await isFile(path)) throw new Error(`未找到模型 ${file}`)
    // OpenCV's Windows ONNX loader has limited support for Unicode in absolute paths.
    await copyFile(path, join(cwd, 'models', file))
  }
}

export function testFaces(config: FaceConfig, signal: AbortSignal) {
  return perceptionWorkspace(async (cwd) => {
    await prepareModels(config, cwd)
    await runPython(config.localPython, 'faces.py', cwd, ['probe', 'models'], signal, 30_000)
    await mediaTool('ffmpeg', ['-version'], 10_000, signal)
  })
}

async function sampleVideo({ video, cwd, start, duration, rate, limit, canvas, signal }: {
  video: string; cwd: string; start: number; duration: number; rate: string; limit: number;
  canvas: { width: number; height: number }; signal: AbortSignal;
}) {
  const { width, height } = canvas
  await mkdir(join(cwd, 'frames'))
  await mediaTool('ffmpeg', ['-v', 'error', '-nostdin', '-ss', String(start), '-t', String(duration), '-protocol_whitelist', 'file', '-i', video,
    '-vf', `fps=${rate}:start_time=0:round=up,scale=${width}:${height}:force_original_aspect_ratio=decrease:force_divisible_by=2:reset_sar=1,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2`,
    '-frames:v', String(limit), '-threads', '1', '-q:v', '3', join(cwd, 'frames', '%05d.jpg')], 30 * 60_000, signal)
  if (!await isFile(join(cwd, 'frames', '00001.jpg'))) throw new Error('选定时间范围内没有可分析的视频帧')
}

async function displaySize(video: string, signal: AbortSignal) {
  // Read the autorotated source after resetting SAR, matching preview and export geometry.
  const { stdout } = await mediaTool('ffprobe', ['-v', 'error', '-protocol_whitelist', 'file',
    '-select_streams', 'v:0', '-show_entries', 'stream=width,height,sample_aspect_ratio:stream_side_data=rotation', '-of', 'json', video], 30_000, signal)
  const stream = z.object({ width: z.number().positive(), height: z.number().positive(),
    sample_aspect_ratio: z.string().optional(), side_data_list: z.array(z.object({ rotation: z.number().optional() })).optional(),
  }).array().nonempty().parse(JSON.parse(stdout.toString()).streams)[0]
  const [numerator, denominator] = stream.sample_aspect_ratio?.split(':').map(Number) ?? []
  const ratio = numerator > 0 && denominator > 0 ? numerator / denominator : 1
  const rotate = stream.side_data_list?.some(({ rotation }) => Math.abs(rotation ?? 0) % 180 === 90)
  const width = rotate ? stream.height : stream.width * ratio
  const height = rotate ? stream.width * ratio : stream.height
  const scale = Math.min(1, 960 / Math.max(width, height))
  return { width: Math.max(2, Math.round(width * scale / 2) * 2), height: Math.max(2, Math.round(height * scale / 2) * 2) }
}

export function scanFaces(asset: Asset, config: FaceConfig, signal: AbortSignal) {
  return perceptionWorkspace(async (cwd) => {
    await prepareModels(config, cwd)
    const interval = Math.max(1, Math.ceil(asset.duration / maxFrames))
    const canvas = await displaySize(asset.path, signal)
    await sampleVideo({ video: asset.path, cwd, start: 0, duration: asset.duration, rate: `1/${interval}`, limit: maxFrames, canvas, signal })
    await runPython(config.localPython, 'faces.py', cwd, ['scan', 'models'], signal, 30 * 60_000)
    const boxes = z.array(z.object({ index: z.number().int().nonnegative() }).passthrough())
      .parse(JSON.parse(await readFile(join(cwd, 'result.json'), 'utf8')))
      .map(({ index, ...box }) => faceBoxSchema.parse({ ...box, time: index * interval }))
    return faceScanSchema.parse({ interval, ...canvas, boxes })
  })
}

export function trackOverlay(project: Project, effect: Effect, asset: Asset, config: FaceConfig, signal: AbortSignal) {
  const clip = clipAt(project, effect.start)
  if (!clip || clip.assetId !== asset.id) throw new Error('请把包装的起点放在视频片段内')
  const start = clip.from + (effect.start - clip.start) * clip.speed
  const camera = clipCamera(clip, (effect.start - clip.start) / (clip.end - clip.start))
  const anchorPosition = {
    x: (effect.x + camera.x * (camera.zoom - 1)) / camera.zoom,
    y: (effect.y + camera.y * (camera.zoom - 1)) / camera.zoom,
  }
  const duration = Math.min(clip.to - start, effect.duration * clip.speed, 300)
  return perceptionWorkspace(async (cwd) => {
    await prepareModels(config, cwd)
    const size = canvasSize(project)
    await sampleVideo({ video: asset.path, cwd, start, duration, rate: '8', limit: Math.ceil(duration * 8),
      canvas: { width: size.width / 2, height: size.height / 2 }, signal })
    await runPython(config.localPython, 'faces.py', cwd, ['track', 'models', String(anchorPosition.x), String(anchorPosition.y)], signal, 30 * 60_000)
    const samples = z.array(z.object({ index: z.number().int().nonnegative(), x: z.number(), y: z.number() }))
      .parse(JSON.parse(await readFile(join(cwd, 'result.json'), 'utf8')))
    const anchor = samples[0]
    if (samples.length < 2) throw new Error('起点附近没有可跟踪的人脸。请调整包装位置或起点')
    const points = samples.map(({ index, x, y }) => ({ time: start + index / 8, dx: x - anchor.x, dy: y - anchor.y }))
    return faceTrackSchema.parse({ clipId: clip.id, assetId: asset.id, aspect: project.aspect, points,
      anchor: { ...anchorPosition, screenX: effect.x, screenY: effect.y } })
  })
}
