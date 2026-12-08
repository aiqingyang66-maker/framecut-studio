import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { analyzeBeatReference } from '../src/main/beat-analysis'
import { mediaTool } from '../src/main/media'
import { createModel } from '../src/main/model'
import { reviewSubtitlesWithModel } from '../src/main/subtitle-review'
import { defaultSettings } from '../src/shared/bridge'
import { faceReviewDataSchema, reviewFaceObstructions } from '../src/shared/face-review'
import { applyCommand, freshProject, readProject, timelineTranscript, type Asset, type Project } from '../src/shared/project'
import { reviewApprovedNames } from '../src/shared/proofreading'
import { reviewProject, type ReviewIssue } from '../src/shared/review'

const asset: Asset = {
  id: '2f58038a-0896-408c-a02d-663dce930a83', path: 'C:/private/source.mp4', name: 'source.mp4',
  duration: 5, hasAudio: true, transcript: [
    { start: 2, end: 2.75, text: '青阳街到的 A+B' }, { start: 3, end: 3.6, text: '欢迎大家。' },
  ],
}

function createProject() {
  return applyCommand({ ...freshProject(), assets: [asset] }, 'insert_clip', { assetId: asset.id })
}

function addBadge(project: Project, start: number, y: number, text = '标题') {
  return applyCommand(project, 'add_effect', {
    start, duration: .7, text, x: .5, y, size: 95, color: '#ffdc58', shape: 'badge', style: 'none',
  })
}

function applySuggestion(project: Project, issue: ReviewIssue) {
  assert(issue.action)
  return applyCommand(project, issue.action.name, issue.action.input)
}

test('挡脸使用裁剪后的素材时间、变速、采样位置和留黑区域', async () => {
  const data = faceReviewDataSchema.parse(JSON.parse(await readFile(new URL('./fixtures/review-faces.json', import.meta.url), 'utf8')))
  let project: Project = { ...createProject(), aspect: '9:16' }
  project = applyCommand(project, 'edit_clip', { id: project.clips[0].id, from: 2.4, to: 4, speed: 2 })
  project = addBadge(project, .1, .13, '留黑区')
  project = addBadge(project, .1, .5, '实际遮挡')
  const result = reviewFaceObstructions(project, data)
  assert.match(result.message, /2 个采样帧/)
  assert.equal(result.issues.length, 1)
  assert.equal(result.issues[0].effectId, project.effects[1].id)
  assert(Math.abs(result.issues[0].time - .2) < 1e-8)
  assert.equal(result.issues[0].clipId, project.clips[0].id)
  assert(reviewProject(project).every((issue) => issue.category !== '挡脸'))
  assert.match(reviewFaceObstructions(project, { ...data, assets: [] }).message, /没有可用采样帧/)
  const invalid = structuredClone(data)
  invalid.assets[0].frames.reverse()
  assert(!faceReviewDataSchema.safeParse(invalid).success)
})

test('挡脸按输出字幕可见性检测底部画面中的脸', () => {
  const project = { ...createProject(), captions: true }
  const data = faceReviewDataSchema.parse({
    version: 1, assets: [{
      assetId: asset.id, width: 1920, height: 1080,
      frames: [{ time: 2.4, boxes: [{ x: .46, y: .86, width: .07, height: .08 }] }],
    }],
  })
  const result = reviewFaceObstructions(project, data)
  assert.equal(result.issues[0]?.time, 2.4)
  assert.match(result.issues[0]?.text, /字幕/)
  assert.equal(reviewFaceObstructions({ ...project, captions: false }, data).issues.length, 0)
})

