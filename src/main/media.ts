import { execFile, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, rename, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, extname, isAbsolute, join } from 'node:path'
import { promisify } from 'node:util'
import { Resvg } from '@resvg/resvg-js'
import { overlaySvg } from '../shared/overlay'
import { titleFonts } from '../shared/typefaces'
import { canvasSize, clipLayout, clipCamera, cueLength, fps, frame, projectDuration, timelineTranscript, type Asset, type Project } from '../shared/project'
import type { ClipAnalysis } from '../shared/bridge'
import { exportMediaFilters } from './export-media-filters'

const runFile = promisify(execFile)
const videoExtensions = new Set(['.mp4', '.mov', '.mkv', '.webm', '.m4v', '.avi', '.mts'])
export const audioExtensions = ['mp3', 'wav', 'flac', 'm4a', 'ogg', 'opus']
let filterFileOption: Promise<string> | undefined
export const mediaTool = async (cmd: string, args: string[], timeout = 30_000, signal?: AbortSignal, cwd?: string) => {
  try {
    return await runFile(cmd, args, { windowsHide: true, timeout, signal, cwd, maxBuffer: 8 * 1024 * 1024, encoding: 'buffer' })
  } catch (error) {
    const failure = error as { code?: string; stderr?: Buffer }
    if (failure.code === 'ENOENT') throw new Error(`找不到 ${cmd}。请确认处理程序路径或 PATH 设置。`)
    const diagnostic = failure.stderr?.toString().trim().split('\n').slice(-3).join('\n')
    if (diagnostic) throw new Error(diagnostic)
    throw error
  }
}

export async function checkVideoPath(path: string) {
  if (!isAbsolute(path) || !videoExtensions.has(extname(path).toLowerCase()) || !(await stat(path)).isFile()) {
    throw new Error('请选择有效的本地视频文件')
  }
}

export async function inspectMedia(path: string): Promise<Asset> {
  await checkVideoPath(path)
  const { stdout } = await mediaTool('ffprobe', [
    '-v', 'error', '-protocol_whitelist', 'file', '-show_entries', 'stream=codec_type,duration:format=duration', '-of', 'json', path,
  ])
  const data = JSON.parse(stdout.toString()) as {
    streams?: { codec_type?: string; duration?: string }[]
    format?: { duration?: string }
  }
  const video = data.streams?.find((stream) => stream.codec_type === 'video')
  const duration = Number(video?.duration ?? data.format?.duration)
  if (!video || !Number.isFinite(duration) || duration < 1 / fps || duration > 86_400) {
    throw new Error('这个文件没有可用的视频流或时长')
  }
  return {
    id: crypto.randomUUID(), name: basename(path), path, duration, hasAudio: data.streams!.some((s) => s.codec_type === 'audio'),
    transcript: [],
  }
}

export async function checkAudioPath(path: string) {
  if (!isAbsolute(path) || !audioExtensions.includes(extname(path).slice(1).toLowerCase()) || !(await stat(path)).isFile()) {
    throw new Error('请选择有效的本地音频文件')
  }
}

export async function inspectAudio(path: string): Promise<Asset> {
  await checkAudioPath(path)
  const { stdout } = await mediaTool('ffprobe', [
    '-v', 'error', '-protocol_whitelist', 'file', '-select_streams', 'a:0',
    '-show_entries', 'stream=duration:format=duration', '-of', 'json', path,
  ])
  const data = JSON.parse(stdout.toString()) as {
    streams?: { duration?: string }[]
    format?: { duration?: string }
  }
  const duration = Number(data.streams?.[0]?.duration ?? data.format?.duration)
  if (!data.streams?.length || !Number.isFinite(duration) || duration <= 0 || duration > 86_400) {
    throw new Error('这个文件没有可用的音频流或时长')
  }
  return { id: crypto.randomUUID(), name: basename(path), kind: 'audio', path, duration, hasAudio: true, transcript: [] }
}

export async function makeProxy(path: string, output: string) {
  await mediaTool('ffmpeg', ['-hide_banner', '-v', 'error', '-nostdin', '-y',
    '-protocol_whitelist', 'file', '-i', path, '-map', '0:v:0', '-map', '0:a:0?',
    '-vf', "scale='min(1280,iw)':-2", '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '22',
    '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-movflags', '+faststart', output,
  ], 20 * 60_000)
}

