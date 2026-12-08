import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { defaultSettings, settingsSchema, transcriptionProvider } from '../src/shared/bridge'
import { applyCommand, freshProject, type Asset } from '../src/shared/project'
import { runAgent } from '../src/main/agent'
import { createModel, modelEndpoint, testModelConnection } from '../src/main/model'

test('模型读取台词，再将花字和音效提交为同帧且独立的图层', async (t) => {
  let turns = 0
  const requests: { messages: { role: string; content: string }[] }[] = []
  const call = (name: string, args: Record<string, unknown>) => ({
    id: name, type: 'function', function: { name, arguments: JSON.stringify(args) },
  })
  const server = createServer(async (request, response) => {
    const data = []
    for await (const chunk of request) data.push(chunk)
    requests.push(JSON.parse(Buffer.concat(data).toString()))
    const sequence = [
      { content: null, tool_calls: [call('read_transcript', { from: 0, to: 4, contains: '太贵了' })] },
      { content: null, tool_calls: [
        call('add_effect', { start: 1.2, duration: 1, text: '钱包告急', x: .5, y: .4, size: 60, color: '#ffdc58', shape: 'text', style: 'pop' }),
        call('add_sound', { start: 1.2, preset: 'ding', volume: .4 }),
      ] },
      { content: '已添加花字和音效。' },
    ]
    response.setHeader('Content-Type', 'application/json')
    response.end(JSON.stringify({ choices: [{ message: sequence[turns++] }] }))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.closeAllConnections(); server.close() })
  const address = server.address()
  assert(address && typeof address !== 'string')
  const asset: Asset = {
    id: crypto.randomUUID(), path: 'C:/private/media.mp4', name: 'media.mp4', duration: 4,
    hasAudio: true, transcript: [{ start: 1.2, end: 1.8, text: '太贵了' }],
  }
  const project = applyCommand({ ...freshProject(), assets: [asset] }, 'insert_clip', { assetId: asset.id })
  const result = await runAgent({
    project, context: { prompt: '他说太贵了时加入钱包告急和音效', time: 0, selection: null, history: [] },
    settings: { ...defaultSettings, apiBase: `http://127.0.0.1:${address.port}/v1`, model: 'mock' },
    key: '', signal: new AbortController().signal, frame: async () => assert.fail('unexpected frame'),
    progress: () => {},
  })
  assert.match(JSON.stringify(requests[1]), /太贵了/)
  assert.doesNotMatch(JSON.stringify(requests), /C:\/private/)
  assert.equal(result.edits, 2)
  assert.equal(result.project.effects[0].text, '钱包告急')
  assert.equal(result.project.effects[0].start, result.project.sounds[0].start)
  assert.notEqual(result.project.effects[0].id, result.project.sounds[0].id)
  assert.equal(project.effects.length, 0)
})

test('主模型读取已保存的人脸和说话人分析，旧素材返回可用状态，音频可落轨', async (t) => {
  const asset: Asset = {
    id: crypto.randomUUID(), path: 'C:/private/face.mp4', name: 'face.mp4', duration: 4, hasAudio: true,
    transcript: [], faces: { interval: .5, width: 160, height: 90, boxes: [
      { time: 1, person: 1, score: .9, x: .4, y: .2, width: .2, height: .3 },
    ] }, speakers: [{ start: 0, end: 2, speaker: 1 }],
  }
  const audio: Asset = {
    id: crypto.randomUUID(), path: 'C:/private/music.wav', name: 'music.wav', duration: 2,
    hasAudio: true, kind: 'audio', transcript: [],
  }
  const project = applyCommand({ ...freshProject(), assets: [asset, audio] }, 'insert_clip', { assetId: asset.id })
  const replies: Record<string, unknown> = {}
  let turns = 0
  const call = (name: string, args: Record<string, unknown>, id = name) => ({
    id, type: 'function', function: { name, arguments: JSON.stringify(args) },
  })
  const server = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const data = JSON.parse(Buffer.concat(chunks).toString())
    assert.doesNotMatch(JSON.stringify(data), /C:\/private/)
    for (const message of data.messages.filter((item: { role: string }) => item.role === 'tool')) {
      replies[message.tool_call_id] = JSON.parse(message.content)
    }
    response.end(JSON.stringify({ choices: [{ message: turns++ === 0 ? { content: null, tool_calls: [
      call('read_asset_analysis', { assetId: asset.id, from: .5, to: 1.5 }),
      call('read_asset_analysis', { assetId: audio.id, from: 0, to: 2 }, 'legacy'),
      call('review_faces', { from: 0, to: 4 }),
      call('add_asset_sound', { assetId: audio.id, start: 1, volume: .4 }),
    ] } : { content: '分析已读取，音乐已加入。' } }] }))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.closeAllConnections(); server.close() })
  const address = server.address()
  assert(address && typeof address !== 'string')
  const result = await runAgent({
    project, context: { prompt: '读已分析的人物并加入音乐', time: 0, selection: null, history: [] },
    settings: { ...defaultSettings, apiBase: `http://127.0.0.1:${address.port}/v1`, model: 'mock' },
    key: '', signal: new AbortController().signal,
    frame: async () => assert.fail('unexpected frame'), progress: () => {},
  })
  assert.deepEqual(replies.read_asset_analysis, {
    assetId: asset.id, interval: .5, faces: asset.faces!.boxes, speakers: asset.speakers,
    truncated: false, available: { faces: true, speakers: true },
  })
  assert.deepEqual(replies.legacy, { assetId: audio.id, truncated: false, available: { faces: false, speakers: false } })
  assert.equal(result.edits, 1)
  assert.equal(result.project.sounds[0].assetId, audio.id)
  assert.equal(result.project.sounds[0].start, 1)
  assert.equal(project.sounds.length, 0)
})