test('FFmpeg 参考音频可检查剪口、对齐包装音效，忽略无节拍的参考音频', { timeout: 30_000 }, async () => {
  const work = await mkdtemp(join(tmpdir(), 'framecut-beat-'))
  try {
    const path = join(work, '拍点.wav')
    const quiet = join(work, '安静.wav')
    await mediaTool('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i',
      "aevalsrc='if(lt(mod(t,0.5),0.025),0.8*sin(2*PI*200*t),0)':s=48000:d=2.5", path])
    await mediaTool('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'anullsrc=r=48000:d=2.5', quiet])
    let project = createProject()
    project = applyCommand(project, 'split_clip', { id: project.clips[0].id, time: 1.2 })
    project = addBadge(project, .67, .5)
    project = applyCommand(project, 'add_sound', { start: 1.34, volume: .5, preset: 'ding' })
    project = addBadge(project, 3, .5, '超出参考音频')
    const signal = new AbortController().signal
    const result = await analyzeBeatReference(project, path, signal)
    assert.match(result.message, /3\/4 个时间点/)
    assert.equal(result.issues.length, 3)
    const [effect, cut, sound] = result.issues
    assert.match(effect.text, /晚/)
    assert.equal(cut.clipId, project.clips[1].id)
    assert(!cut.action)
    assert.match(sound.text, /早/)
    assert.equal(applySuggestion(project, effect).effects[0].start, .5)
    assert.equal(applySuggestion(project, sound).sounds[0].start, 1.5)
    assert.match((await analyzeBeatReference(project, quiet, signal)).message, /强起音不足/)
  } finally {
    await rm(work, { recursive: true, force: true })
  }
})

test('本地字幕校对按参考词编辑一条素材台词，保留时间并遵守锁定', () => {
  let project = createProject()
  project = applyCommand(project, 'split_clip', { id: project.clips[0].id, time: 2.4 })
  project = readProject({ ...project, proofreadingReference: '青阳街到 → 青阳街道\n青阳 → 青阳区\nA+B => A 和 B\n参考节目' })
  const result = reviewApprovedNames(project)
  assert.equal(result.issues.length, 1)
  assert.match(result.message, /2 条素材字幕/)
  assert.equal(result.issues[0].time, 2)
  const corrected = applySuggestion(project, result.issues[0])
  assert.deepEqual(corrected.assets[0].transcript[0], { start: 2, end: 2.75, text: '青阳街道的 A 和 B' })
  assert.equal(timelineTranscript(corrected).filter((cue) => cue.text === '青阳街道的 A 和 B').length, 2)
  assert.equal(project.assets[0].transcript[0].text, '青阳街到的 A+B')
  assert.throws(() => applySuggestion(corrected, result.issues[0]), /字幕已变化/)
  assert.throws(() => applySuggestion({ ...project, locked: ['captions'] }, result.issues[0]), /锁定/)
  assert.throws(() => reviewApprovedNames({ ...project, proofreadingReference: '青阳 →' }), /第 1 行/)
})

test('配置的主模型校对只接收字幕与参考，并验证返回的原文编号', async (t) => {
  const payloads: unknown[] = []
  const server = createServer(async (request, reply) => {
    const body = []
    for await (const chunk of request) body.push(chunk)
    payloads.push(JSON.parse(Buffer.concat(body).toString()))
    reply.end(JSON.stringify({ choices: [{ message: { tool_calls: [{
      id: 'proofreading', type: 'function', function: { name: 'report_subtitle_proofreading', arguments: JSON.stringify({ findings: [
        { number: 1, original: '青阳街到的 A+B', replacement: '青阳街道的 A+B', reason: '核对地名' },
        { number: 2, original: '不存在的原文', replacement: '错误结果', reason: '无效原文' },
        { number: 3, original: '欢迎大家。', replacement: '错误结果', reason: '越界编号' },
      ] }) },
    }] } }] }))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.closeAllConnections(); server.close() })
  const address = server.address()
  assert(address && typeof address !== 'string')
  const model = createModel({ ...defaultSettings, apiBase: `http://127.0.0.1:${address.port}/v1`, model: 'test' }, '')
  const project = { ...createProject(), proofreadingReference: '青阳街道' }
  const result = await reviewSubtitlesWithModel(project, model, new AbortController().signal)
  assert.equal(result.issues.length, 1)
  assert.equal(applySuggestion(project, result.issues[0]).assets[0].transcript[0].text, '青阳街道的 A+B')
  const sent = JSON.stringify(payloads)
  assert.match(sent, /青阳街道/)
  assert.doesNotMatch(sent, /private|source\.mp4|2f58038a/)
})
