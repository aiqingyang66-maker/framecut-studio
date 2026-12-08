import { z } from 'zod'
import { titleFonts, type TitleFont } from './typefaces'
import { animationSchema } from './animation'
import { assetRecordSchema, catalogSchema } from './asset-records'
import { provenanceSchema } from './online'
import { clipMediaProps, gradeProps } from './media-edit'
import { faceScanSchema, faceTrackSchema, speakerSegmentSchema } from './perception'

export const fps = 30
export const frame = (seconds: number) => Math.round(seconds * fps) / fps
export const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value))
const seconds = z.number().min(0).max(86400)
const id = z.string().uuid()
export const transcriptSchema = z.object({
  start: seconds, end: seconds, text: z.string().trim().min(1).max(6000),
  words: z.array(z.object({ start: seconds, end: seconds, text: z.string().min(1).max(6000) })
    .refine((word) => word.end > word.start)).max(6000).optional(),
}).refine((item) => item.end > item.start)
export const assetSchema = z.object({
  id, path: z.string().min(1), name: z.string().min(1), duration: seconds, hasAudio: z.boolean(),
  transcript: z.array(transcriptSchema),
  record: assetRecordSchema.optional(),
  kind: z.enum(['video', 'image', 'audio']).optional(),
  provenance: provenanceSchema.optional(),
  faces: faceScanSchema.optional(),
  speakers: z.array(speakerSegmentSchema).optional(),
})
const clipProps = {
  from: seconds, to: seconds, speed: z.number().min(0.5).max(2),
  volume: z.number().min(0).max(1),
  ...gradeProps,
  startZoom: z.number().min(1).max(3).optional(),
  endZoom: z.number().min(1).max(3).optional(),
  startPanX: z.number().min(0).max(1).optional(),
  startPanY: z.number().min(0).max(1).optional(),
  endPanX: z.number().min(0).max(1).optional(),
  endPanY: z.number().min(0).max(1).optional(),
  ...clipMediaProps,
}
export const clipSchema = z.object({ id, assetId: id, ...clipProps })
  .refine(({ from, to, speed }) => to - from >= speed / fps - 1e-8)