export async function grabFrame(path: string, time: number, signal: AbortSignal) {
  const { stdout } = await mediaTool('ffmpeg', ['-hide_banner', '-v', 'error', '-nostdin',
    '-ss', time.toFixed(4), '-protocol_whitelist', 'file', '-i', path,
    '-frames:v', '1', '-vf', 'scale=640:-2', '-f', 'image2pipe', '-vcodec', 'mjpeg', '-',
  ], 30_000, signal)
  if (!stdout.length) throw new Error('这个时间点没有可读取的画面')
  return `data:image/jpeg;base64,${stdout.toString('base64')}`
}

export async function analyzeVideoClip(path: string, clip: ReturnType<typeof clipLayout>[number], signal: AbortSignal): Promise<ClipAnalysis> {
  await checkVideoPath(path)
  const filter = "scale='min(iw,320)':-2,setpts=PTS-STARTPTS,blackdetect=d=0.25,freezedetect=n=-50dB:d=1,select='gt(scene,0.35)',showinfo=checksum=0"
  const { stderr } = await mediaTool('ffmpeg', [
    '-hide_banner', '-v', 'info', '-nostats', '-nostdin',
    '-ss', clip.from.toFixed(6), '-t', (clip.to - clip.from).toFixed(6),
    '-protocol_whitelist', 'file', '-i', path, '-map', '0:v:0', '-an', '-sn', '-dn',
    '-vf', filter, '-f', 'null', '-',
  ], 20 * 60_000, signal)
  const log = stderr.toString()
  const timelineTime = (sourceOffset: number) => Math.min(clip.end, clip.start + sourceOffset / clip.speed)
  const cuts = Array.from(log.matchAll(/Parsed_showinfo_[^\n]*\bpts_time:([\d.]+)/g),
    (match) => frame(timelineTime(Number(match[1]))))
    .filter((time) => time > clip.start && clip.to - clip.from - (time - clip.start) * clip.speed >= clip.speed / fps - 1e-8)
  const intervals: ClipAnalysis['intervals'] = []
  for (const match of log.matchAll(/\bblack_start:([\d.]+) black_end:([\d.]+)/g)) {
    intervals.push({ kind: 'black', start: timelineTime(Number(match[1])), end: timelineTime(Number(match[2])) })
  }
  let freezeStart: number | undefined
  for (const match of log.matchAll(/lavfi\.freezedetect\.freeze_(start|end):\s*([\d.]+)/g)) {
    const time = timelineTime(Number(match[2]))
    if (match[1] === 'start') freezeStart = time
    else if (freezeStart !== undefined) {
      intervals.push({ kind: 'freeze', start: freezeStart, end: time })
      freezeStart = undefined
    }
  }
  if (freezeStart !== undefined) intervals.push({ kind: 'freeze', start: freezeStart, end: clip.end })
  return { cuts: [...new Set(cuts)], intervals: intervals.sort((a, b) => a.start - b.start) }
}

export async function makeSounds(directory: string) {
  await mkdir(directory, { recursive: true })
  for (const [name, length] of Object.entries(cueLength)) {
    const rate = 48000
    const samples = Math.round(rate * length)
    const wave = Buffer.alloc(44 + samples * 2)
    wave.write('RIFF', 0)
    wave.writeUInt32LE(wave.length - 8, 4)
    wave.write('WAVEfmt ', 8)
    wave.writeUInt32LE(16, 16)
    wave.writeUInt16LE(1, 20)
    wave.writeUInt16LE(1, 22)
    wave.writeUInt32LE(rate, 24)
    wave.writeUInt32LE(rate * 2, 28)
    wave.writeUInt16LE(2, 32)
    wave.writeUInt16LE(16, 34)
    wave.write('data', 36)
    wave.writeUInt32LE(samples * 2, 40)
    let rand = 1
    for (let index = 0; index < samples; index++) {
      const t = index / rate
      rand = (1664525 * rand + 1013904223) >>> 0
      const noise = rand / 0x80000000 - 1
      const signal = name === 'ding'
        ? Math.exp(-t * 13) * (Math.sin(t * 2 * Math.PI * 1046) + Math.sin(t * 2 * Math.PI * 1568) * 0.24)
        : name === 'hit'
          ? Math.exp(-t * 19) * (Math.sin(2 * Math.PI * (112 * t - 140 * t * t)) + 0.16 * noise)
          : Math.sin(t / length * Math.PI) ** 2 * (0.39 * noise + 0.45 * Math.sin(2 * Math.PI * (160 * t + t * t * 390)))
      wave.writeInt16LE(Math.round(signal * Math.min(1, t * 380) * 12500), 44 + index * 2)
    }
    await writeFile(join(directory, `${name}.wav`), wave)
  }
}

