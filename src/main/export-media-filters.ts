import { clipFades } from '../shared/media-edit'
import { clipLayout, fps } from '../shared/project'

export function exportMediaFilters(clips: ReturnType<typeof clipLayout>, index: number) {
  const clip = clips[index]
  const fades = clipFades(clips, index, fps)
  const video: string[] = []
  const audio: string[] = []
  if (clip.speechCleanup) {
    audio.push('highpass=f=90', 'afftdn=nr=14:nf=-45:tn=1', 'equalizer=f=2800:t=o:w=2:g=3',
      'acompressor=threshold=0.1:ratio=3:attack=8:release=120:makeup=1.35')
  }
  // loudnorm can internally upsample to 192 kHz. Restore the common 48 kHz format.
  if (clip.normalizeAudio) audio.push('loudnorm=I=-16:TP=-2:LRA=7', 'aresample=48000')
  for (const direction of ['in', 'out'] as const) {
    const fade = fades[direction]
    if (!fade) continue
    const start = direction === 'in' ? 0 : clip.frames - fade.frames
    video.push(`fade=t=${direction}:s=${start}:n=${fade.frames}:color=${fade.color}`)
    audio.push(`afade=t=${direction}:ss=${start * 48000 / fps}:ns=${fade.frames * 48000 / fps}`)
  }
  return { video, audio }
}
