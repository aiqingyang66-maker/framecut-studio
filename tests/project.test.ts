import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  applyCommand, clipLayout, freshProject, parseSubtitles, projectDuration, readProject, timelineTranscript, type Asset,
} from '../src/shared/project'
import { overlaySvg } from '../src/shared/overlay'
import { reviewProject } from '../src/shared/review'
import { searchAssets } from '../src/shared/search'

export const asset: Asset = {
  id: '11111111-1111-4111-8111-111111111111', path: 'C:/not-read/test.mp4', name: 'test.mp4',
  duration: 10, hasAudio: true, transcript: [{ start: 3, end: 5, text: '太贵了' }],
}

test('切分并加速之后字幕、成片时长按源区间正确计算', () => {
  let project = applyCommand({ ...freshProject(), assets: [asset] }, 'insert_clip', { assetId: asset.id })
  const first = project.clips[0].id
  project = applyCommand(project, 'split_clip', { id: first, time: 2 })
  project = applyCommand(project, 'edit_clip', { id: project.clips[1].id, speed: 2 })
  assert.deepEqual(clipLayout(project).map(({ start, end, from, to }) => ({ start, end, from, to })), [
    { start: 0, end: 2, from: 0, to: 2 },
    { start: 2, end: 6, from: 2, to: 10 },
  ])
  assert.equal(projectDuration(project), 6)
  assert.deepEqual(timelineTranscript(project), [{ start: 2.5, end: 3.5, text: '太贵了' }])
  assert.deepEqual(readProject(JSON.parse(JSON.stringify(project))), project)
})

test('锁定轨道和素材边界经由共同操作接口校验', () => {
  const project = applyCommand({ ...freshProject(), assets: [asset] }, 'insert_clip', { assetId: asset.id })
  const id = project.clips[0].id
  assert.throws(() => applyCommand(project, 'edit_clip', { id, to: 12 }), /超出素材范围/)
  assert.throws(() => applyCommand({ ...project, locked: ['video'] }, 'delete_clip', { id }), /锁定/)
  assert.throws(() => applyCommand(project, 'split_clip', { id, time: 0 }), /片段内部/)
  assert.equal(project.clips[0].to, 10)
})

test('SRT/VTT 保留时间和中文台词', () => {
  assert.deepEqual(parseSubtitles('\uFEFF1\r\n00:00:00,350 --> 00:00:01,400\r\n<b>太贵了</b>\r\n'), [
    { start: 0.35, end: 1.4, text: '太贵了' },
  ])
  assert.deepEqual(parseSubtitles('WEBVTT\n\n00:02.000 --> 00:03.350 align:start\nhello\nworld\n'), [
    { start: 2, end: 3.35, text: 'hello world' },
  ])
})

test('预览 SVG 在指定时段显示包装并转义模型返回的文字', () => {
  let project = applyCommand({ ...freshProject(), assets: [asset] }, 'insert_clip', { assetId: asset.id })
  project = applyCommand(project, 'add_effect', {
    start: 1, duration: 1, x: .5, y: .5, size: 64, color: '#aaffee', shape: 'badge', style: 'pop', text: '<svg> & 我',
  })
  assert.doesNotMatch(overlaySvg(project, [], 0.8), /&lt;svg&gt;/)
  assert.match(overlaySvg(project, [], 1.25), /&lt;svg&gt; &amp; 我/)
  assert.doesNotMatch(overlaySvg(project, [], 2.11), /<rect /)
})

function dialogueProject() {
  const dialogue = { ...asset, transcript: [
    { start: 6, end: 7, text: '第三句' },
    { start: 0.1, end: 0.8, text: '第一句' },
    { start: 0.6, end: 1, text: '第一句的尾音' },
    { start: 3, end: 4, text: '第二句' },
  ] }
  const project = applyCommand({ ...freshProject(), assets: [dialogue] }, 'insert_clip', { assetId: asset.id })
  return applyCommand(project, 'add_sound', { start: 6, volume: 1, preset: 'ding' })
}

test('按字幕压缩间隔时保留台词、片段头尾和包装与字幕的对齐', () => {
  const original = dialogueProject()
  const project = applyCommand(original, 'trim_dialogue_gaps', { id: original.clips[0].id })
  assert.deepEqual(project.clips.map(({ from, to }) => [from, to]), [[0, 1.2], [2.8, 4.2], [5.8, 10]])
  assert.equal(project.clips[0].id, original.clips[0].id)
  assert.equal(projectDuration(project), 6.8)
  const third = timelineTranscript(project).find((line) => line.text === '第三句')
  assert(third && Math.abs(third.start - project.sounds[0].start) < 1e-8)
  assert.equal(projectDuration(original), 10)
})

