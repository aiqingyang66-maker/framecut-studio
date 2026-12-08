import { z } from 'zod'

export const transitionOptions = ['cut', 'black', 'white'] as const
export type Transition = typeof transitionOptions[number]

export const mediaModelFields = ['u2netPython', 'u2netModel', 'spleeterExe', 'spleeterModelDir', 'superresPython', 'superresModel'] as const
export type MediaModelField = typeof mediaModelFields[number]
export type ConfiguredMediaModels = { masking: boolean; stems: boolean; superres?: boolean }

export const gradeProps = {
  brightness: z.number().min(.5).max(1.5).optional(),
  contrast: z.number().min(.5).max(1.5).optional(),
  saturation: z.number().min(0).max(2).optional(),
}

export const gradePresets = {
  '原色': { brightness: 1, contrast: 1, saturation: 1 },
  '鲜艳': { brightness: 1.05, contrast: 1.12, saturation: 1.35 },
  '柔和': { brightness: 1.06, contrast: .9, saturation: .82 },
  '黑白': { brightness: 1, contrast: 1.1, saturation: 0 },
} as const

export const clipMediaProps = {
  transition: z.enum(transitionOptions).optional(),
  normalizeAudio: z.boolean().optional(),
  speechCleanup: z.boolean().optional(),
}

const fraction = z.number().min(0).max(1)
export const repairRegionSchema = z.object({ x: fraction, y: fraction, width: fraction, height: fraction })
  .refine(({ x, y, width, height }) => width >= .01 && height >= .01 && x + width <= 1.000001 && y + height <= 1.000001,
    '请在画面中框选一个有效的修复区域')
export type RepairRegion = z.infer<typeof repairRegionSchema>

const recipeStep = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('crop'), region: repairRegionSchema }),
  z.strictObject({ op: z.literal('flip'), axis: z.enum(['horizontal', 'vertical']) }),
  z.strictObject({ op: z.literal('grade'), ...gradeProps }),
])
export const mediaRecipeSchema = z.strictObject({
  version: z.literal(1),
  steps: z.array(recipeStep).min(1).max(8),
})

export const derivativeSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('upscale') }),
  z.object({ kind: z.literal('superres') }),
  z.object({ kind: z.literal('interpolate') }),
  z.object({ kind: z.literal('repair'), region: repairRegionSchema }),
  z.object({ kind: z.literal('recipe'), recipe: mediaRecipeSchema }),
])
export type MediaDerivative = z.infer<typeof derivativeSchema>
export const derivativeLabel: Record<MediaDerivative['kind'], string> = {
  upscale: '放大', superres: 'AI 超分辨率', interpolate: '60 帧补帧', repair: '区域修复', recipe: 'JSON 素材处理',
}

type TransitionClip = { frames: number; transition?: Transition }

export function clipFades<T extends TransitionClip>(clips: T[], index: number, fps: number) {
  const clip = clips[index]
  const fade = (other: T | undefined, color: Transition | undefined) => {
    if (!other || !color || color === 'cut') return undefined
    const frames = Math.min(Math.round(fps * .25), Math.floor(clip.frames / 2), Math.floor(other.frames / 2))
    return frames > 0 ? { color, frames } : undefined
  }
  return {
    in: fade(clips[index - 1], clip.transition),
    out: fade(clips[index + 1], clips[index + 1]?.transition),
  }
}
