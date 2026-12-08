import { mediaTool, checkVideoPath } from './media'
import { frame, type clipLayout } from '../shared/project'

const sampleRate = 8000
const hop = sampleRate / 100
const history = 18

export async function detectBeatCuts(path: string, clip: ReturnType<typeof clipLayout>[number], signal: AbortSignal) {
  await checkVideoPath(path)
  if (clip.to - clip.from > 300) throw new Error('请先把节拍检测范围缩短至 5 分钟以内')
  const { stdout: pcm } = await mediaTool('ffmpeg', ['-v', 'error', '-nostdin',
    '-ss', clip.from.toFixed(6), '-t', (clip.to - clip.from).toFixed(6),
    '-protocol_whitelist', 'file', '-i', path, '-map', '0:a:0', '-vn',
    '-af', 'aresample=8000,highpass=f=35,lowpass=f=230', '-ac', '1', '-ar', String(sampleRate),
    '-f', 's16le', '-'], 180_000, signal)

  const levels = new Array<number>(history).fill(0)
  let background = 0
  let previous = 0
  let last = -Infinity
  const cuts: number[] = []
  for (let offset = 0; offset + hop * 2 <= pcm.length; offset += hop * 2) {
    let squares = 0
    for (let sample = 0; sample < hop; sample++) {
      const value = pcm.readInt16LE(offset + sample * 2) / 32768
      squares += value * value
    }
    const level = Math.sqrt(squares / hop)
    const step = offset / (hop * 2)
    const seconds = offset / (sampleRate * 2)
    const threshold = Math.max(.003, background / history * 2.1)
    if (step >= history && seconds - last >= .35 && level > threshold && level > previous * 1.35) {
      const time = frame(clip.start + seconds / clip.speed)
      if (time > clip.start && clip.to - clip.from - (time - clip.start) * clip.speed >= clip.speed / 30 - 1e-8) {
        cuts.push(time)
        last = seconds
        if (cuts.length === 500) break
      }
    }
    const slot = step % history
    background += level - levels[slot]
    levels[slot] = level
    previous = level
  }
  return cuts
}
