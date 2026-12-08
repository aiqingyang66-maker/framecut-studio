import assert from 'node:assert/strict'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { defaultSettings, settingsSchema, supportsGeminiVideo } from '../src/shared/bridge'
import { generationOperations, generationRequestSchema, type GenerationOperation, type GenerationMime } from '../src/shared/generation'
import { applyCommand, clipLayout, freshProject, readProject } from '../src/shared/project'
import { createGenerationClient, generationEndpoint } from '../src/main/generation'
import { importGeneratedMedia } from '../src/main/generation-media'
import { prepareGeminiVideo, understandGeminiVideo } from '../src/main/gemini-video'
import { inspectMedia, mediaTool } from '../src/main/media'

async function fixture(t: TestContext, respond: (req: IncomingMessage, res: ServerResponse) => void) {
  const server = createServer(respond)
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready))
  t.after(() => new Promise<void>((done) => server.close(() => done())))
  const address = server.address()
  assert(address && typeof address === 'object')
  return `http://127.0.0.1:${address.port}/framecut/v1`
}
async function workspace(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'framecut-generation-test-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  return root
}
function reply(res: ServerResponse, value: object) {
  res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(value))
}
async function makeVideo(path: string) {
  await mediaTool('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=160x90:r=30:d=1.5',
    '-f', 'lavfi', '-i', 'sine=f=440:d=1.5', '-c:v', 'libx264', '-c:a', 'aac', '-shortest', path])
}
function makeGlb() {
  const json = Buffer.from('{"asset":{"version":"2.0"}}  ')
  const header = Buffer.alloc(20)
  header.write('glTF')
  header.writeUInt32LE(2, 4)
  header.writeUInt32LE(header.length + json.length, 8)
  header.writeUInt32LE(json.length, 12)
  header.write('JSON', 16)
  return Buffer.concat([header, json])
}