export function colorFilters(clip: Pick<Project['clips'][number], 'brightness' | 'contrast' | 'saturation'>) {
  const { brightness = 1, contrast = 1, saturation = 1 } = clip
  if (brightness === 1 && contrast === 1 && saturation === 1) return []
  const filters = ['format=gbrp']
  if (saturation !== 1) {
    // Match the luma coefficients of the CSS saturate() filter.
    const matrix = ['r', 'g', 'b'].flatMap((out, row) => (
      [0.213, 0.715, 0.072].map((luma, col) => {
        const coefficient = luma * (1 - saturation) + (row === col ? saturation : 0)
        return `${out}${'rgb'[col]}=${coefficient.toFixed(6)}`
      })
    ))
    filters.push(`colorchannelmixer=${matrix.join(':')}`)
  }
  if (contrast !== 1) {
    const contrastValue = `clip((val-maxval/2)*${contrast}+maxval/2,0,maxval)`
    filters.push(`lutrgb=${['r', 'g', 'b'].map((channel) => `${channel}='${contrastValue}'`).join(':')}`)
  }
  if (brightness !== 1) {
    filters.push(`lutrgb=${['r', 'g', 'b'].map((channel) => `${channel}=val*${brightness}`).join(':')}`)
  }
  return filters
}

export async function exportMovie(
  project: Project, output: string, soundsDirectory: string, signal: AbortSignal, progress: (fraction: number) => void,
  fontsDirectory?: string,
) {
  const clips = clipLayout(project)
  if (!clips.length) throw new Error('先把视频添加到时间线')
  const { width, height } = canvasSize(project)
  const transcript = timelineTranscript(project)
  const duration = projectDuration(project)
  const total = Math.round(duration * fps)
  const overlays = project.effects.some((effect) => effect.start < duration) || (project.captions && transcript.length > 0)
  const assets = new Map(project.assets.map((asset) => [asset.id, asset]))
  const cues = project.sounds.filter((cue) => cue.volume > 0 && cue.start < duration)
  const workspace = await mkdtemp(join(tmpdir(), 'framecut-render-'))
  const partial = join(dirname(output), `.framecut-${crypto.randomUUID()}.mp4`)
  try {
    const args = ['-hide_banner', '-v', 'warning', '-nostdin', '-y', '-progress', 'pipe:1', '-filter_complex_threads', '1']
    const filters: string[] = []
    const firstClip = overlays ? 1 : 0
    if (overlays) args.push('-f', 'image2pipe', '-framerate', String(fps), '-c:v', 'png', '-i', 'pipe:0')
    for (const [index, clip] of clips.entries()) {
      const asset = assets.get(clip.assetId)!
      await checkVideoPath(asset.path)
      const input = index + firstClip
      const clipTime = clip.frames / fps
      const processing = exportMediaFilters(clips, index)
      args.push('-ss', clip.from.toFixed(6), '-t', (clip.to - clip.from).toFixed(6), '-protocol_whitelist', 'file', '-i', asset.path)
      const video = [
        `setpts=(PTS-STARTPTS)/${clip.speed}`, `fps=${fps}`,
        `scale=${width}:${height}:force_original_aspect_ratio=decrease:force_divisible_by=2:reset_sar=1`,
        ...colorFilters(clip), `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2`,
        'tpad=stop_mode=clone:stop_duration=1', `trim=end_frame=${clip.frames}`,
      ]
      const startCamera = clipCamera(clip, 0)
      const endCamera = clipCamera(clip, 1)
      if (startCamera.zoom !== 1 || endCamera.zoom !== 1) {
        const interpolate = (key: keyof typeof startCamera) => `${startCamera[key]}+(${endCamera[key] - startCamera[key]})*on/${clip.frames}`
        // Scale up before zoompan's integer crop for smoother motion.
        video.push('scale=iw*2:ih*2:flags=bicubic',
          `zoompan=z='${interpolate('zoom')}':x='(iw-iw/zoom)*(${interpolate('x')})':y='(ih-ih/zoom)*(${interpolate('y')})':d=1:s=${width}x${height}:fps=${fps}`)
      }
      video.push('setsar=1', 'format=yuv420p', ...processing.video)
      filters.push(`[${input}:v:0]${video.join(',')}[v${index}]`)
      filters.push(asset.hasAudio
        ? `[${input}:a:0]${[
          'asetpts=PTS-STARTPTS', `atempo=${clip.speed}`, 'aresample=48000', 'aformat=channel_layouts=stereo',
          ...processing.audio, `volume=${clip.volume}`, 'apad', `atrim=duration=${clipTime}`,
        ].join(',')}[a${index}]`
        : `anullsrc=r=48000:cl=stereo,atrim=duration=${clipTime}[a${index}]`)
    }
    const joins = clips.map((_, index) => `[v${index}][a${index}]`).join('')
    filters.push(`${joins}concat=n=${clips.length}:v=1:a=1[basev][basea]`)
    if (overlays) filters.push('[basev][0:v]overlay=shortest=1[outv]')
    for (const [index, cue] of cues.entries()) {
      const path = cue.assetId ? assets.get(cue.assetId)!.path : join(soundsDirectory, `${cue.preset}.wav`)
      if (cue.assetId) await checkAudioPath(path)
      args.push('-protocol_whitelist', 'file', '-i', path)
      filters.push(`[${firstClip + clips.length + index}:a]aformat=sample_rates=48000:channel_layouts=stereo,volume=${cue.volume},adelay=${Math.round(cue.start * 48000)}S:all=1[s${index}]`)
    }
    if (cues.length) {
      const labels = cues.map((_, index) => `[s${index}]`).join('')
      filters.push(`[basea]${labels}amix=inputs=${cues.length + 1}:duration=first:normalize=0,alimiter=limit=0.96:level=0:latency=1[outa]`)
    }
    const graph = join(workspace, 'compose.txt')
    await writeFile(graph, filters.join(';\n'), 'utf8')
    filterFileOption ??= mediaTool('ffmpeg', ['-version']).then(({ stdout }) => {
      const major = Number(/ffmpeg version (?:n)?(\d+)/.exec(stdout.toString())?.[1])
      return major < 7 ? '-filter_complex_script' : '-/filter_complex'
    }).catch((error) => {
      filterFileOption = undefined
      throw error
    })
    args.push(await filterFileOption, graph, '-map', overlays ? '[outv]' : '[basev]',
      '-map', cues.length ? '[outa]' : '[basea]', '-frames:v', String(total), '-t', String(duration), '-c:v',
      'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k',
      '-movflags', '+faststart', partial)
    signal.throwIfAborted()
    const child = spawn('ffmpeg', args, { windowsHide: true, signal, stdio: ['pipe', 'pipe', 'pipe'] })
    let errors = ''
    let pending = ''
    let reported = 0
    child.stderr.setEncoding('utf8').on('data', (text: string) => { errors = (errors + text).slice(-4000) })
    child.stdout.setEncoding('utf8').on('data', (text: string) => {
      const lines = (pending + text).split(/\r?\n/g)
      pending = lines.pop() ?? ''
      for (const line of lines) {
        if (!line.startsWith('frame=')) continue
        const completed = Number(line.slice(6).trim())
        if (Number.isFinite(completed) && completed > reported) {
          reported = completed
          progress(Math.min(0.99, completed / total))
        }
      }
    })
    child.stdin.on('error', () => {})
    const exit = once(child, 'close')
    const writeLayers = async () => {
      if (overlays) {
        let lastSvg = ''
        let png: Uint8Array = new Uint8Array(0)
        for (let index = 0; index < total; index++) {
          signal.throwIfAborted()
          if (child.exitCode !== null || child.stdin.destroyed) return
          const svg = overlaySvg(project, transcript, index / fps)
          if (svg !== lastSvg) {
            const fontFiles = fontsDirectory && Object.values(titleFonts)
              .filter(({ family }) => svg.includes(`font-family="${family},`))
              .map(({ file }) => join(fontsDirectory, file))
            png = new Resvg(svg, { font: { defaultFontFamily: 'Microsoft YaHei', fontFiles: fontFiles || undefined } }).render().asPng()
            lastSvg = svg
          }
          if (!child.stdin.write(png)) {
            await new Promise<void>((resolve, reject) => {
              const finish = () => { cleanup(); resolve() }
              const fail = (error: Error) => { cleanup(); reject(error) }
              const cleanup = () => {
                child.stdin.off('drain', finish).off('close', finish).off('error', fail)
              }
              child.stdin.once('drain', finish).once('close', finish).once('error', fail)
            }).catch((error: NodeJS.ErrnoException) => {
              if (error.code !== 'EPIPE') throw error
            })
          }
        }
      }
      child.stdin.end()
    }
    try {
      const [[code]] = await Promise.all([exit, writeLayers()])
      if (code !== 0) throw new Error(errors.trim() || 'FFmpeg 导出失败')
    } catch (error) {
      child.kill()
      await exit.catch(() => {})
      if ((error as { code?: string }).code === 'ENOENT') throw new Error('找不到 FFmpeg，请检查 PATH')
      throw error
    }
    signal.throwIfAborted()
    await rename(partial, output)
    progress(1)
  } finally {
    await Promise.all([
      rm(workspace, { recursive: true, force: true }),
      rm(partial, { force: true }),
    ])
  }
}
