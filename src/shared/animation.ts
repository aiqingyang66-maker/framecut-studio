import { z } from 'zod'

const unit = z.number().min(0).max(1)
const offset = z.number().min(-1).max(1)
const strength = z.number().min(0).max(2)
const pose = z.strictObject({
  x: offset.describe('横向偏移，按画布宽度的比例'),
  y: offset.describe('纵向偏移，按画布高度的比例'),
  scale: z.number().min(.1).max(4),
  rotation: z.number().min(-360).max(360).describe('绕图层锚点旋转的角度'),
  opacity: unit,
})

const keyframe = pose.extend({
  at: unit.describe('图层进度，0 为开始，1 为结束'),
  easing: z.enum(['linear', 'ease-in', 'ease-out', 'ease-in-out', 'hold']).optional()
    .describe('从上一帧到此帧的缓动方式'),
})

export const animationSchema = z.strictObject({
  version: z.literal(1),
  keyframes: z.array(keyframe).min(2).max(32)
    .refine((frames) => frames[0]?.at === 0 && frames.at(-1)?.at === 1
      && frames.every((frame, index) => index === 0 || frame.at > frames[index - 1].at),
    '关键帧进度必须严格递增，并从 0 开始、以 1 结束'),
  parameters: z.strictObject({
    travel: strength.describe('横向和纵向位移的倍率'),
    zoom: z.number().min(.25).max(2).describe('缩放倍率'),
    spin: strength.describe('旋转倍率'),
    opacity: unit.describe('整体不透明度'),
  }),
})

export type Animation = z.infer<typeof animationSchema>

export function defaultAnimation(): Animation {
  return {
    version: 1,
    keyframes: [
      { at: 0, x: -.16, y: .07, scale: .72, rotation: -14, opacity: 0 },
      { at: .25, x: 0, y: 0, scale: 1.06, rotation: 4, opacity: 1, easing: 'ease-out' },
      { at: .78, x: 0, y: 0, scale: 1, rotation: 0, opacity: 1, easing: 'ease-in-out' },
      { at: 1, x: .09, y: -.04, scale: .88, rotation: 10, opacity: 0, easing: 'ease-in' },
    ],
    parameters: { travel: 1, zoom: 1, spin: 1, opacity: 1 },
  }
}

export function parseAnimationSource(source: string): Animation {
  if (source.length > 16_384) throw new Error('动画 JSON 不能超过 16,384 个字符')
  let value: unknown
  try {
    value = JSON.parse(source)
  } catch {
    throw new Error('请输入有效的动画 JSON')
  }
  const result = animationSchema.safeParse(value)
  if (!result.success) {
    const issue = result.error.issues[0]
    throw new Error(`${issue.path.join('.') || '动画'}：${issue.message}`)
  }
  return result.data
}

function progressWithEasing(u: number, easing: Animation['keyframes'][number]['easing']) {
  switch (easing) {
    case 'ease-in': return u ** 2
    case 'ease-out': return 1 - (1 - u) ** 2
    case 'ease-in-out': return u ** 2 * (3 - 2 * u)
    case 'hold': return u === 1 ? 1 : 0
    default: return u
  }
}

export function sampleAnimation(animation: Animation, progress: number) {
  const { keyframes, parameters } = animation
  const at = Math.max(0, Math.min(1, progress))
  const toIndex = keyframes.findIndex((frame, index) => index > 0 && frame.at >= at)
  const from = keyframes[toIndex - 1]
  const to = keyframes[toIndex]
  const u = progressWithEasing((at - from.at) / (to.at - from.at), to.easing)
  const mix = (property: keyof z.infer<typeof pose>) => from[property] * (1 - u) + to[property] * u
  return {
    x: mix('x') * parameters.travel,
    y: mix('y') * parameters.travel,
    scale: mix('scale') * parameters.zoom,
    rotation: mix('rotation') * parameters.spin,
    opacity: mix('opacity') * parameters.opacity,
  }
}
