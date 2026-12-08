import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { defaultSettings } from '../src/shared/bridge'
import { applyCommand, clipLayout, freshProject } from '../src/shared/project'
import { exportMovie, inspectMedia, mediaTool } from '../src/main/media'
import { detectBeatCuts } from '../src/main/media-beats'
import { derivativeSchema } from '../src/shared/media-edit'
import { renderMediaDerivative } from '../src/main/media-derivatives'
import { maskStillImage, separateClipStems } from '../src/main/media-models'
import { renderSuperResolution } from '../src/main/super-resolution'

const signal = () => new AbortController().signal
const ffmpeg = (...args: string[]) => mediaTool('ffmpeg', ['-v', 'error', '-y', ...args])

async function projectWithClip(source: string) {
  const asset = await inspectMedia(source)
  return applyCommand({ ...freshProject(), assets: [asset] }, 'insert_clip', { assetId: asset.id })
}

async function rgbPixel(file: string, timestamp: string, x: number, y: number) {
  const { stdout } = await ffmpeg('-ss', timestamp, '-i', file, '-frames:v', '1', '-vf',
    `format=rgb24,crop=1:1:${x}:${y}`, '-f', 'rawvideo', '-')
  assert.equal(stdout.length, 3)
  return [...stdout]
}

test('黑白淡入淡出、响度统一和人声增强沿用正常的导出流程', { timeout: 60_000 }, async () => {
  const work = await mkdtemp(join(tmpdir(), 'framecut-process-test-'))
  try {
    const input = join(work, '声音 source.mp4')
    const output = join(work, '处理中 export.mp4')
    await ffmpeg('-f', 'lavfi', '-i', 'color=c=blue:s=160x90:d=8:r=30',
      '-f', 'lavfi', '-i', 'sine=frequency=600:duration=8', '-af', 'volume=0.12',
      '-c:v', 'libx264', '-c:a', 'aac', '-shortest', input)
    let project = await projectWithClip(input)
    project = applyCommand(project, 'split_clip_at_scenes', { id: project.clips[0].id, times: [3, 6] })
    project = applyCommand(project, 'edit_clip', { id: project.clips[0].id, normalizeAudio: true, speechCleanup: true })
    project = applyCommand(project, 'edit_clip', { id: project.clips[1].id, transition: 'black' })
    project = applyCommand(project, 'edit_clip', { id: project.clips[2].id, transition: 'white' })
    await exportMovie(project, output, work, signal(), () => {})
    assert(Math.abs((await inspectMedia(output)).duration - 8) < .04)
    assert((await rgbPixel(output, '2', 640, 360))[2] > 210)
    assert((await rgbPixel(output, '3', 640, 360)).every((value) => value < 12))
    assert((await rgbPixel(output, '6', 640, 360)).every((value) => value > 240))
    const averagePower = async (at: string) => {
      const { stdout } = await ffmpeg('-ss', at, '-i', output, '-t', '0.5', '-map', '0:a:0',
        '-ac', '1', '-ar', '8000', '-f', 's16le', '-')
      assert.equal(stdout.byteLength, 8000)
      let total = 0
      for (let offset = 0; offset < stdout.length; offset += 2) total += stdout.readInt16LE(offset) ** 2
      return total / (stdout.length / 2)
    }
    assert(await averagePower('1.1') > 20 * await averagePower('4.1'))
    assert(await averagePower('3.8') > 5_000, 'second clip must retain its original quiet audio')
    const split = applyCommand(project, 'split_clip', { id: project.clips[1].id, time: 4.4 })
    assert.equal(split.clips[1].transition, 'black')
    assert.equal(split.clips[2].transition, undefined)
  } finally {
    await rm(work, { force: true, recursive: true })
  }
})