test('生成协议：十种操作经本地服务提交、轮询、下载，各类媒体可导入或保存', { timeout: 45_000 }, async (t) => {
  const root = await workspace(t)
  const paths = { image: join(root, '画面.png'), audio: join(root, '音频.wav'), video: join(root, '场景.mp4') }
  await makeVideo(paths.video)
  await mediaTool('ffmpeg', ['-v', 'error', '-i', paths.video, '-frames:v', '1', '-threads', '1', paths.image])
  await mediaTool('ffmpeg', ['-v', 'error', '-i', paths.video, '-vn', '-c:a', 'pcm_s16le', paths.audio])
  const bodies = {
    'video/mp4': await readFile(paths.video), 'image/png': await readFile(paths.image),
    'audio/wav': await readFile(paths.audio), 'model/gltf-binary': makeGlb(),
  }
  const operations = Object.keys(generationOperations) as GenerationOperation[]
  type Submitted = {
    operation: GenerationOperation; prompt: string;
    inputs: { kind: keyof typeof paths; mimeType: GenerationMime; data: string }[];
  }
  const calls: Submitted[] = []
  const authorizations: (string | undefined)[] = []
  const jobs = new Map<string, { operation: GenerationOperation; checks: number }>()
  const base = await fixture(t, (req, res) => {
    authorizations.push(req.headers.authorization)
    if (req.url === '/framecut/v1/capabilities') return reply(res, { version: 1, operations })
    const route = req.url?.replace(/\/result$/, '')
    if (route && req.method === 'PUT') {
      let raw = ''
      req.setEncoding('utf8')
      req.on('data', (data) => { raw += data })
      req.on('end', () => {
        const submission = JSON.parse(raw) as Submitted
        calls.push(submission)
        jobs.set(route, { operation: submission.operation, checks: 0 })
        reply(res, { status: 'queued' })
      })
      return
    }
    const job = route && jobs.get(route)
    if (!job) return res.writeHead(404).end()
    if (req.url?.endsWith('/result')) {
      const mime = generationOperations[job.operation].outputs[0]
      return res.writeHead(200, { 'Content-Type': mime }).end(bodies[mime])
    }
    if (job.checks++ === 0) return reply(res, { status: 'running', progress: .5 })
    return reply(res, { status: 'succeeded' })
  })
  const client = createGenerationClient(base, 'fixture-key', 1)
  const signal = new AbortController().signal
  assert.deepEqual(await client.capabilities(signal), operations)
  for (const operation of operations) {
    const definition = generationOperations[operation]
    const request = generationRequestSchema.parse({
      operation, prompt: ' fixture text ',
      references: Object.fromEntries(definition.inputs.map((kind) => [kind, crypto.randomUUID()])),
    })
    const directory = await mkdir(join(root, operation)).then(() => join(root, operation))
    const statuses: string[] = []
    const output = await client.generate(request, definition.inputs.map((kind) => ({ kind, path: paths[kind] })),
      directory, signal, ({ status }) => statuses.push(status))
    assert.deepEqual(statuses, ['queued', 'running', 'downloading'])
    const mime = definition.outputs[0]
    assert.equal(output.mime, mime)
    assert.deepEqual(await readFile(output.path), bodies[mime])
    const submitted = calls.at(-1)!
    assert.equal(submitted.operation, operation)
    assert.equal(submitted.prompt, 'fixture text')
    assert.deepEqual(submitted.inputs.map((input) => input.kind), definition.inputs)
    for (const input of submitted.inputs) {
      const referenceFormat = { image: 'image/png', video: 'video/mp4', audio: 'audio/wav' } as const
      assert.equal(input.mimeType, referenceFormat[input.kind])
      assert.deepEqual(Buffer.from(input.data, 'base64'), bodies[referenceFormat[input.kind]])
    }
    if (!['video', 'image', 'tts', '3d'].includes(operation)) continue
    const asset = await importGeneratedMedia(output.path, output.mime, '测试生成', directory, signal)
    if (operation === '3d') {
      assert.equal(asset, undefined)
    } else {
      assert(asset)
      assert.equal(asset.hasAudio, operation !== 'image')
      assert(Math.abs(asset.duration - (operation === 'image' ? 4 : 1.5)) <= .07, `${operation}: ${asset.duration}s`)
      if (operation === 'tts') {
        assert.equal(asset.kind, 'audio')
        const videoAsset = await importGeneratedMedia(paths.video, 'video/mp4', '样片', directory, signal)
        assert(videoAsset)
        const timeline = applyCommand({ ...freshProject(), assets: [videoAsset, asset] }, 'insert_clip', { assetId: videoAsset.id })
        const project = applyCommand(timeline, 'add_asset_sound',
          { assetId: asset.id, start: 0, volume: 1 })
        assert.equal(readProject(JSON.parse(JSON.stringify(project))).sounds[0].assetId, asset.id)
        continue
      }
      const project = applyCommand({ ...freshProject(), assets: [asset] }, 'insert_clip', { assetId: asset.id })
      assert.equal(readProject(JSON.parse(JSON.stringify(project))).clips[0].assetId, asset.id)
    }
  }
  assert.equal(jobs.size, operations.length)
  assert(authorizations.every((header) => header === 'Bearer fixture-key'))
})

