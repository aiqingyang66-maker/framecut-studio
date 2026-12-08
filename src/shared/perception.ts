import { z } from 'zod'

const position = z.number().min(0).max(1)
const sourceTime = z.number().min(0).max(86400)
export const speakerSegmentSchema = z.object({
  start: sourceTime, end: sourceTime, speaker: z.number().int().positive(),
}).refine(({ start, end }) => end > start)
export type SpeakerSegment = z.infer<typeof speakerSegmentSchema>
const positivePosition = position.refine((value) => value > 0)
export const faceBoxSchema = z.object({
  time: sourceTime, person: z.number().int().positive(), score: position,
  x: position, y: position, width: positivePosition, height: positivePosition,
}).refine(({ x, y, width, height }) => x + width <= 1.000001 && y + height <= 1.000001)

// Boxes are relative to the displayed source picture before any canvas padding.
export const faceScanSchema = z.object({
  interval: z.number().positive(), width: z.number().int().positive(), height: z.number().int().positive(),
  boxes: z.array(faceBoxSchema).max(36_000),
}).refine(({ boxes }) => boxes.every((box, index) => index === 0 || box.time >= boxes[index - 1].time))
export type FaceScan = z.infer<typeof faceScanSchema>

export function faceBoxesAt(scan: FaceScan, sourceTime: number, maximumDistance = scan.interval / 2) {
  let low = 0
  let high = scan.boxes.length
  while (low < high) {
    const middle = (low + high) >>> 1
    if (scan.boxes[middle].time < sourceTime) low = middle + 1
    else high = middle
  }
  const previous = scan.boxes[low - 1]?.time ?? -Infinity
  const next = scan.boxes[low]?.time ?? Infinity
  const nearest = sourceTime - previous < next - sourceTime ? previous : next
  if (Math.abs(sourceTime - nearest) > maximumDistance) return []
  let start = low
  while (start > 0 && scan.boxes[start - 1].time === nearest) start--
  let end = start
  while (end < scan.boxes.length && scan.boxes[end].time === nearest) end++
  return scan.boxes.slice(start, end)
}

export const faceTrackPointSchema = z.object({
  time: sourceTime, dx: z.number().min(-1).max(1), dy: z.number().min(-1).max(1),
})
export const faceTrackSchema = z.object({
  clipId: z.string().uuid(), assetId: z.string().uuid(), aspect: z.enum(['16:9', '9:16']),
  anchor: z.object({
    x: position, y: position, screenX: position, screenY: position,
  }).optional(),
  points: z.array(faceTrackPointSchema).min(2).max(2401)
    .refine((points) => points.every((point, i) => i === 0 || point.time > points[i - 1].time)),
})
export type FaceTrack = z.infer<typeof faceTrackSchema>

export function trackingOffset(track: FaceTrack, sourceTime: number) {
  let low = 0
  let high = track.points.length
  while (low < high) {
    const middle = (low + high) >>> 1
    if (track.points[middle].time <= sourceTime) low = middle + 1
    else high = middle
  }
  const before = track.points[low - 1]
  const after = track.points[low]
  if (!before || sourceTime - before.time > 0.15) return null
  if (!after || after.time - before.time > 0.25) return before
  const proportion = (sourceTime - before.time) / (after.time - before.time)
  return { dx: before.dx + (after.dx - before.dx) * proportion, dy: before.dy + (after.dy - before.dy) * proportion }
}