test('节拍检测将源音频瞬态映射到变速且裁剪的时间线', { timeout: 30_000 }, async () => {
  const work = await mkdtemp(join(tmpdir(), 'framecut-beat-test-'))
  try {
    const input = join(work, 'beat source.mp4')
    await ffmpeg('-f', 'lavfi', '-i', 'color=c=blue:s=160x90:d=3.6:r=30', '-f', 'lavfi', '-i',
      'aevalsrc=if(lt(mod(t\\,0.5)\\,0.045)\\,0.85*sin(2*PI*110*t)\\,0):sample_rate=8000:d=3.6',
      '-c:v', 'libx264', '-c:a', 'aac', '-shortest', input)
    let project = await projectWithClip(input)
    const id = project.clips[0].id
    project = applyCommand(project, 'edit_clip', { id, from: .2, to: 3.1, speed: 1.5 })
    const clip = clipLayout(project)[0]
    const beats = await detectBeatCuts(input, clip, signal())
    assert.equal(beats.length, 6)
    for (const [index, beat] of beats.entries()) assert(Math.abs(beat - (.3 + index * .5) / 1.5) <= 1 / 30)
    const cut = applyCommand(project, 'split_clip_at_scenes', { id, times: beats })
    assert.equal(cut.clips.length, 7)
    assert.equal(clipLayout(cut).at(-1)?.end, clip.end)
  } finally {
    await rm(work, { force: true, recursive: true })
  }
})

test('生成可读取的 2× 放大、60 FPS 补帧和指定区域修复视频', { timeout: 60_000 }, async () => {
  const work = await mkdtemp(join(tmpdir(), 'framecut-derivative-test-'))
  try {
    const input = join(work, 'input.mp4')
    const upscale = join(work, '2x.mp4')
    const interpolate = join(work, '60fps.mp4')
    const repair = join(work, '区域修复.mp4')
    const recipe = join(work, 'JSON.mp4')
    await ffmpeg('-f', 'lavfi', '-i', 'color=c=blue:s=160x90:d=1.5:r=20',
      '-vf', 'drawbox=x=30:y=20:w=32:h=24:color=yellow:t=fill', '-c:v', 'libx264', input)
    const [clip] = clipLayout(await projectWithClip(input))
    const recipeOptions = derivativeSchema.parse({ kind: 'recipe', recipe: { version: 1, steps: [
      { op: 'crop', region: { x: 0, y: 0, width: .5, height: .8 } },
      { op: 'flip', axis: 'horizontal' }, { op: 'grade', saturation: 0 },
    ] } })
    assert.equal(derivativeSchema.safeParse({ kind: 'recipe', recipe: { version: 1, steps: [{ op: 'movie' }] } }).success, false)
    assert(recipeOptions.kind === 'recipe')
    await renderMediaDerivative(input, clip, recipeOptions, recipe, signal())
    await renderMediaDerivative(input, clip, { kind: 'upscale' }, upscale, signal())
    await renderMediaDerivative(input, clip, { kind: 'interpolate' }, interpolate, signal())
    await renderMediaDerivative(input, clip, { kind: 'repair', region: {
      x: 26 / 160, y: 16 / 90, width: 40 / 160, height: 32 / 90,
    } }, repair, signal())
    const info = async (file: string) => {
      const { stdout } = await mediaTool('ffprobe', ['-v', 'error', '-select_streams', 'v:0',
        '-show_entries', 'stream=width,height,avg_frame_rate,nb_frames', '-of', 'json', file])
      return JSON.parse(stdout.toString()).streams[0]
    }
    assert.deepEqual(await info(upscale), { width: 320, height: 180, avg_frame_rate: '20/1', nb_frames: '30' })
    assert.deepEqual(await info(interpolate), { width: 160, height: 90, avg_frame_rate: '60/1', nb_frames: '90' })
    assert.deepEqual(await info(recipe), { width: 80, height: 72, avg_frame_rate: '20/1', nb_frames: '30' })
    const gray = await rgbPixel(recipe, '0.5', 39, 31)
    assert(gray[0] > 150 && Math.max(...gray) - Math.min(...gray) < 8)
    assert((await rgbPixel(input, '0.5', 45, 31))[0] > 190)
    const [red, , blue] = await rgbPixel(repair, '0.5', 45, 31)
    assert(red < 20 && blue > 220, 'expected the yellow patch to be replaced with blue pixels')
  } finally {
    await rm(work, { force: true, recursive: true })
  }
})

const { FRAMECUT_U2NET_PYTHON, FRAMECUT_U2NET_ONNX, FRAMECUT_U2NET_IMAGE,
  FRAMECUT_SPLEETER_EXE, FRAMECUT_SPLEETER_MODELS, FRAMECUT_SPLEETER_AUDIO } = process.env

