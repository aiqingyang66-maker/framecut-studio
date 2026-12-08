import { canvasSize, projectDuration, timelineTranscript, type Effect, type Project, type Transcript } from './project'
import { captionLayout, effectLayout, effectMotion, lineWidth } from './overlay'
import type { CommandName } from './project'
import { sampleAnimation, type Animation } from './animation'

export type Box = { left: number; right: number; top: number; bottom: number }
type Layer = { box: Box; effectId?: string; start: number; end: number }

function animationEnvelope(animation: Animation, box: Box, x: number, y: number, width: number, height: number): Box {
  const { keyframes, parameters } = animation
  const scale = Math.max(...keyframes.map((frame) => frame.scale)) * parameters.zoom
  const dx = keyframes.map((frame) => frame.x * width * parameters.travel)
  const dy = keyframes.map((frame) => frame.y * height * parameters.travel)
  // A rotating rectangle stays within the circle through its farthest corner.
  const rotating = parameters.spin !== 0 && keyframes.some((frame) => frame.rotation !== 0)
  const radius = Math.hypot(Math.max(x - box.left, box.right - x), Math.max(y - box.top, box.bottom - y))
  return {
    left: x + Math.min(...dx) + (rotating ? -radius : box.left - x) * scale,
    right: x + Math.max(...dx) + (rotating ? radius : box.right - x) * scale,
    top: y + Math.min(...dy) + (rotating ? -radius : box.top - y) * scale,
    bottom: y + Math.max(...dy) + (rotating ? radius : box.bottom - y) * scale,
  }
}

export type ReviewIssue = {
  time: number
  effectId?: string
  clipId?: string
  soundId?: string
  category: '版面' | '字幕' | '镜头' | '画面' | '卡点' | '挡脸'
  text: string
  action?: { name: CommandName; input: unknown; label: string }
}
export type ReviewResult = { issues: ReviewIssue[]; message: string }

export function captionBox(cue: Transcript, width: number, height: number) {
  const { rows, size, y } = captionLayout(cue, width, height)
  const half = Math.max(...rows.map(lineWidth)) * size / 2 + 4
  return { left: width / 2 - half, right: width / 2 + half, top: y - size, bottom: height * 0.92 + size * 0.3 }
}

export function effectBox(effect: Effect, width: number, height: number, age?: number): Box | undefined {
  const { animation } = effect
  if (animation && (animation.parameters.opacity === 0 || animation.keyframes.every((frame) => frame.opacity === 0))) return
  const { rows, plateWidth, plateHeight } = effectLayout(effect, width)
  // Without a sample time use the motion envelope for the general layout review.
  const maximumScale = animation ? 1 : effect.style === 'pop' ? 1.1 : effect.style === 'pulse' ? 1.09 : 1
  const motion = age === undefined || animation ? undefined : effectMotion(effect, age)
  const pose = animation && age !== undefined ? sampleAnimation(animation, age / effect.duration) : undefined
  if ((pose?.opacity ?? motion?.opacity ?? 1) < 0.2) return
  const scale = motion?.scale ?? maximumScale
  const descent = !animation && !motion && effect.style === 'slide' ? 48 : 0
  const halfWidth = Math.max(Math.max(...rows.map(lineWidth)) * effect.size / 2 + effect.size * 0.06,
    effect.shape === 'badge' || effect.shape === 'lower-third' ? plateWidth / 2 + 2 : 0,
    effect.shape === 'arrow' ? 22 : 0) * scale
  const halfHeight = plateHeight / 2 * scale
  const x = effect.x * width
  const y = effect.y * height + (motion?.dy ?? 0)
  let box = {
    left: x - halfWidth, right: x + halfWidth, top: y - halfHeight,
    bottom: y + halfHeight + descent + (effect.shape === 'arrow' ? 46 * scale : 0),
  }
  if (effect.shape === 'sticker') {
    const radius = effect.size * .53 * scale
    box = { left: x - radius, right: x + radius, top: y - radius, bottom: y + radius + descent }
  } else if (effect.shape === 'drawing' && effect.points) {
    const xs = effect.points.map((point) => point.x * width)
    const ys = effect.points.map((point) => point.y * height)
    const stroke = effect.size * .06
    box = {
      left: x + (Math.min(0, ...xs) - stroke) * scale,
      right: x + (Math.max(0, ...xs) + stroke) * scale,
      top: y + (Math.min(0, ...ys) - stroke) * scale,
      bottom: y + (Math.max(0, ...ys) + stroke) * scale + descent,
    }
  }
  if (!animation) return box
  if (!pose) return animationEnvelope(animation, box, x, y, width, height)
  const angle = pose.rotation * Math.PI / 180
  const cos = Math.cos(angle) * pose.scale
  const sin = Math.sin(angle) * pose.scale
  const corners = [box.left - x, box.right - x].flatMap((dx) => [box.top - y, box.bottom - y].map((dy) => ({
    x: x + pose.x * width + dx * cos - dy * sin,
    y: y + pose.y * height + dx * sin + dy * cos,
  })))
  return {
    left: Math.min(...corners.map((point) => point.x)), right: Math.max(...corners.map((point) => point.x)),
    top: Math.min(...corners.map((point) => point.y)), bottom: Math.max(...corners.map((point) => point.y)),
  }
}

