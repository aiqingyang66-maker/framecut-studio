import { basename } from 'node:path'
import { projectDuration, type Project } from '../shared/project'
import { reviewBeatTiming } from '../shared/beat-review'
import { mediaTool } from './media'

const rate = 8000
const windowSize = rate / 100
const maxSeconds = 300

export function detectBeatCandidates(pcm: Buffer) {
  const envelope: number[] = []
  for (let start = 0; start + windowSize * 2 <= pcm.length; start += windowSize * 2) {
    let power = 0
    for (let offset = start; offset < start + windowSize * 2; offset += 2) {
      const value = pcm.readInt16LE(offset) / 32768
      power += value * value
    }
    envelope.push(Math.sqrt(power / windowSize))
  }
  const novelty = envelope.map((level, index) => Math.max(0, level - (envelope[index - 2] ?? 0)))
  let noise = 0
  const peaks: { index: number; strength: number }[] = []
  for (let index = 0; index < novelty.length; index++) {
    const strength = novelty[index]
    const threshold = Math.max(0.008, noise * 3.5)
    noise = noise * 0.96 + strength * 0.04
    if (strength < threshold || strength < envelope[index] * 0.16 ||
        strength <= (novelty[index - 1] ?? 0) || strength < (novelty[index + 1] ?? 0)) continue
    const previous = peaks.at(-1)
    if (previous && index - previous.index < 18) {
      if (strength > previous.strength) peaks[peaks.length - 1] = { index, strength }
    } else {
      peaks.push({ index, strength })
    }
  }
  return peaks.map(({ index }) => index / 100)
}

export async function analyzeBeatReference(project: Project, path: string, signal: AbortSignal) {
  const duration = Math.min(maxSeconds, projectDuration(project))
  if (!duration) throw new Error('请先将视频加入时间线')
  const { stdout } = await mediaTool('ffmpeg', [
    '-hide_banner', '-v', 'error', '-nostdin',
    '-protocol_whitelist', 'file', '-i', path, '-t', duration.toFixed(4), '-map', '0:a:0',
    '-ac', '1', '-ar', String(rate), '-f', 's16le', '-c:a', 'pcm_s16le', '-',
  ], 120_000, signal)
  return reviewBeatTiming(project, detectBeatCandidates(stdout), Math.min(duration, stdout.length / (rate * 2)), basename(path))
}
