import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { defaultSettings } from '../src/shared/bridge'
import { applyCommand, freshProject, type Asset } from '../src/shared/project'
import { modelEndpoint, runAgent } from '../src/main/agent'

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

test('模型地址只允许 HTTPS 或本机 HTTP', () => {
  assert.equal(modelEndpoint('https://api.example.com/v1/').href, 'https://api.example.com/v1/chat/completions')
  assert.throws(() => modelEndpoint('http://api.example.com/v1'))
  assert.throws(() => modelEndpoint('https://user:secret@api.example.com/v1'))
})
