import { z } from 'zod'

export const onlineKind = z.enum(['sound', 'music', 'image', 'video', 'reference'])
export type OnlineKind = z.infer<typeof onlineKind>
const sourceUrl = z.url({ protocol: /^https$/ }).max(4096)
export const provenanceSchema = z.object({
  provider: z.enum(['Wikimedia Commons', 'Freesound', 'Wikipedia']),
  title: z.string().min(1).max(500),
  sourceUrl,
  creator: z.string().max(500),
  license: z.string().max(200),
  licenseUrl: sourceUrl.optional(),
  preview: z.boolean().optional(),
})
export type Provenance = z.infer<typeof provenanceSchema>
export type OnlineResult = Provenance & {
  id: string
  description: string
  downloadable: boolean
}
export const onlineSearchSchema = z.object({
  kind: onlineKind, query: z.string().trim().min(1).max(240),
  source: z.enum(['commons', 'freesound']).default('commons'),
  token: z.string().trim().max(400).regex(/^[a-zA-Z0-9_-]*$/).default(''),
})
export type OnlineSearch = z.input<typeof onlineSearchSchema>