export const styleSchema = z.enum(['pop', 'slide', 'pulse', 'fade', 'none'])
export const shapeSchema = z.enum(['text', 'badge', 'arrow', 'lower-third', 'sticker', 'drawing'])
export const stickerSchema = z.enum(['star', 'heart', 'question'])
const coordinate = z.number().min(-0.5).max(0.5)
const drawingPoints = z.array(z.object({ x: coordinate, y: coordinate })).min(2).max(256)
export const soundSchema = z.enum(['ding', 'whoosh', 'hit'])
const effectProps = {
  start: seconds, duration: z.number().min(1 / fps).max(300),
  text: z.string().trim().min(1).max(100), shape: shapeSchema, style: styleSchema,
  x: z.number().min(0.05).max(0.95), y: z.number().min(0.05).max(0.95),
  color: z.string().regex(/^#[0-9a-f]{6}$/i), size: z.number().min(14).max(190),
  typeface: z.enum(['default', ...Object.keys(titleFonts) as TitleFont[]]).optional(),
  sticker: stickerSchema.optional(), points: drawingPoints.optional(),
  animation: animationSchema.optional(),
}
const soundProps = { start: seconds, preset: soundSchema, volume: z.number().min(0).max(1) }
export const effectSchema = z.object({ id, ...effectProps, faceTrack: faceTrackSchema.optional() })
  .refine((effect) => effect.shape !== 'drawing' || effect.points !== undefined, '自由画图层至少需要两个点')
export const cueSchema = z.object({
  id, ...soundProps, preset: soundSchema.optional(), assetId: id.optional(),
}).refine((cue) => Boolean(cue.preset) !== Boolean(cue.assetId), '音轨片段需要一个音效或音频素材')
export const tracks = ['video', 'effects', 'sound', 'captions'] as const
export const trackSchema = z.enum(tracks)
export const projectSchema = z.object({
  version: z.literal(1), title: z.string().trim().min(1).max(120),
  aspect: z.enum(['16:9', '9:16']),
  assets: z.array(assetSchema), clips: z.array(clipSchema), effects: z.array(effectSchema),
  sounds: z.array(cueSchema), captions: z.boolean(), locked: z.array(trackSchema),
  proofreadingReference: z.string().trim().max(5000).optional(),
  catalog: catalogSchema.optional(),
})
export type Project = z.infer<typeof projectSchema>
export type Asset = z.infer<typeof assetSchema>
export type Effect = z.infer<typeof effectSchema>
export type DrawPoint = z.infer<typeof drawingPoints>[number]
export type Cue = z.infer<typeof cueSchema>
export type Transcript = z.infer<typeof transcriptSchema>
export type Track = z.infer<typeof trackSchema>

export const freshProject = (): Project => ({
  version: 1, title: '未命名工程', aspect: '16:9', assets: [], clips: [],
  effects: [], sounds: [], captions: false, locked: [],
})

export const canvasSize = (project: Project) =>
  project.aspect === '16:9' ? { width: 1280, height: 720 } : { width: 720, height: 1280 }

export function clipLayout(project: Project) {
  let cursor = 0
  return project.clips.map((clip) => {
    const startFrame = cursor
    cursor += Math.max(1, Math.round((clip.to - clip.from) / clip.speed * fps))
    return { ...clip, start: startFrame / fps, end: cursor / fps, frames: cursor - startFrame }
  })
}

export function projectDuration(project: Project) {
  return clipLayout(project).at(-1)?.end ?? 0
}

export function timelineCaptionSources(project: Project) {
  const assets = new Map(project.assets.map((asset) => [asset.id, asset]))
  return clipLayout(project).flatMap((clip) =>
    (assets.get(clip.assetId)?.transcript ?? []).flatMap((line, cueIndex) => {
      const from = Math.max(line.start, clip.from)
      const to = Math.min(line.end, clip.to)
      if (to <= from) return []
      const start = clip.start + (from - clip.from) / clip.speed
      const end = Math.min(clip.end, clip.start + (to - clip.from) / clip.speed)
      if (end <= start) return []
      const words = line.words?.flatMap((word) => {
        const first = Math.max(start, clip.start + (word.start - clip.from) / clip.speed)
        const last = Math.min(end, clip.start + (word.end - clip.from) / clip.speed)
        return last > first ? [{ start: first, end: last, text: word.text }] : []
      })
      return [{ start, end, text: line.text, clipId: clip.id, assetId: clip.assetId, cueIndex, ...(words?.length ? { words } : {}) }]
    }),
  )
}

export function timelineTranscript(project: Project): Transcript[] {
  return timelineCaptionSources(project).map(({ start, end, text, words }) => ({ start, end, text, ...(words?.length ? { words } : {}) }))
}

export function clipAt(project: Project, seconds: number) {
  return clipLayout(project).find((clip) => seconds >= clip.start && seconds < clip.end)
}

export function readProject(value: unknown) {
  const project = projectSchema.parse(value)
  const assets = new Map(project.assets.map((asset) => [asset.id, asset]))
  const people = project.catalog?.people ?? []
  const programs = project.catalog?.programs ?? []
  for (const collection of [project.assets, project.clips, project.effects, project.sounds, people, programs]) {
    if (new Set(collection.map((item) => item.id)).size !== collection.length) throw new Error('工程包含重复 ID')
  }
  const personIds = new Set(people.map((item) => item.id))
  const programIds = new Set(programs.map((item) => item.id))
  for (const asset of project.assets) {
    const record = asset.record
    if (!record) continue
    if (new Set(record.scenes.map((scene) => scene.id)).size !== record.scenes.length
      || record.scenes.some((scene) => scene.time > asset.duration + 1e-6)) {
      throw new Error('素材场记包含重复 ID 或超出素材范围')
    }
    if (record.people.some((person) => !personIds.has(person))
      || (record.program && !programIds.has(record.program))) throw new Error('素材档案引用了不存在的人物或节目')
  }
  for (const clip of project.clips) {
    const asset = assets.get(clip.assetId)
    if (!asset || asset.kind === 'audio' || clip.to > asset.duration + 1e-6) throw new Error('视频片段超出素材范围')
  }
  if (project.sounds.some((cue) => cue.assetId && assets.get(cue.assetId)?.kind !== 'audio')) {
    throw new Error('音轨引用了不存在的音频素材')
  }
  return project
}

export const commands = {
  insert_clip: z.object({ assetId: id }),
  split_clip: z.object({ id, time: seconds }),
  split_clip_at_scenes: z.object({ id, times: z.array(seconds).min(1).max(500) }),
  edit_clip: z.object({ id, ...z.object(clipProps).partial().shape }),
  delete_clip: z.object({ id }),
  move_clip: z.object({ id, direction: z.enum(['earlier', 'later']) }),
  trim_dialogue_gaps: z.object({
    id, minimumGap: z.number().min(0.3).max(60).default(1.2),
    keepGap: z.number().min(0.1).max(10).default(0.4),
  }),
  add_effect: z.object(effectProps),
  edit_effect: z.object({ id, ...z.object(effectProps).partial().shape, animation: animationSchema.nullish() }),
  delete_effect: z.object({ id }),
  add_sound: z.object(soundProps),
  add_asset_sound: z.object({ assetId: id, start: seconds, volume: soundProps.volume }),
  edit_sound: z.object({ id, ...z.object(soundProps).partial().shape }),
  delete_sound: z.object({ id }),
  set_captions: z.object({ enabled: z.boolean() }),
  edit_caption_text: z.object({
    assetId: id, cueIndex: z.number().int().min(0), expected: transcriptSchema.shape.text, text: transcriptSchema.shape.text,
  }),
} as const
export type CommandName = keyof typeof commands

const editableTrack: Record<CommandName, Track> = {
  insert_clip: 'video', split_clip: 'video', edit_clip: 'video', delete_clip: 'video', move_clip: 'video',
  trim_dialogue_gaps: 'video', split_clip_at_scenes: 'video',
  add_effect: 'effects', edit_effect: 'effects', delete_effect: 'effects',
  add_sound: 'sound', edit_sound: 'sound', delete_sound: 'sound', set_captions: 'captions', edit_caption_text: 'captions', add_asset_sound: 'sound',
}

type Clip = z.infer<typeof clipSchema>

export function clipCamera(clip: Pick<Clip, 'startZoom' | 'endZoom' | 'startPanX' | 'endPanX' | 'startPanY' | 'endPanY'>, fraction: number) {
  const progress = clamp(fraction, 0, 1)
  const mix = (start: number, end: number) => start + (end - start) * progress
  return {
    zoom: mix(clip.startZoom ?? 1, clip.endZoom ?? 1),
    x: mix(clip.startPanX ?? .5, clip.endPanX ?? .5),
    y: mix(clip.startPanY ?? .5, clip.endPanY ?? .5),
  }
}

function sliceClip(clip: Clip, from: number, to: number): Clip {
  if ([clip.startZoom, clip.endZoom, clip.startPanX, clip.endPanX, clip.startPanY, clip.endPanY]
    .every((value) => value === undefined)) return { ...clip, from, to }
  const span = clip.to - clip.from
  const start = clipCamera(clip, (from - clip.from) / span)
  const end = clipCamera(clip, (to - clip.from) / span)
  return {
    ...clip, from, to,
    startZoom: start.zoom, startPanX: start.x, startPanY: start.y,
    endZoom: end.zoom, endPanX: end.x, endPanY: end.y,
  }
}

function indexOf(items: { id: string }[], id: string) {
  const index = items.findIndex((item) => item.id === id)
  if (index < 0) throw new Error('找不到选中元素，请重新选择')
  return index
}

function trimDialogueGaps(project: Project, input: z.output<typeof commands.trim_dialogue_gaps>) {
  const index = indexOf(project.clips, input.id)
  const clip = clipLayout(project)[index]
  const asset = project.assets[indexOf(project.assets, clip.assetId)]
  const minimum = Math.round(input.minimumGap * fps)
  const keep = Math.round(input.keepGap * fps)
  if (keep >= minimum) throw new Error('保留间隔应短于要压缩的间隔')

  // Round outwards so a cut never includes a frame covered by a transcript cue.
  const lines = asset.transcript.filter((line) => line.start < clip.to && line.end > clip.from).map((line) => ({
    start: Math.max(0, Math.floor((line.start - clip.from) / clip.speed * fps + 1e-8)),
    end: Math.min(clip.frames, Math.ceil((line.end - clip.from) / clip.speed * fps - 1e-8)),
  })).filter((line) => line.end > line.start).sort((a, b) => a.start - b.start)
  if (lines.length < 2) throw new Error('选中片段需要至少两段带时间的台词')

  const protectedRanges = [
    ...project.effects.map((effect) => ({ start: effect.start, end: effect.start + effect.duration })),
    ...project.sounds.map((sound) => ({ start: sound.start, end: sound.start + cueDuration(project, sound) })),
  ]
  const cuts: { from: number; to: number }[] = []
  let previousEnd = lines[0].end
  const leftPadding = Math.floor(keep / 2)
  for (const line of lines.slice(1)) {
    if (line.start - previousEnd >= minimum) {
      const from = previousEnd + leftPadding
      const to = line.start - (keep - leftPadding)
      if (!protectedRanges.some((range) => range.start < clip.start + to / fps && range.end > clip.start + from / fps)) {
        cuts.push({ from, to })
      }
    }
    previousEnd = Math.max(previousEnd, line.end)
  }
  if (!cuts.length) throw new Error('没有可压缩的台词间隔，请检查间隔长度及花字、音效位置')
  if (project.locked.includes('captions')) throw new Error('请先解锁字幕轨道')
  const firstEnd = clip.start + cuts[0].to / fps
  if ((project.locked.includes('effects') && project.effects.some((effect) => effect.start >= firstEnd)) ||
      (project.locked.includes('sound') && project.sounds.some((sound) => sound.start >= firstEnd))) {
    throw new Error('请先解锁需要跟随剪辑移动的花字或音效轨道')
  }

  const sourceTime = (offset: number) => clip.from + offset / fps * clip.speed
  const original = project.clips[index]
  const starts = [original.from, ...cuts.map((cut) => sourceTime(cut.to))]
  const ends = [...cuts.map((cut) => sourceTime(cut.from)), original.to]
  const segments = starts.map((from, position) => {
    const segment = { ...sliceClip(original, from, ends[position]), id: position === 0 ? original.id : crypto.randomUUID() }
    if (position > 0) delete segment.transition
    return segment
  })
  project.clips = [...project.clips.slice(0, index), ...segments, ...project.clips.slice(index + 1)]

  const shift = (start: number) => {
    let removed = 0
    for (const cut of cuts) {
      if (clip.start + cut.to / fps > start) break
      removed += cut.to - cut.from
    }
    return start - removed / fps
  }
  project.effects = project.effects.map((effect) => ({ ...effect, start: shift(effect.start) }))
  project.sounds = project.sounds.map((sound) => ({ ...sound, start: shift(sound.start) }))
}

export function applyCommand(project: Project, name: CommandName, input: unknown): Project {
  if (project.locked.includes(editableTrack[name])) throw new Error('该轨道已锁定')
  const next = structuredClone(project)
  switch (name) {
    case 'insert_clip': {
      const { assetId } = commands.insert_clip.parse(input)
      const asset = next.assets[indexOf(next.assets, assetId)]
      next.clips.push({ id: crypto.randomUUID(), assetId, from: 0, to: asset.duration, speed: 1, volume: 1 })
      break
    }
    case 'split_clip':
    case 'split_clip_at_scenes': {
      const data = name === 'split_clip' ? commands.split_clip.parse(input) : commands.split_clip_at_scenes.parse(input)
      const { id } = data
      const times = 'time' in data ? [data.time] : data.times
      const index = indexOf(next.clips, id)
      const clip = clipLayout(next)[index]
      const sourceTimes = [...new Set(times.map(frame))]
        .sort((a, b) => a - b).map((time) => clip.from + (time - clip.start) * clip.speed)
      const boundaries = [clip.from, ...sourceTimes, clip.to]
      const segments = []
      for (let part = 1; part < boundaries.length; part++) {
        const from = boundaries[part - 1]
        const to = boundaries[part]
        if (to - from < clip.speed / fps - 1e-8) throw new Error('切点必须位于片段内部，且至少相隔一帧')
        const segment = { ...sliceClip(next.clips[index], from, to), id: part === 1 ? id : crypto.randomUUID() }
        if (part > 1) delete segment.transition
        segments.push(segment)
      }
      next.clips.splice(index, 1, ...segments)
      break
    }
    case 'edit_clip': {
      const data = commands.edit_clip.parse(input)
      const index = indexOf(next.clips, data.id)
      const clip = next.clips[index]
      const resized = data.from === undefined && data.to === undefined
        ? clip : sliceClip(clip, data.from ?? clip.from, data.to ?? clip.to)
      next.clips[index] = { ...resized, ...data }
      break
    }
    case 'delete_clip': {
      next.clips.splice(indexOf(next.clips, commands.delete_clip.parse(input).id), 1)
      break
    }
    case 'move_clip': {
      const { id, direction } = commands.move_clip.parse(input)
      const index = indexOf(next.clips, id)
      const target = index + (direction === 'earlier' ? -1 : 1)
      if (target >= 0 && target < next.clips.length) {
        const [clip] = next.clips.splice(index, 1)
        next.clips.splice(target, 0, clip)
      }
      break
    }
    case 'trim_dialogue_gaps':
      trimDialogueGaps(next, commands.trim_dialogue_gaps.parse(input))
      break
    case 'add_effect': {
      const data = commands.add_effect.parse(input)
      if (data.start >= projectDuration(next)) throw new Error('动效起点超出了时间线')
      next.effects.push({ id: crypto.randomUUID(), ...data, start: frame(data.start) })
      break
    }
    case 'edit_effect': {
      const { animation, ...data } = commands.edit_effect.parse(input)
      if (data.start !== undefined && data.start >= projectDuration(next)) throw new Error('动效起点超出了时间线')
      const index = indexOf(next.effects, data.id)
      next.effects[index] = { ...next.effects[index], ...data }
      if (animation === null) delete next.effects[index].animation
      else if (animation) next.effects[index].animation = animation
      if (data.start !== undefined) next.effects[index].start = frame(data.start)
      break
    }
    case 'delete_effect': {
      next.effects.splice(indexOf(next.effects, commands.delete_effect.parse(input).id), 1)
      break
    }
    case 'add_sound': {
      const data = commands.add_sound.parse(input)
      if (data.start >= projectDuration(next)) throw new Error('音效起点超出了时间线')
      next.sounds.push({ id: crypto.randomUUID(), ...data, start: frame(data.start) })
      break
    }
    case 'add_asset_sound': {
      const data = commands.add_asset_sound.parse(input)
      if (data.start >= projectDuration(next)) throw new Error('音频起点超出了时间线')
      next.sounds.push({ id: crypto.randomUUID(), ...data, start: frame(data.start) })
      break
    }
    case 'edit_sound': {
      const data = commands.edit_sound.parse(input)
      if (data.start !== undefined && data.start >= projectDuration(next)) throw new Error('音效起点超出了时间线')
      const index = indexOf(next.sounds, data.id)
      next.sounds[index] = { ...next.sounds[index], ...data }
      if (data.preset !== undefined) delete next.sounds[index].assetId
      if (data.start !== undefined) next.sounds[index].start = frame(data.start)
      break
    }
    case 'delete_sound': {
      next.sounds.splice(indexOf(next.sounds, commands.delete_sound.parse(input).id), 1)
      break
    }
    case 'set_captions': {
      next.captions = commands.set_captions.parse(input).enabled
      break
    }
    case 'edit_caption_text': {
      const { assetId, cueIndex, expected, text } = commands.edit_caption_text.parse(input)
      const cue = next.assets[indexOf(next.assets, assetId)].transcript[cueIndex]
      if (!cue || cue.text !== expected) throw new Error('字幕已变化，请重新校对')
      cue.text = text
      delete cue.words
      break
    }
  }
  return readProject(next)
}

export function parseSubtitles(contents: string): Transcript[] {
  const lines = contents.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n')
  const pattern = /^\s*((?:\d{1,3}:)?\d{2}:\d{2}[,.]\d{3})\s*-->\s*((?:\d{1,3}:)?\d{2}:\d{2}[,.]\d{3})/
  const toSeconds = (stamp: string) => stamp.replace(',', '.').split(':')
    .reduce((value, unit) => value * 60 + Number(unit), 0)
  const result: Transcript[] = []
  for (let index = 0; index < lines.length; index++) {
    const match = lines[index].match(pattern)
    if (!match) continue
    const text: string[] = []
    while (index + 1 < lines.length && lines[index + 1].trim() && !pattern.test(lines[index + 1])) {
      text.push(lines[++index].replace(/<[^>]+>/g, '').trim())
    }
    const parsed = transcriptSchema.safeParse({
      start: toSeconds(match[1]), end: toSeconds(match[2]), text: text.join(' '),
    })
    if (parsed.success) result.push(parsed.data)
  }
  if (!result.length) throw new Error('没有找到有效的 SRT 或 VTT 台词')
  return result.sort((a, b) => a.start - b.start)
}

export const cueLength = { ding: 0.36, whoosh: 0.46, hit: 0.24 }

export const cueDuration = (project: Project, cue: Cue) =>
  cue.preset ? cueLength[cue.preset] : project.assets.find((asset) => asset.id === cue.assetId)?.duration ?? 0
