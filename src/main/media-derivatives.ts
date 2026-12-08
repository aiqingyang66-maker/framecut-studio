import { rename, rm } from 'node:fs/promises'
import { dirname, extname, join } from 'node:path'
import type { MediaDerivative } from '../shared/media-edit'
import type { clipLayout } from '../shared/project'
import { checkVideoPath, colorFilters, mediaTool } from './media'

export async function writeDerivative(output: string, signal: AbortSignal, work: (partial: string) => Promise<void>) {
  const partial = join(dirname(output), `.framecut-${crypto.randomUUID()}${extname(output)}`)
  try {
    await work(partial)
    signal.throwIfAborted()
    await rename(partial, output)
  } finally {
    await rm(partial, { force: true })
  }
}

async function dimensions(path: string, signal: AbortSignal) {
  const { stdout } = await mediaTool('ffprobe', ['-v', 'error', '-protocol_whitelist', 'file', '-select_streams', 'v:0',
    '-show_entries', 'stream=width,height:stream_side_data=rotation', '-of', 'json', path], 30_000, signal)
  const stream = JSON.parse(stdout.toString()).streams?.[0] as {
    width: number; height: number; side_data_list?: { rotation?: number }[];
  } | undefined
  if (!stream || !stream.width || !stream.height) throw new Error('无法读取视频画面尺寸')
  const rotated = stream.side_data_list?.some(({ rotation }) => rotation !== undefined && Math.abs(rotation) % 180 === 90)
  return rotated ? { width: stream.height, height: stream.width } : stream
}

export async function renderMediaDerivative(path: string, clip: ReturnType<typeof clipLayout>[number],
  options: Exclude<MediaDerivative, { kind: 'superres' }>, output: string, signal: AbortSignal) {
  await checkVideoPath(path)
  const duration = (clip.to - clip.from).toFixed(6)
  const even = (size: number) => Math.floor(size / 2) * 2
  let filter: string
  if (options.kind === 'interpolate') {
    // Supply look-ahead frames so the motion filter outputs the end of the selected range.
    filter = 'tpad=stop_mode=clone:stop_duration=0.25,minterpolate=fps=60:mi_mode=mci,scale=ceil(iw/2)*2:ceil(ih/2)*2'
  } else if (options.kind === 'recipe') {
    filter = [...options.recipe.steps.flatMap((step) => {
      switch (step.op) {
        case 'crop': {
          const { x, y, width, height } = step.region
          return [`crop=w='max(2,trunc(iw*${width}/2)*2)':h='max(2,trunc(ih*${height}/2)*2)':x='iw*${x}':y='ih*${y}'`]
        }
        case 'flip': return [step.axis === 'horizontal' ? 'hflip' : 'vflip']
        case 'grade': return colorFilters(step)
      }
    }), 'scale=ceil(iw/2)*2:ceil(ih/2)*2'].join(',')
  } else {
    const { width, height } = await dimensions(path, signal)
    if (options.kind === 'upscale') {
      const portrait = height > width
      const ratio = Math.min(2, (portrait ? 2160 : 3840) / width, (portrait ? 3840 : 2160) / height)
      if (ratio <= 1) throw new Error('源视频已达到此工具的 4K 放大上限')
      filter = `scale=${Math.max(2, even(width * ratio))}:${Math.max(2, even(height * ratio))}:flags=lanczos`
    } else {
      if (width < 8 || height < 8) throw new Error('源画面太小，无法修复区域')
      const { region } = options
      // delogo needs surrounding pixels outside the selected region.
      const left = Math.max(2, Math.min(width - 5, Math.floor(region.x * width)))
      const top = Math.max(2, Math.min(height - 5, Math.floor(region.y * height)))
      const right = Math.max(left + 2, Math.min(width - 2, Math.ceil((region.x + region.width) * width)))
      const bottom = Math.max(top + 2, Math.min(height - 2, Math.ceil((region.y + region.height) * height)))
      filter = `delogo=x=${left}:y=${top}:w=${right - left}:h=${bottom - top},scale=ceil(iw/2)*2:ceil(ih/2)*2`
    }
  }
  await writeDerivative(output, signal, async (partial) => {
    await mediaTool('ffmpeg', ['-v', 'error', '-nostdin', '-y', '-filter_threads', '1',
      '-ss', clip.from.toFixed(6), '-t', duration, '-protocol_whitelist', 'file', '-i', path, '-t', duration,
      '-map', '0:v:0', '-map', '0:a:0?', '-vf', filter, '-c:v', 'libx264', '-preset', 'veryfast',
      '-crf', '18', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-movflags', '+faststart', partial], 60 * 60_000, signal)
  })
}