test('生成协议：拒绝不支持的能力、格式不符和转发地址，确认服务端取消', async (t) => {
  const root = await workspace(t)
  let submissions = 0
  let deletions = 0
  let deliver: 'hold' | 'malformed' | 'redirect' = 'hold'
  const base = await fixture(t, (req, res) => {
    if (req.url?.endsWith('/capabilities')) return reply(res, { version: 1, operations: ['image'] })
    if (req.method === 'DELETE') {
      deletions++
      return reply(res, { status: 'cancelled' })
    }
    if (req.method === 'PUT') {
      submissions++
      return reply(res, { status: deliver === 'hold' ? 'running' : 'succeeded' })
    }
    if (req.url?.endsWith('/result') && deliver === 'malformed') {
      return res.writeHead(200, { 'Content-Type': 'image/png' }).end('not-png')
    }
    return res.writeHead(302, { Location: 'http://127.0.0.1:1' }).end()
  })
  assert.throws(() => generationEndpoint('http://example.net/v1'), /HTTPS/)
  assert.throws(() => generationEndpoint('https://user:pass@example.net/v1'), /HTTPS/)
  assert(!generationRequestSchema.safeParse({ operation: 'avatar', prompt: '', references: {} }).success)
  const client = createGenerationClient(base, '', 1)
  const signal = new AbortController().signal
  await assert.rejects(client.generate({ operation: 'tts', prompt: 'text', references: {} }, [], root, signal, () => {}),
    /未提供/)
  assert.equal(submissions, 0)
  const controller = new AbortController()
  const request = { operation: 'image', prompt: 'fixture', references: {} } as const
  await assert.rejects(client.generate(request, [], root, controller.signal, ({ status }) => {
    if (status === 'running') controller.abort()
  }), /已确认取消/)
  assert.equal(deletions, 1)
  deliver = 'malformed'
  await assert.rejects(client.generate(request, [], root, signal, () => {}), /格式与声明/)
  assert.deepEqual(await readdir(root), [])
  deliver = 'redirect'
  await assert.rejects(client.generate(request, [], root, signal, () => {}))
  assert.deepEqual(await readdir(root), [])
})

test('Gemini 协议：按选中片段入点剪视频与音频，只有启用的官方 Gemini 配置可上传', async (t) => {
  const root = await workspace(t)
  const source = join(root, '待分析.mp4')
  await makeVideo(source)
  const asset = await inspectMedia(source)
  let project = applyCommand({ ...freshProject(), assets: [asset] }, 'insert_clip', { assetId: asset.id })
  project = applyCommand(project, 'edit_clip', { id: project.clips[0].id, from: .3, to: .9, speed: 1.5 })
  const signal = new AbortController().signal
  const { video, seconds } = await prepareGeminiVideo(source, clipLayout(project)[0], signal)
  assert(Math.abs(seconds - .6) < 1e-9)
  const prepared = join(root, 'prepared.mp4')
  await writeFile(prepared, video)
  const selected = await inspectMedia(prepared)
  assert(selected.hasAudio)
  assert(Math.abs(selected.duration - .6) <= 1 / 30)

  const settings = { ...defaultSettings, apiBase: 'https://generativelanguage.googleapis.com/v1beta/openai/',
    model: 'gemini-fixture', allowVideo: true }
  const { allowVideo: _video, ...legacySettings } = settings
  assert.equal(settingsSchema.parse(legacySettings).allowVideo, false)
  assert(!supportsGeminiVideo({ ...settings, apiBase: 'https://generativelanguage.googleapis.com.example/v1beta/openai/' }))
  const send: typeof fetch = async (url, init) => {
    assert.equal(url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-fixture:generateContent')
    assert.equal(init?.redirect, 'error')
    assert.equal(new Headers(init?.headers).get('x-goog-api-key'), 'local-test-key')
    const data = JSON.parse(String(init?.body))
    assert.deepEqual(Buffer.from(data.contents[0].parts[0].inlineData.data, 'base64'), video)
    assert.equal(data.contents[0].parts[0].inlineData.mimeType, 'video/mp4')
    assert.match(data.contents[0].parts[1].text, /描述这段视频/)
    return Response.json({ candidates: [{ content: { parts: [{ text: '分析过程', thought: true }, { text: '画面是蓝色的' }] } }] })
  }
  await assert.rejects(understandGeminiVideo({ ...settings, allowVideo: false }, 'local-test-key', video, '描述这段视频', signal, send), /权限/)
  assert.equal(await understandGeminiVideo(settings, 'local-test-key', video, '描述这段视频', signal, send), '画面是蓝色的')
})
