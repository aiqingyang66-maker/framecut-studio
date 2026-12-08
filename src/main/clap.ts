import { execFile } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { clapMatchesSchema, type ClapQuery, type ClapStatus } from '../shared/clap'
import type { Asset } from '../shared/project'
import { mediaTool } from './media'

const run = promisify(execFile)
const runtimeFile = 'node_modules/@huggingface/transformers/dist/transformers.web.js'
const modelDirectory = 'models/clap-htsat-unfused'

async function available(path: string) {
  return (await stat(path).catch(() => null))?.isFile() ?? false
}
export async function clapStatus(directory: string): Promise<ClapStatus> {
  const runtime = await available(join(directory, runtimeFile))
  const model = join(directory, modelDirectory)
  const ready = runtime && (await Promise.all([
    'ready.txt', 'LICENSE.txt', 'SOURCE.txt', 'config.json', 'preprocessor_config.json', 'tokenizer.json',
    'tokenizer_config.json', 'onnx/audio_model_quantized.onnx', 'onnx/text_model_quantized.onnx',
  ].map((file) => available(join(model, file))))).every(Boolean)
  return { directory, runtime, ready }
}
async function launch(directory: string, action: 'setup' | 'rank', signal: AbortSignal, input?: string) {
  if (!(await available(join(directory, runtimeFile)))) throw new Error('请先安装 CLAP 所需的 ONNX 运行库')
  const worker = join(directory, 'framecut-clap.mjs')
  await copyFile(join(__dirname, 'clap-worker.mjs'), worker)
  try {
    const { stdout } = await run('node', [worker, action, ...(input ? [input] : [])], {
      windowsHide: true, encoding: 'utf8', timeout: action === 'setup' ? 20 * 60_000 : 5 * 60_000,
      maxBuffer: 2 * 1024 * 1024, signal,
    })
    return JSON.parse(stdout.trim().split(/\r?\n/).at(-1)!) as unknown
  } catch (error) {
    const problem = error as { code?: string; stderr?: string }
    if (problem.code === 'ENOENT') throw new Error('找不到 Node.js。请安装 Node.js 22.12+ 并重启应用。')
    const message = problem.stderr?.trim().split('\n').at(-1)
    throw new Error(message || 'CLAP 进程未完成')
  }
}

export async function setupClap(directory: string, signal: AbortSignal) {
  await launch(directory, 'setup', signal)
  return clapStatus(directory)
}

async function samples(asset: Asset, path: string, signal: AbortSignal) {
  const { stdout } = await mediaTool('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-nostdin', '-protocol_whitelist', 'file', '-i', asset.path,
    '-map', '0:a:0', '-t', '10', '-ac', '1', '-ar', '48000', '-c:a', 'pcm_f32le', '-f', 'f32le', 'pipe:1',
  ], 30_000, signal)
  if (!stdout.length) throw new Error('没有可读取的音频采样')
  await writeFile(path, stdout)
  return path
}

export async function rankMusic(directory: string, input: ClapQuery, assets: Asset[], signal: AbortSignal) {
  if (!(await clapStatus(directory)).ready) throw new Error('请先下载并测试 CLAP 模型')
  await mkdir(directory, { recursive: true })
  const workspace = await mkdtemp(join(directory, '.rank-'))
  try {
    const reference = input.referenceId && assets.find((asset) => asset.id === input.referenceId)
    if (input.referenceId && !reference) throw new Error('参考音频不可用，请重新导入')
    const referenceFile = reference ? await samples(reference, join(workspace, 'reference.f32'), signal) : undefined
    const candidates = []
    const skipped: string[] = []
    for (const id of input.candidateIds) {
      const asset = assets.find((item) => item.id === id)
      if (id === input.referenceId) continue
      if (!asset) { skipped.push(id); continue }
      try {
        candidates.push({ id, pcm: await samples(asset, join(workspace, id + '.f32'), signal) })
      } catch {
        signal.throwIfAborted()
        skipped.push(id)
      }
    }
    if (!candidates.length) throw new Error('找不到可读取的候选音频')
    const request = join(workspace, 'rank.json')
    await writeFile(request, JSON.stringify({ text: input.text, reference: referenceFile, candidates }))
    const matches = clapMatchesSchema.parse(await launch(directory, 'rank', signal, request))
    return { matches, skipped }
  } finally {
    await rm(workspace, { recursive: true, force: true })
  }
}