export function reviewProject(project: Project, from = 0, to = projectDuration(project)) {
  const { width, height } = canvasSize(project)
  const issues: ReviewIssue[] = []
  const layers: Layer[] = []
  const inRange = (start: number, end: number) => start < to && end > from
  const within = (time: number) => Math.max(from, time)
  const transcript = project.captions ? timelineTranscript(project)
    .filter(({ start, end }) => inRange(start, end)).sort((a, b) => a.start - b.start) : []

  let previousEnd = -Infinity
  for (const cue of transcript) {
    const { clipped } = captionLayout(cue, width, height)
    const text = cue.text.slice(0, 36)
    if (clipped) issues.push({ time: within(cue.start), category: '字幕', text: `字幕超过三行，末尾会截断「${text}」` })
    if (cue.start < previousEnd - 1e-8) {
      issues.push({ time: within(cue.start), category: '字幕', text: `字幕时段重叠「${text}」` })
    }
    previousEnd = Math.max(previousEnd, cue.end)
    layers.push({ box: captionBox(cue, width, height), start: cue.start, end: cue.end })
  }

  for (const effect of project.effects) {
    if (!inRange(effect.start, effect.start + effect.duration)) continue
    const box = effectBox(effect, width, height)
    if (!box) continue
    if (box.left < width * .05 || box.right > width * .95 || box.top < height * .05 || box.bottom > height * .95) {
      issues.push({ time: within(effect.start), effectId: effect.id, category: '版面', text: `图层可能贴边或出画「${effect.text.slice(0, 36)}」` })
    }
    layers.push({ box, start: effect.start, end: effect.start + effect.duration, effectId: effect.id })
  }

  // Report the first possible collision per layer, keeping review lists readable.
  const reported = new Set<string>()
  const active: Layer[] = []
  for (const layer of layers.sort((a, b) => a.start - b.start)) {
    for (let index = active.length - 1; index >= 0; index--) {
      const other = active[index]
      if (other.end <= layer.start || other.end <= from) {
        active.splice(index, 1)
        continue
      }
      const effectId = layer.effectId ?? other.effectId
      if (!effectId || reported.has(effectId)) continue
      const a = layer.box
      const b = other.box
      if (a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top) {
        reported.add(effectId)
        const target = project.effects.find((effect) => effect.id === effectId)!
        const collision = layer.effectId && other.effectId ? '另一包装图层' : '字幕'
        issues.push({ time: within(layer.start), effectId, category: '版面', text: `「${target.text.slice(0, 36)}」可能遮挡${collision}` })
      }
    }
    active.push(layer)
  }
  return issues.sort((a, b) => a.time - b.time)
}
