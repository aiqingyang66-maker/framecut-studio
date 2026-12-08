import { copyFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Settings } from '../shared/bridge'
import type { clipLayout } from '../shared/project'
import { checkVideoPath, mediaTool } from './media'
import { writeDerivative } from './media-derivatives'
import { configuredMediaModels } from './media-models'

const worker = `
import cv2
import math
import sys

cv2.setNumThreads(2)
source = cv2.VideoCapture("source.avi")
writer = None
try:
    if not source.isOpened():
        raise RuntimeError("Cannot open source video")
    width = int(source.get(cv2.CAP_PROP_FRAME_WIDTH))
    height = int(source.get(cv2.CAP_PROP_FRAME_HEIGHT))
    fps = source.get(cv2.CAP_PROP_FPS)
    expected = int(source.get(cv2.CAP_PROP_FRAME_COUNT))
    if not math.isfinite(fps) or fps <= 0 or width * height > 1920 * 1080:
        raise RuntimeError("FSRCNN input must be at most 1920 x 1080 pixels")
    model = cv2.dnn_superres.DnnSuperResImpl_create()
    model.readModel("model.pb")
    model.setModel("fsrcnn", 2)
    model.setPreferableBackend(cv2.dnn.DNN_BACKEND_OPENCV)
    model.setPreferableTarget(cv2.dnn.DNN_TARGET_CPU)
    writer = cv2.VideoWriter("upscaled.avi", cv2.VideoWriter_fourcc(*"FFV1"), fps, (width * 2, height * 2))
    if not writer.isOpened():
        raise RuntimeError("Cannot create lossless video")
    count = 0
    while True:
        valid, frame = source.read()
        if not valid:
            break
        upscaled = model.upsample(frame)
        if upscaled.shape[:2] != (height * 2, width * 2):
            raise RuntimeError("Select the FSRCNN_x2.pb model")
        writer.write(upscaled)
        count += 1
    if count == 0 or count != expected:
        raise RuntimeError("Source video decoding ended before the final frame")
finally:
    source.release()
    if writer is not None:
        writer.release()
`

export async function renderSuperResolution(path: string, clip: ReturnType<typeof clipLayout>[number],
  output: string, settings: Settings, signal: AbortSignal) {
  if (!(await configuredMediaModels(settings)).superres) throw new Error('请先在设置 → 本地素材模型中配置 FSRCNN Python 和 FSRCNN_x2.pb')
  await checkVideoPath(path)
  const workspace = await mkdtemp(join(tmpdir(), 'framecut-superres-'))
  const duration = (clip.to - clip.from).toFixed(6)
  try {
    await copyFile(settings.superresModel!, join(workspace, 'model.pb'))
    await mediaTool('ffmpeg', ['-v', 'error', '-nostdin', '-ss', clip.from.toFixed(6), '-t', duration,
      '-i', path, '-an', '-vf', 'fps=30,scale=ceil(iw*sar/2)*2:ceil(ih/2)*2,setsar=1',
      '-c:v', 'ffv1', join(workspace, 'source.avi')], 30 * 60_000, signal)
    await mediaTool(settings.superresPython!, ['-I', '-c', worker], 60 * 60_000, signal, workspace)
    await writeDerivative(output, signal, async (partial) => {
      await mediaTool('ffmpeg', ['-v', 'error', '-nostdin', '-i', join(workspace, 'upscaled.avi'),
        '-ss', clip.from.toFixed(6), '-i', path, '-t', duration, '-map', '0:v:0', '-map', '1:a:0?',
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p', '-c:a', 'aac',
        '-movflags', '+faststart', partial], 30 * 60_000, signal)
    })
  } finally {
    await rm(workspace, { force: true, recursive: true, maxRetries: 3, retryDelay: 100 })
  }
}
