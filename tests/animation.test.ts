import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { defaultAnimation, parseAnimationSource, sampleAnimation, type Animation } from '../src/shared/animation'
import { overlaySvg } from '../src/shared/overlay'
import { applyCommand, freshProject, readProject } from '../src/shared/project'
import { reviewProject } from '../src/shared/review'
import { exportMovie, inspectMedia, mediaTool } from '../src/main/media'

const linearAnimation = (): Animation => ({
  version: 1,
  keyframes: [
    { at: 0, x: -.3, y: 0, scale: 1, rotation: 0, opacity: 1 },
    { at: 1, x: .3, y: 0, scale: 1, rotation: 0, opacity: 1 },
  ],
  parameters: { travel: 1, zoom: 1, spin: 1, opacity: 1 },
})

const effectInput = {
  shape: 'drawing', style: 'none', text: '动画', size: 100, color: '#00ff00', x: .5, y: .5, start: .2, duration: .6,
  points: [{ x: -.04, y: 0 }, { x: .04, y: 0 }],
}

test('关键帧 JSON 拒绝重复或缺失端点、未知字段、代码和非数值参数', () => {
  const animation = defaultAnimation()
  assert.deepEqual(parseAnimationSource(JSON.stringify(animation)), animation)
  assert.throws(() => parseAnimationSource('alert(1)'), /有效的动画 JSON/)
  assert.throws(() => parseAnimationSource(' '.repeat(16_385)), /16,384/)
  assert.throws(() => parseAnimationSource(JSON.stringify({ ...animation, script: '<script/>' })))
  assert.throws(() => parseAnimationSource(JSON.stringify({
    ...animation, keyframes: animation.keyframes.map((keyframe) => ({ ...keyframe, x: 'url(https://example.org)' })),
  })))
  assert.throws(() => parseAnimationSource(JSON.stringify({ ...animation, keyframes: animation.keyframes.slice(1) })), /严格递增/)
  assert.throws(() => parseAnimationSource(JSON.stringify({
    ...animation, keyframes: [animation.keyframes[0], ...animation.keyframes],
  })), /严格递增/)
})

test('按图层进度插值、从上一帧应用缓动，并对四个露出参数取样', () => {
  const animation = linearAnimation()
  animation.keyframes[1] = { at: 1, x: .3, y: .2, scale: 2, rotation: 180, opacity: .5, easing: 'ease-in' }
  animation.parameters = { travel: 2, zoom: .5, spin: .5, opacity: .5 }
  const sample = sampleAnimation(animation, .5)
  assert(Math.abs(sample.x + .3) < 1e-9)
  assert.deepEqual({ ...sample, x: 0 }, { x: 0, y: .1, scale: .625, rotation: 22.5, opacity: .4375 })
  assert.deepEqual(sampleAnimation(animation, -1), sampleAnimation(animation, 0))
  assert.deepEqual(sampleAnimation(animation, 2), sampleAnimation(animation, 1))
  animation.keyframes[1].easing = 'hold'
  assert.deepEqual(sampleAnimation(animation, .999), sampleAnimation(animation, 0))
  assert.equal(sampleAnimation(animation, 1).rotation, 90)
})

test('包装命令保存、移动、拉长和移除动画，预览与版面检查读取参数', () => {
  const asset = { id: crypto.randomUUID(), path: 'source.mp4', name: 'source', duration: 3, hasAudio: false, transcript: [] }
  const base = applyCommand({ ...freshProject(), assets: [asset] }, 'insert_clip', { assetId: asset.id })
  const old = applyCommand(base, 'add_effect', effectInput)
  const id = old.effects[0].id
  const animation = linearAnimation()
  const edited = applyCommand(old, 'edit_effect', { id, animation, start: .5, duration: 1 })
  const reopened = readProject(JSON.parse(JSON.stringify(edited)))
  assert.deepEqual(reopened.effects[0].animation, animation)
  assert.doesNotMatch(overlaySvg(reopened, [], .49), /polyline/)
  assert.match(overlaySvg(reopened, [], .5), /translate\(256 360\) rotate\(0\) scale\(1\)/)
  assert.match(overlaySvg(reopened, [], 1), /translate\(640 360\)/)
  assert.doesNotMatch(overlaySvg(reopened, [], 1.5), /polyline/)
  assert.equal(reviewProject(reopened).length, 0)

  const wide = { ...animation, parameters: { ...animation.parameters, travel: 2 } }
  const moved = applyCommand(reopened, 'edit_effect', { id, animation: wide })
  assert(reviewProject(moved).some(({ effectId, category }) => effectId === id && category === '版面'))
  assert.throws(() => applyCommand({ ...reopened, locked: ['effects'] }, 'edit_effect', { id, animation: wide }), /锁定/)
  assert.throws(() => applyCommand(reopened, 'edit_effect', { id, animation: { ...animation, url: 'https://example.org' } }))
  const cleared = applyCommand(reopened, 'edit_effect', { id, animation: null })
  assert.equal(cleared.effects[0].animation, undefined)
  assert.doesNotMatch(overlaySvg(cleared, [], .5), /rotate/)
})

test('Windows FFmpeg 导出的动画在关键帧区间内从左移到右', { timeout: 120_000 }, async () => {
  const work = await mkdtemp(join(tmpdir(), 'framecut-animation-'))
  try {
    const source = join(work, 'source.mp4')
    const output = join(work, 'animation.mp4')
    await mediaTool('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi',
      '-i', 'color=c=blue:s=320x180:d=1.2:r=30', '-c:v', 'libx264', source])
    const asset = await inspectMedia(source)
    let project = applyCommand({ ...freshProject(), assets: [asset] }, 'insert_clip', { assetId: asset.id })
    project = applyCommand(project, 'add_effect', { ...effectInput, animation: linearAnimation() })
    await exportMovie(project, output, work, new AbortController().signal, () => {})

    const greenAt = async (time: string, x: number) => {
      const { stdout } = await mediaTool('ffmpeg', ['-v', 'error', '-ss', time, '-i', output,
        '-frames:v', '1', '-vf', 'scale=320:180', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'])
      assert.equal(stdout.length, 320 * 180 * 3)
      const pixel = (90 * 320 + x) * 3
      return stdout[pixel + 1] > 160 && stdout[pixel + 2] < 90
    }
    assert.equal(await greenAt('0.1', 96), false)
    assert.equal(await greenAt('0.3', 96), true)
    assert.equal(await greenAt('0.3', 224), false)
    assert.equal(await greenAt('0.7', 96), false)
    assert.equal(await greenAt('0.7', 224), true)
    assert.equal(await greenAt('0.9', 256), false)
  } finally {
    await rm(work, { force: true, recursive: true })
  }
})
