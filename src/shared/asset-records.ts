import { z } from 'zod'

const id = z.string().uuid()
export const namedRecordSchema = z.object({
  id, name: z.string().trim().min(1).max(120), notes: z.string().trim().max(2000),
})
export const sceneNoteSchema = z.object({
  id, time: z.number().min(0).max(86400), text: z.string().trim().min(1).max(2000),
})
export const assetRecordSchema = z.object({
  notes: z.string().trim().max(8000),
  scenes: z.array(sceneNoteSchema).max(1000),
  people: z.array(id).max(500),
  program: id.optional(),
})
export const catalogSchema = z.object({
  people: z.array(namedRecordSchema).max(500),
  programs: z.array(namedRecordSchema).max(500),
})
export type AssetRecord = z.infer<typeof assetRecordSchema>
export type NamedRecord = z.infer<typeof namedRecordSchema>
export type SceneNote = z.infer<typeof sceneNoteSchema>
export type Catalog = z.infer<typeof catalogSchema>
