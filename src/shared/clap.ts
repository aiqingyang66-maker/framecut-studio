import { z } from 'zod'

const id = z.string().uuid()
export const clapQuerySchema = z.object({
  candidateIds: z.array(id).min(1).max(12),
  referenceId: id.optional(),
  text: z.string().trim().min(1).max(240).optional(),
}).refine((input) => Boolean(input.text) !== Boolean(input.referenceId), '请选择文字或参考音频')
export const clapMatchesSchema = z.array(z.object({ id, score: z.number().min(-1).max(1) }))
export type ClapQuery = z.infer<typeof clapQuerySchema>
export type ClapStatus = { directory: string; runtime: boolean; ready: boolean }
export type ClapRank = { matches: z.infer<typeof clapMatchesSchema>; skipped: string[] }
