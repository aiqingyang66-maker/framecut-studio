import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { inspectMedia } from '../src/main/media'
import { scanFaces, testFaces, trackOverlay } from '../src/main/perception'
import { overlaySvg, trackedEffect } from '../src/shared/overlay'
import { reviewFaceObstructions } from '../src/shared/face-review'
import { faceBoxesAt } from '../src/shared/perception'
import { applyCommand, freshProject, readProject, timelineTranscript, type Asset } from '../src/shared/project'

test('裁剪与变速后保留词级时间戳，并按可见的字幕区间截断', () => {
  const asset: Asset = {
    id: crypto.randomUUID(), path: 'fixture.mp4', name: '台词', duration: 10, hasAudio: true,
    transcript: [{ start: 1, end: 5, text: 'the quick test', words: [
      { start: 1, end: 1.5, text: 'the' },
      { start: 1.5, end: 2.5, text: ' quick' },
      { start: 3, end: 5, text: ' test' },
    ] }],
  }
  const project = readProject({
    ...freshProject(), assets: [asset], clips: [{ id: crypto.randomUUID(), assetId: asset.id, from: 2, to: 4, speed: 2, volume: 1 }],
  })
  assert.deepEqual(timelineTranscript(project)[0].words, [
    { start: 0, end: .25, text: ' quick' }, { start: .5, end: 1, text: ' test' },
  ])
})

test('包装的逐时位置可以编辑，跟踪在失去目标时回到原位置', () => {
  const asset: Asset = { id: crypto.randomUUID(), path: 'fixture.mp4', name: 'fixture', duration: 3, hasAudio: false, transcript: [] }
  let project = applyCommand({ ...freshProject(), assets: [asset] }, 'insert_clip', { assetId: asset.id })
  project = applyCommand(project, 'add_effect', { start: 0, duration: 2, text: 'x', shape: 'text', style: 'none',
    x: .3, y: .2, color: '#ffffff', size: 40 })
  project.effects[0].faceTrack = {
    clipId: project.clips[0].id, assetId: asset.id, aspect: '16:9',
    points: [{ time: 0, dx: 0, dy: 0 }, { time: .125, dx: .2, dy: .1 }, { time: 1, dx: .3, dy: .1 }],
  }
  const saved = readProject(JSON.parse(JSON.stringify(project)))
  assert.match(overlaySvg(saved, [], .0625), /translate\(512 /)
  assert.match(overlaySvg(saved, [], .5), /translate\(384 /)
  const edited = applyCommand(saved, 'edit_effect', { id: project.effects[0].id, x: .4 })
  assert.match(overlaySvg(edited, [], .0625), /translate\(640 /)
  const corrected = applyCommand({ ...edited, assets: [{ ...edited.assets[0], transcript: [
    { start: 0, end: 1, text: 'wrong', words: [{ start: 0, end: 1, text: 'wrong' }] },
  ] }] }, 'edit_caption_text', { assetId: asset.id, cueIndex: 0, expected: 'wrong', text: 'right' })
  assert.equal(corrected.assets[0].transcript[0].words, undefined)
})

test('跟踪在镜头运动及切分后连续，挡脸检查读取工程本地分析', () => {
  const asset: Asset = { id: crypto.randomUUID(), path: 'fixture.mp4', name: 'fixture', duration: 3, hasAudio: false, transcript: [],
    faces: { width: 1280, height: 720, interval: 1, boxes: [
      { time: 1, person: 1, score: 1, x: .5, y: .4, width: .1, height: .2 },
    ] } }
  let project = applyCommand({ ...freshProject(), assets: [asset] }, 'insert_clip', { assetId: asset.id })
  project = applyCommand(project, 'edit_clip', { id: project.clips[0].id, startZoom: 1, endZoom: 2, endPanX: .3 })
  project = applyCommand(project, 'add_effect', { start: 0, duration: 2, text: 'x', shape: 'badge', style: 'none',
    x: .55, y: .5, color: '#ffffff', size: 100 })
  project.effects[0].faceTrack = { clipId: project.clips[0].id, assetId: asset.id, aspect: '16:9',
    anchor: { x: .55, y: .5, screenX: .55, screenY: .5 },
    points: [{ time: 0, dx: 0, dy: 0 }, { time: 1, dx: 0, dy: 0 }, { time: 2, dx: 0, dy: 0 }] }
  const before = trackedEffect(project, project.effects[0], 1)
  const split = applyCommand(project, 'split_clip', { id: project.clips[0].id, time: .5 })
  assert.deepEqual(trackedEffect(split, split.effects[0], 1), before)
  assert(before.x > .55)
  assert(reviewFaceObstructions(split).issues.some((issue) => issue.effectId === project.effects[0].id))
})

const python = process.env.FRAMECUT_TEST_PYTHON
test('OpenCV 用真实人脸分组，并跟踪移动的包装目标', { skip: !python, timeout: 60_000 }, async () => {
  const fixtures = resolve('.models/fixtures')
  const config = { localPython: resolve(python!), perceptionModels: resolve('.models/Perception') }
  const signal = new AbortController().signal
  await testFaces(config, signal)
  const twoFaces = await inspectMedia(resolve(fixtures, 'two-faces.mp4'))
  const scan = await scanFaces(twoFaces, config, signal)
  assert.equal(scan.boxes.length, 6)
  assert.equal(new Set(scan.boxes.map(({ person }) => person)).size, 2)
  for (const time of [0, 1, 2]) {
    const [left, right] = faceBoxesAt(scan, time).sort((a, b) => a.x - b.x)
    assert.equal(left.person, faceBoxesAt(scan, 0).find((box) => box.x < .5)?.person)
    assert.equal(right.person, faceBoxesAt(scan, 0).find((box) => box.x > .5)?.person)
  }
  const moving = await inspectMedia(resolve(fixtures, 'moving-face.mp4'))
  let project = applyCommand({ ...freshProject(), assets: [moving] }, 'insert_clip', { assetId: moving.id })
  project = applyCommand(project, 'add_effect', { start: 0, duration: 2.5, text: 'x', shape: 'text', style: 'none',
    x: .31, y: .18, color: '#ffffff', size: 40 })
  const track = await trackOverlay(project, project.effects[0], moving, config, signal)
  assert(track.points.length >= 17)
  assert(track.points.at(-1)!.dx > .14)
  assert(Math.abs(track.points.at(-1)!.dy) < .02)
})
