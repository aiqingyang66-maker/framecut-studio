import { z } from 'zod'
import { canvasSize, clipCamera, clipLayout, fps, timelineTranscript, type Project } from './project'
import { captionBox, effectBox, type Box, type ReviewIssue, type ReviewResult } from './review'
import { trackedEffect } from './overlay'

const unit = z.number().min(0).max(1)
const faceBoxSchema = z.object({ x: unit, y: unit, width: unit.gt(0), height: unit.gt(0) })
  .refine((box) => box.x + box.width <= 1 + 1e-8 && box.y + box.height <= 1 + 1e-8)
const faceAssetSchema = z.object({
  assetId: z.string().uuid(),
  width: z.number().positive().max(32768),
  height: z.number().positive().max(32768),
  frames: z.array(z.object({ time: z.number().min(0).max(86400), boxes: z.array(faceBoxSchema).max(100) })).max(250_000),
}).refine(({ frames }) => frames.every((sample, index) => index === 0 || sample.time > frames[index - 1].time))

export const faceReviewDataSchema = z.object({ version: z.literal(1), assets: z.array(faceAssetSchema).max(1000) })
  .refine(({ assets }) => new Set(assets.map((asset) => asset.assetId)).size === assets.length)
export type FaceReviewData = z.infer<typeof faceReviewDataSchema>

function obstructed(box: Box, face: Box) {
  const x = Math.max(0, Math.min(box.right, face.right) - Math.max(box.left, face.left))
  const y = Math.max(0, Math.min(box.bottom, face.bottom) - Math.max(box.top, face.top))
  return x * y >= 0.15 * (face.right - face.left) * (face.bottom - face.top)
}

function firstFrameAt(frames: FaceReviewData['assets'][number]['frames'], time: number) {
  let left = 0
  let right = frames.length
  while (left < right) {
    const middle = Math.floor((left + right) / 2)
    if (frames[middle].time < time) left = middle + 1
    else right = middle
  }
  return left
}

export function reviewFaceObstructions(project: Project, data?: FaceReviewData): ReviewResult {
  const { width, height } = canvasSize(project)
  const assets = data?.assets ?? project.assets.flatMap((asset) => {
    if (!asset.faces) return []
    const frames = new Map<number, FaceReviewData['assets'][number]['frames'][number]>()
    for (const box of asset.faces.boxes) {
      let sample = frames.get(box.time)
      if (!sample) {
        sample = { time: box.time, boxes: [] }
        frames.set(box.time, sample)
      }
      sample.boxes.push(box)
    }
    return [{ assetId: asset.id, width: asset.faces.width, height: asset.faces.height,
      frames: [...frames.values()].sort((a, b) => a.time - b.time) }]
  })
  const footage = new Map(assets.map((asset) => [asset.assetId, asset]))
  const captions = project.captions ? timelineTranscript(project) : []
  const issues: ReviewIssue[] = []
  let samples = 0
  let clipsChecked = 0
  const clips = clipLayout(project)
  for (const clip of clips) {
    const asset = footage.get(clip.assetId)
    if (!asset) continue
    const fit = Math.min(width / asset.width, height / asset.height)
    const imageWidth = asset.width * fit
    const imageHeight = asset.height * fit
    const x = (width - imageWidth) / 2
    const y = (height - imageHeight) / 2
    const effects = project.effects.filter((effect) => effect.start < clip.end && effect.start + effect.duration > clip.start)
    const cues = captions.filter((cue) => cue.start < clip.end && cue.end > clip.start)
    const reportedEffects = new Set<string>()
    const reportedCues = new Set<(typeof cues)[number]>()
    const first = firstFrameAt(asset.frames, clip.from)
    const last = firstFrameAt(asset.frames, Math.min(clip.to, clip.from + (clip.end - clip.start) * clip.speed))
    if (last > first) clipsChecked++
    for (let index = first; index < last; index++) {
      const sample = asset.frames[index]
      samples++
      if (!sample.boxes.length) continue
      const time = clip.start + (sample.time - clip.from) / clip.speed
      // The preview/export renders overlay motion at the current 30 FPS frame.
      const overlayTime = Math.floor((time + 1e-7) * fps) / fps
      const camera = clipCamera(clip, (overlayTime - clip.start) * fps / clip.frames)
      const cropX = camera.x * width * (camera.zoom - 1)
      const cropY = camera.y * height * (camera.zoom - 1)
      const faces = sample.boxes.map((box) => ({
        left: Math.max(0, (x + box.x * imageWidth) * camera.zoom - cropX),
        right: Math.min(width, (x + (box.x + box.width) * imageWidth) * camera.zoom - cropX),
        top: Math.max(0, (y + box.y * imageHeight) * camera.zoom - cropY),
        bottom: Math.min(height, (y + (box.y + box.height) * imageHeight) * camera.zoom - cropY),
      })).filter((box) => box.right > box.left && box.bottom > box.top)
      for (const effect of effects) {
        if (reportedEffects.has(effect.id) || overlayTime < effect.start || overlayTime >= effect.start + effect.duration) continue
        const box = effectBox(trackedEffect(project, effect, overlayTime), width, height, overlayTime - effect.start)
        if (box && faces.some((face) => obstructed(box, face))) {
          reportedEffects.add(effect.id)
          issues.push({ time, clipId: clip.id, effectId: effect.id, category: '挡脸', text: `包装「${effect.text.slice(0, 36)}」可能挡脸` })
        }
      }
      const cue = cues.find((item) => item.start <= overlayTime && item.end > overlayTime)
      if (cue && !reportedCues.has(cue) && faces.some((face) => obstructed(captionBox(cue, width, height), face))) {
        reportedCues.add(cue)
        issues.push({ time, clipId: clip.id, category: '挡脸', text: `字幕「${cue.text.slice(0, 36)}」可能挡脸` })
      }
    }
  }
  return {
    issues: issues.sort((a, b) => a.time - b.time),
    message: samples
      ? `已核对 ${clipsChecked}/${clips.length} 个片段的 ${samples} 个采样帧。结果按图层边界估算，仅覆盖提供的采样帧。`
      : '没有可用采样帧。请核对素材 ID、原素材时间和片段范围。',
  }
}
