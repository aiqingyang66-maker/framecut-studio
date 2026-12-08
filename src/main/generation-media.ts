import { join } from 'node:path'
import type { GenerationMime } from '../shared/generation'
import { inspectMedia, mediaTool } from './media'

export async function importGeneratedMedia(
  path: string, mime: GenerationMime, name: string, directory: string, signal: AbortSignal,
) {
  if (mime === 'model/gltf-binary') return undefined
  let video = path
  if (mime === 'video/mp4') {
    const { stdout } = await mediaTool('ffprobe', [
      '-v', 'error', '-protocol_whitelist', 'file', '-show_entries', 'stream=codec_name,codec_type,pix_fmt',
      '-of', 'json', path,
    ], 30_000, signal)
    const { streams = [] } = JSON.parse(stdout.toString()) as {
      streams?: { codec_type: string; codec_name: string; pix_fmt?: string }[]
    }
    const picture = streams.find((stream) => stream.codec_type === 'video')
    if (picture?.codec_name !== 'h264' || picture.pix_fmt !== 'yuv420p' ||
      streams.some((stream) => stream.codec_type === 'audio' && stream.codec_name !== 'aac')) {
      throw new Error('生成服务应返回 H.264 (yuv420p) 视频和可选的 AAC 音频')
    }
  } else {
    video = join(directory, 'editable.mp4')
    const still = mime.startsWith('image/')
    const source = still ? [
      '-loop', '1', '-framerate', '30', '-protocol_whitelist', 'file', '-i', path, '-t', '4', '-an',
      '-vf', 'scale=1280:1280:force_original_aspect_ratio=decrease:force_divisible_by=2',
    ] : [
      '-f', 'lavfi', '-i', 'color=c=black:s=640x360:r=30', '-protocol_whitelist', 'file', '-i', path,
      '-map', '0:v:0', '-map', '1:a:0', '-shortest', '-c:a', 'aac', '-b:a', '192k', '-ac', '2',
    ]
    await mediaTool('ffmpeg', [
      '-v', 'error', '-nostdin', ...source, '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p',
      '-movflags', '+faststart', video,
    ], 5 * 60_000, signal)
  }
  signal.throwIfAborted()
  const asset = await inspectMedia(video)
  signal.throwIfAborted()
  return { ...asset, name: name.replace(/\.[a-z0-9]+$/i, '.mp4') }
}