test('主模型可读取未加入时间线的参考素材画面和台词', async (t) => {
  const asset: Asset = {
    id: crypto.randomUUID(), path: 'C:/private/reference.mp4', name: '参考.mp4',
    duration: 10, hasAudio: true, transcript: [{ start: 2, end: 3, text: '看这里' }],
  }
  const requests: { messages: { role: string; content: unknown }[]; tools: { function: { name: string } }[] }[] = []
  const server = createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const turn = JSON.parse(Buffer.concat(chunks).toString())
    requests.push(turn)
    const tool = turn.tools.find((item: { function: { name: string } }) => item.function.name === 'inspect_sequence')
    const message = requests.length === 1 && tool ? { content: null, tool_calls: [{
      id: 'sample', type: 'function', function: {
        name: 'inspect_sequence', arguments: JSON.stringify({ assetId: asset.id, from: 0, to: 12, samples: 2 }),
      },
    }] } : { content: '参考片段风格已分析。' }
    res.end(JSON.stringify({ choices: [{ message }] }))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.closeAllConnections(); server.close() })
  const address = server.address()
  assert(address && typeof address !== 'string')
  const sampled: number[] = []
  const options = {
    project: { ...freshProject(), assets: [asset] },
    context: { prompt: '分析参考.mp4的构图', time: 0, selection: null, history: [] },
    settings: { ...defaultSettings, allowFrames: true, apiBase: `http://127.0.0.1:${address.port}/v1`, model: 'mock' },
    key: '', signal: new AbortController().signal,
    frame: async (path: string, time: number) => {
      assert.equal(path, asset.path)
      sampled.push(time)
      return 'data:image/jpeg;base64,AA=='
    },
    progress: () => {},
  }
  const result = await runAgent(options)
  assert.equal(result.edits, 0)
  assert.deepEqual(sampled, [2.5, 7.5])
  const payload = JSON.stringify(requests[1].messages)
  assert.match(payload, /看这里/)
  assert.match(payload, /参考素材「参考.mp4」时间 2.5/)
  assert.equal(payload.match(/data:image\/jpeg/g)?.length, 2)
  assert.doesNotMatch(payload, /C:\/private/)
  requests.length = 0
  await runAgent({ ...options, settings: { ...options.settings, allowFrames: false } })
  assert(requests[0].tools.every(({ function: { name } }) => !name.startsWith('inspect_')))
  assert.deepEqual(sampled, [2.5, 7.5])
})

test('模型地址只允许 HTTPS 或本机 HTTP', () => {
  assert.equal(modelEndpoint('https://api.example.com/v1/').href, 'https://api.example.com/v1/chat/completions')
  assert.throws(() => modelEndpoint('http://api.example.com/v1'))
  assert.throws(() => modelEndpoint('https://user:secret@api.example.com/v1'))
})

test('0.2 版设置仍可加载，同时沿用原有转录配置', () => {
  const { modelProvider: _provider, claudeModel: _claude, transcriptionProvider: _transcription, ...previousSettings } = defaultSettings
  assert.deepEqual(settingsSchema.parse(previousSettings), defaultSettings)
  assert.equal(transcriptionProvider(settingsSchema.parse(previousSettings)), 'sensevoice')
  const whisper = settingsSchema.parse({ ...previousSettings, whisperExe: 'C:/whisper.exe', whisperModel: 'C:/weights.bin' })
  assert.equal(transcriptionProvider(whisper), 'whisper-cpp')
  assert.equal(transcriptionProvider({ ...whisper, transcriptionProvider: 'sensevoice' }), 'sensevoice')
})

test('连接测试验证工具参数，连通但只回复文本时给出错误', async (t) => {
  let valid = false
  const server = createServer(async (req, res) => {
    assert.equal(req.url, '/v1/chat/completions')
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const { messages, tools } = JSON.parse(Buffer.concat(chunks).toString())
    assert.equal(messages.length, 2)
    const name = tools[0].function.name
    const nonce = messages[1].content.match(/[0-9a-f-]{36}/)?.[0]
    const message = valid ? { content: null, tool_calls: [
      { id: 'check', type: 'function', function: { name, arguments: JSON.stringify({ nonce }) } },
    ] } : { content: '连接正常' }
    res.end(JSON.stringify({ choices: [{ message }] }))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.closeAllConnections(); server.close() })
  const address = server.address()
  assert(address && typeof address !== 'string')
  const model = createModel({ ...defaultSettings, apiBase: `http://127.0.0.1:${address.port}/v1`, model: 'mock' }, '')
  await assert.rejects(() => testModelConnection(model, new AbortController().signal), /未返回正确的工具调用/)
  valid = true
  await testModelConnection(model, new AbortController().signal)
})

test('Claude Code 适配器只使用结构化剪辑指令，并传递选定模型名', async () => {
  const model = createModel({ ...defaultSettings, modelProvider: 'claude-code', claudeModel: 'sonnet' }, '', async (args, input) => {
    assert.equal(args[args.indexOf('--tools') + 1], '')
    assert.equal(args[args.indexOf('--model') + 1], 'sonnet')
    assert(args.includes('--safe-mode') && args.includes('--no-session-persistence'))
    const { messages, tools } = JSON.parse(input)
    const nonce = messages[1].content.match(/[0-9a-f-]{36}/)?.[0]
    return JSON.stringify({ is_error: false, structured_output: { reply: '', calls: [
      { name: tools[0].function.name, arguments: JSON.stringify({ nonce }) },
    ] } })
  })
  assert.equal(model.supportsFrames, false)
  await testModelConnection(model, new AbortController().signal)
})