test('FSRCNN CPU 模型逐帧放大两倍，保留选中源区间与音轨', {
  skip: !process.env.FRAMECUT_SUPERRES_PYTHON || !process.env.FRAMECUT_SUPERRES_MODEL, timeout: 120_000,
}, async () => {
  const work = await mkdtemp(join(tmpdir(), 'framecut-superres-test-'))
  try {
    const input = join(work, '输入.mp4')
    const output = join(work, '输出.mp4')
    await ffmpeg('-f', 'lavfi', '-i', 'testsrc2=s=80x48:r=30:d=2', '-f', 'lavfi', '-i', 'sine=frequency=400:duration=2',
      '-c:v', 'libx264', '-c:a', 'aac', '-shortest', input)
    const [clip] = clipLayout(await projectWithClip(input))
    await renderSuperResolution(input, { ...clip, from: .5, to: 1.5 }, output,
      { ...defaultSettings, superresPython: process.env.FRAMECUT_SUPERRES_PYTHON,
        superresModel: process.env.FRAMECUT_SUPERRES_MODEL }, signal())
    const { stdout } = await mediaTool('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', output])
    const streams = JSON.parse(stdout.toString()).streams
    assert.equal(streams[0].width, 160)
    assert.equal(streams[0].height, 96)
    assert.equal(streams[0].nb_frames, '30')
    const asset = await inspectMedia(output)
    assert(asset.hasAudio && Math.abs(asset.duration - 1) < .05)
    assert((await rgbPixel(output, '0.5', 40, 20)).some((value) => value > 40))
  } finally {
    await rm(work, { recursive: true, force: true })
  }
})

test('CPU U²-Net 对图片输出实际的透明和不透明像素', {
  skip: !FRAMECUT_U2NET_PYTHON || !FRAMECUT_U2NET_ONNX || !FRAMECUT_U2NET_IMAGE, timeout: 120_000,
}, async () => {
  const work = await mkdtemp(join(tmpdir(), 'framecut-mask-test-'))
  try {
    const output = join(work, '透明抠像.png')
    await maskStillImage(FRAMECUT_U2NET_IMAGE!, output, { ...defaultSettings, u2netPython: FRAMECUT_U2NET_PYTHON,
      u2netModel: FRAMECUT_U2NET_ONNX }, signal())
    const { stdout } = await ffmpeg('-i', output, '-vf', 'alphaextract,scale=128:128', '-f', 'rawvideo', '-')
    assert.equal(stdout.length, 128 * 128)
    assert(stdout.some((value) => value < 20) && stdout.some((value) => value > 235))
  } finally {
    await rm(work, { force: true, recursive: true })
  }
})

test('Windows sherpa-onnx 使用真实 Spleeter 模型分离人声和伴奏', {
  skip: !FRAMECUT_SPLEETER_EXE || !FRAMECUT_SPLEETER_MODELS || !FRAMECUT_SPLEETER_AUDIO, timeout: 240_000,
}, async () => {
  const work = await mkdtemp(join(tmpdir(), 'framecut-stems-test-'))
  try {
    const source = join(work, '分轨素材.mp4')
    await ffmpeg('-f', 'lavfi', '-i', 'color=c=blue:s=160x90:d=8:r=30', '-i', FRAMECUT_SPLEETER_AUDIO!,
      '-t', '8', '-c:v', 'libx264', '-c:a', 'aac', source)
    const [clip] = clipLayout(await projectWithClip(source))
    const output = await separateClipStems(source, clip, work, { ...defaultSettings, spleeterExe: FRAMECUT_SPLEETER_EXE,
      spleeterModelDir: FRAMECUT_SPLEETER_MODELS }, signal())
    const extract = async (name: string) => {
      const { stdout } = await ffmpeg('-i', join(output, name), '-ac', '1', '-ar', '8000', '-f', 's16le', '-')
      assert(Math.abs(stdout.length / 16000 - 8) < .25)
      assert(stdout.some((byte) => byte !== 0))
      return stdout
    }
    assert.notDeepEqual(await extract('vocals.wav'), await extract('accompaniment.wav'))
  } finally {
    await rm(work, { force: true, recursive: true })
  }
})
