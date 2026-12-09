import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  applyCommand, clipLayout, freshProject, parseSubtitles, projectDuration, readProject, timelineTranscript, type Asset,
} from '../src/shared/project'
import { overlaySvg } from '../src/shared/overlay'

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

test('带词时间的 VTT 随剪切和变速映射，不编造普通字幕的逐字时间',()=>{
 const transcript=parseSubtitles('WEBVTT\n\n00:00:01.000 --> 00:00:03.000\n你好<00:00:02.000>世界')
 let project=applyCommand({...freshProject(),assets:[{...asset,transcript}]},'insert_clip',{assetId:asset.id})
 project=applyCommand(project,'edit_clip',{id:project.clips[0].id,from:1.5,to:3,speed:2})
 assert.deepEqual(timelineTranscript(project)[0].words,[{start:0,end:.25,text:'你好'},{start:.25,end:.75,text:'世界'}])
 assert.equal(parseSubtitles('00:00:00,000 --> 00:00:01,000\n你好')[0].words,undefined)
})