test('保留与包装重合的间隔，遵循会移动的轨道和字幕锁定', () => {
  const original = dialogueProject()
  const withEffect = applyCommand(original, 'add_effect', {
    start: 1.8, duration: 0.7, text: '花字', x: .5, y: .4, size: 60, color: '#ffdc58', shape: 'text', style: 'pop',
  })
  const input = { id: original.clips[0].id }
  const project = applyCommand({ ...withEffect, locked: ['effects'] }, 'trim_dialogue_gaps', input)
  assert.equal(projectDuration(project), 8.4)
  assert.equal(project.effects[0].start, 1.8)
  assert.throws(() => applyCommand({ ...withEffect, locked: ['sound'] }, 'trim_dialogue_gaps', input), /解锁/)
  assert.throws(() => applyCommand({ ...withEffect, locked: ['captions'] }, 'trim_dialogue_gaps', input), /解锁字幕/)
  assert.throws(() => applyCommand(original, 'trim_dialogue_gaps', { ...input, keepGap: 2 }), /保留间隔/)
})

test('变速片段的间隔以成片帧为准，少量四舍五入不影响总时长', () => {
  const original = dialogueProject()
  const id = original.clips[0].id
  const fast = applyCommand(original, 'edit_clip', { id, speed: 1.5, from: .07, to: 9.86 })
  const trimmed = applyCommand(fast, 'trim_dialogue_gaps', { id, minimumGap: .8, keepGap: .4 })
  assert(Math.abs(projectDuration(fast) - projectDuration(trimmed) - 1.8) < 1e-8)
  assert.deepEqual(trimmed.clips.map((clip) => clip.speed), [1.5, 1.5, 1.5])
  assert.equal(trimmed.clips[0].from, .07)
  assert.equal(trimmed.clips.at(-1)?.to, 9.86)
})

test('检查能定位包装贴边、字幕遮挡、重叠和长字幕截断', () => {
  const original = dialogueProject()
  const project = applyCommand({ ...original, captions: true, assets: original.assets.map((asset) => ({
    ...asset, transcript: [...asset.transcript, { start: 7.1, end: 9, text: '很长的字幕'.repeat(24) }],
  })) }, 'add_effect', {
    start: 3.2, duration: 0.4, text: '紧贴字幕', x: .5, y: .95, size: 60, color: '#ffdc58', shape: 'badge', style: 'none',
  })
  const issues = reviewProject(project)
  assert(issues.some(({ text }) => text.includes('字幕时段重叠')))
  assert(issues.some(({ text }) => text.includes('截断')))
  assert(issues.some(({ text, effectId }) => text.includes('贴边') && effectId === project.effects[0].id))
  assert(issues.some(({ text, time }) => text.includes('遮挡字幕') && time === 3.2))
  assert.deepEqual(reviewProject(project, 9.5, 10), [])
  assert(!reviewProject({ ...project, captions: false }).some(({ category }) => category === '字幕'))
})

test('工程素材搜索匹配文件名或台词，并保留命中的源时间', () => {
  const [asset] = dialogueProject().assets
  const assets = [{ ...asset, name: 'Demo 01.mp4' }]
  assert.equal(searchAssets(assets, ' ＤＥＭＯ ')[0]?.asset.name, 'Demo 01.mp4')
  assert.equal(searchAssets(assets, '第三句')[0]?.match?.start, 6)
  assert.equal(searchAssets(assets, '').length, 1)
  assert.equal(searchAssets(assets, '不存在').length, 0)
})

test('人名条和贴纸由同一包装渲染器生成，自由画需要路径', () => {
  const project = dialogueProject()
  const data = { start: 1.2, duration: 1, text: '主持人', x: .5, y: .7, size: 65, color: '#ffdc58', style: 'none' }
  const nameplate = applyCommand(project, 'add_effect', { ...data, shape: 'lower-third' })
  const sticker = applyCommand(nameplate, 'add_effect', { ...data, shape: 'sticker', sticker: 'star' })
  assert.match(overlaySvg(sticker, [], 1.5), /<rect.*主持人.*<path/)
  assert.throws(() => applyCommand(sticker, 'add_effect', { ...data, shape: 'drawing' }), /自由画/)
})
