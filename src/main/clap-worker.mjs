import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'

const root = dirname(fileURLToPath(import.meta.url))
const model = 'clap-htsat-unfused'
const revision = 'c28f2883575e590e04d3146ff0713c2448d691ba'
const repository = 'https://huggingface.co/Xenova/' + model
const modelPath = join(root, 'models', model)
const graphs = {
  'onnx/audio_model_quantized.onnx': [34301667, '3fcff2c8824e7bcb83a983f2a49edab3b60cbcf4872ac70efee517355173bd1f'],
  'onnx/text_model_quantized.onnx': [126603263, '1a3df8b197e249816e08415fd040434c44762b2eea7eb7bf8a48a0f0bf3c14e5'],
}
const configuration = ['config.json', 'preprocessor_config.json', 'tokenizer.json', 'tokenizer_config.json']

async function loadRuntime() {
  // Use the CPU WebAssembly backend so Windows Server can run without DirectML.
  const ort = await import('onnxruntime-web')
  ort.env.wasm.numThreads = 1
  ort.env.wasm.wasmPaths = new URL('./node_modules/onnxruntime-web/dist/', import.meta.url).href
  const nodeProcess = globalThis.process
  let runtime
  try {
    globalThis.process = undefined
    runtime = await import('./node_modules/@huggingface/transformers/dist/transformers.web.js')
  } finally {
    globalThis.process = nodeProcess
  }
  const { env } = runtime
  const prefix = 'framecut-clap-models/'
  const files = new Set([...configuration, ...Object.keys(graphs)])
  const networkFetch = globalThis.fetch
  globalThis.fetch = async (resource, options) => {
    const request = String(resource)
    if (!request.startsWith(prefix)) return networkFetch(resource, options)
    const file = request.slice((prefix + model + '/').length)
    if (!request.startsWith(prefix + model + '/') || !files.has(file)) return new Response(null, { status: 404 })
    const data = await readFile(join(modelPath, file))
    return new Response(data, { headers: { 'Content-Length': String(data.length) } })
  }
  env.allowRemoteModels = false
  env.allowLocalModels = true
  env.useFSCache = false
  env.localModelPath = prefix
  return runtime
}

async function matches(path, [size, expected]) {
  if ((await stat(path).catch(() => null))?.size !== size) return false
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('hex') === expected
}

async function download(url, target, check) {
  const partial = target + '.partial'
  await mkdir(dirname(target), { recursive: true })
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(8 * 60_000) })
    if (!response.ok || !response.body) throw new Error(`模型下载失败（HTTP ${response.status}）`)
    await pipeline(Readable.fromWeb(response.body), createWriteStream(partial))
    if (check && !(await matches(partial, check))) throw new Error('ONNX 模型文件校验失败')
    await rename(partial, target)
  } finally {
    await rm(partial, { force: true })
  }
}

async function setup() {
  for (const file of [...configuration, ...Object.keys(graphs)]) {
    const path = join(modelPath, file)
    if (graphs[file] ? await matches(path, graphs[file]) : (await stat(path).catch(() => null))?.size) continue
    await download(`${repository}/resolve/${revision}/${file}`, path, graphs[file])
  }
  await download('https://www.apache.org/licenses/LICENSE-2.0.txt', join(modelPath, 'LICENSE.txt'))
  await writeFile(join(modelPath, 'SOURCE.txt'),
    `LAION CLAP HTSAT Unfused · Apache License 2.0 (upstream model)\nhttps://huggingface.co/laion/${model}\nONNX conversion by Xenova, quantized weights\n${repository}/tree/${revision}\n`)
}

const opts = { dtype: 'q8', device: 'wasm', local_files_only: true }
const feature = (tensor) => {
  const values = tensor?.data
  if (!values || values.length !== 512 || values.some((value) => !Number.isFinite(value))) {
    throw new Error('模型未返回有效的 512 维 CLAP 向量')
  }
  const norm = Math.sqrt(values.reduce((sum, value) => sum + value * value, 0))
  if (!norm) throw new Error('模型返回了零向量')
  return values.map((value) => value / norm)
}

async function clap() {
  const { AutoProcessor, AutoTokenizer, ClapAudioModelWithProjection, ClapTextModelWithProjection } = await loadRuntime()
  const processor = await AutoProcessor.from_pretrained(model, opts)
  const audioModel = await ClapAudioModelWithProjection.from_pretrained(model, opts)
  let textModel
  let tokenizer
  return {
    async audio(samples) {
      const { audio_embeds } = await audioModel(await processor(samples))
      return feature(audio_embeds)
    },
    async text(query) {
      tokenizer ??= await AutoTokenizer.from_pretrained(model, opts)
      textModel ??= await ClapTextModelWithProjection.from_pretrained(model, opts)
      const { text_embeds } = await textModel(tokenizer([query], { padding: true, truncation: true }))
      return feature(text_embeds)
    },
  }
}
async function pcm(path) {
  const bytes = await readFile(path)
  if (!bytes.length || bytes.length % 4 || bytes.length > 48_000 * 10 * 4) throw new Error('无法读取音频采样')
  return new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4)
}

try {
  const action = process.argv[2]
  if (action === 'setup') {
    await setup()
    const model = await clap()
    const test = Float32Array.from({ length: 48_000 }, (_, index) => .1 * Math.sin(2 * Math.PI * 440 * index / 48_000))
    await model.audio(test)
    await model.text('a piano melody')
    await writeFile(join(modelPath, 'ready.txt'), revision)
    console.log(JSON.stringify({ ready: true }))
  } else if (action === 'rank') {
    const { text, reference, candidates } = JSON.parse(await readFile(process.argv[3], 'utf8'))
    const model = await clap()
    const target = text ? await model.text(text) : await model.audio(await pcm(reference))
    const matches = []
    for (const candidate of candidates) {
      const current = await model.audio(await pcm(candidate.pcm))
      const score = current.reduce((sum, value, index) => sum + value * target[index], 0)
      matches.push({ id: candidate.id, score: Math.max(-1, Math.min(1, score)) })
    }
    console.log(JSON.stringify(matches.sort((a, b) => b.score - a.score)))
  } else {
    throw new Error('未知的 CLAP 操作')
  }
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
