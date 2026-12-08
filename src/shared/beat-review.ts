import { clipLayout, frame, projectDuration, type Project } from './project'
import type { ReviewIssue, ReviewResult } from './review'

const tolerance = 0.1
const snapDistance = 0.35

export function reviewBeatTiming(project: Project, times: number[], end: number, name: string): ReviewResult {
  const duration = projectDuration(project)
  const beats = [...new Set(times.filter((time) => time >= 0 && time < end))].sort((a, b) => a - b)
  if (beats.length < 3) return { issues: [], message: `「${name}」中强起音不足，无法估算卡点。请选择节奏清晰的参考音频。` }

  const events: Omit<ReviewIssue, 'category' | 'text'>[] = [
    ...clipLayout(project).slice(1).map((clip) => ({ clipId: clip.id, time: clip.start })),
    ...project.effects.map((effect) => ({ effectId: effect.id, time: effect.start })),
    ...project.sounds.filter((sound) => sound.volume > 0).map((sound) => ({ soundId: sound.id, time: sound.start })),
  ]
  const effectTexts = new Map(project.effects.map((effect) => [effect.id, effect.text]))
  const issues: ReviewIssue[] = []
  let checked = 0
  let following = 0
  for (const event of events.sort((a, b) => a.time - b.time)) {
    if (event.time >= end) continue
    while (following < beats.length && beats[following] < event.time) following++
    const before = beats[following - 1] ?? -Infinity
    const after = beats[following] ?? Infinity
    const best = event.time - before <= after - event.time ? before : after
    const difference = event.time - best
    // Do not score events in long passages without nearby rhythmic evidence.
    if (Math.abs(difference) > snapDistance && after - before > 2) continue
    checked++
    if (Math.abs(difference) <= tolerance + 1e-8) continue
    const target = frame(best)
    const canSnap = Math.abs(difference) <= snapDistance && target < duration && target < end
    const action = canSnap && event.effectId ? { name: 'edit_effect', input: { id: event.effectId, start: target }, label: '移包装到强拍' } as const
      : canSnap && event.soundId ? { name: 'edit_sound', input: { id: event.soundId, start: target }, label: '移音效到强拍' } as const
      : undefined
    const label = event.effectId ? `包装「${effectTexts.get(event.effectId)?.slice(0, 36)}」`
      : event.soundId ? '音效起点' : '视频剪口'
    issues.push({
      ...event, action, category: '卡点',
      text: `${label}比最近的强起音${difference < 0 ? '早' : '晚'} ${Math.round(Math.abs(difference) * 1000)} 毫秒`,
    })
  }
  return {
    issues,
    message: `「${name}」从成片起点对齐，在前 ${end.toFixed(1)} 秒提取 ${beats.length} 个强起音。已核对 ${checked}/${events.length} 个时间点（容差 100 毫秒）。`,
  }
}
