import { createWriteStream } from 'node:fs'
import { open, rm } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { Readable, Transform } from 'node:stream'
import type { ReadableStream as NodeReadableStream } from 'node:stream/web'
import { pipeline } from 'node:stream/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { z } from 'zod'
import {
  generationExtension, generationOperations, generationOperationSchema, referenceTypes,
  type GenerationRequest, type GenerationProgress, type GenerationMime, type ReferenceKind,
} from '../shared/generation'

const manifestSchema = z.object({ version: z.literal(1), operations: z.array(generationOperationSchema).max(10) })
const stateSchema = z.object({
  status: z.enum(['queued', 'running', 'succeeded', 'failed', 'cancelled']),
  progress: z.number().min(0).max(1).optional(),
})
const maxResultBytes = 250 * 1024 * 1024
export const maxGenerationInputBytes = 12 * 1024 * 1024

export function generationEndpoint(base: string) {
  const url = URL.parse(base)
  const loopback = url && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if (!url || (url.protocol !== 'https:' && !(loopback && url.protocol === 'http:')) ||
      url.username || url.password || url.search || url.hash) {
    throw new Error('生成服务需要 HTTPS 地址，或本机的 HTTP 地址')
  }
  url.pathname = url.pathname.replace(/\/+$/, '') + '/'
  return url
}

export function referenceMime(kind: ReferenceKind, path: string) {
  const formats: Readonly<Record<string, GenerationMime>> = referenceTypes[kind].formats
  const extension = extname(path).slice(1).toLowerCase()
  if (!Object.hasOwn(formats, extension)) throw new Error('不支持此参考文件格式')
  return formats[extension]
}

async function checkMediaHeader(path: string, mime: GenerationMime) {
  const file = await open(path, 'r')
  try {
    const header = Buffer.alloc(20)
    const { bytesRead } = await file.read(header)
    const is = (text: string, start = 0) => header.toString('ascii', start, start + text.length) === text
    let matches = false
    switch (mime) {
      case 'video/mp4': matches = is('ftyp', 4); break
      case 'image/png': matches = header.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])); break
      case 'image/jpeg': matches = header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff; break
      case 'audio/wav': matches = is('RIFF') && is('WAVE', 8); break
      case 'audio/mpeg': matches = is('ID3') || (header[0] === 0xff && (header[1] & 0xe0) === 0xe0); break
      case 'model/gltf-binary':
        matches = is('glTF') && header.readUInt32LE(4) === 2 && is('JSON', 16) &&
          header.readUInt32LE(8) === (await file.stat()).size && header.readUInt32LE(12) <= header.readUInt32LE(8) - 20
        break
    }
    if (!matches || bytesRead < 12) throw new Error('媒体格式与声明的类型不一致')
  } finally {
    await file.close()
  }
}

export async function readGenerationReferences(
  references: readonly { kind: ReferenceKind; path: string }[], signal: AbortSignal,
) {
  let remaining = maxGenerationInputBytes
  const inputs = []
  for (const { kind, path } of references) {
    signal.throwIfAborted()
    const mimeType = referenceMime(kind, path)
    await checkMediaHeader(path, mimeType)
    const file = await open(path, 'r')
    try {
      const info = await file.stat()
      if (!info.isFile() || !info.size || info.size > remaining) throw new Error('参考文件合计不能超过 12 MiB')
      const data = Buffer.alloc(info.size + 1)
      let bytes = 0
      while (bytes < data.length) {
        signal.throwIfAborted()
        const { bytesRead } = await file.read(data, bytes, data.length - bytes)
        if (bytesRead === 0) break
        bytes += bytesRead
      }
      if (bytes !== info.size) throw new Error('参考文件已变化，请重新选择')
      remaining -= bytes
      inputs.push({ kind, mimeType, data: data.subarray(0, bytes).toString('base64') })
    } finally {
      await file.close()
    }
  }
  return inputs
}

async function readJson(response: Response): Promise<unknown> {
  if (!response.body) throw new Error('生成服务未返回 JSON')
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let length = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      length += value.byteLength
      if (length > 64 * 1024) throw new Error('生成服务状态响应过大')
      chunks.push(value)
    }
    try {
      return JSON.parse(Buffer.concat(chunks).toString('utf8'))
    } catch {
      throw new Error('生成服务未返回有效 JSON')
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
}

export function createGenerationClient(base: string, key: string, pollMs = 1200) {
  const endpoint = generationEndpoint(base)
  async function request(route: string, signal: AbortSignal, init: RequestInit = {}, timeout = 20_000) {
    const response = await fetch(new URL(route, endpoint), {
      ...init, redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(timeout)]),
      headers: { ...init.headers, ...(key ? { Authorization: `Bearer ${key}` } : {}) },
    })
    if (!response.ok) {
      await response.body?.cancel().catch(() => {})
      throw new Error(`生成服务返回 HTTP ${response.status}，请检查服务配置和权限`)
    }
    return response
  }
  async function capabilities(signal: AbortSignal) {
    const result = manifestSchema.safeParse(await readJson(await request('capabilities', signal)))
    if (!result.success) throw new Error('生成服务未提供 FrameCut Generation API v1 能力清单')
    return [...new Set(result.data.operations)]
  }
  async function readState(route: string, signal: AbortSignal, init?: RequestInit) {
    const result = stateSchema.safeParse(await readJson(await request(route, signal, init)))
    if (!result.success) throw new Error('生成服务返回了无效的任务状态')
    return result.data
  }
  async function download(route: string, operation: GenerationRequest['operation'], directory: string, signal: AbortSignal) {
    const response = await request(`${route}/result`, signal, {}, 5 * 60_000)
    const outputs: readonly GenerationMime[] = generationOperations[operation].outputs
    const mime = outputs.find((type) => response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() === type)
    if (!mime || !response.body || Number(response.headers.get('content-length')) > maxResultBytes) {
      await response.body?.cancel().catch(() => {})
      throw new Error('生成结果的格式不受支持或大小超过 250 MiB')
    }
    const path = join(directory, `original.${generationExtension(mime)}`)
    let received = 0
    const limit = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        received += chunk.length
        if (received > maxResultBytes) callback(new Error('生成结果超过 250 MiB'))
        else callback(null, chunk)
      },
    })
    try {
      await pipeline(Readable.fromWeb(response.body as NodeReadableStream<Uint8Array>), limit, createWriteStream(path, { flags: 'wx' }), { signal })
      await checkMediaHeader(path, mime)
      return { path, mime }
    } catch (error) {
      await rm(path, { force: true })
      throw error
    }
  }
  return {
    capabilities,
    async generate(
      { operation, prompt }: GenerationRequest, references: Parameters<typeof readGenerationReferences>[0],
      directory: string, signal: AbortSignal, onStatus: (progress: GenerationProgress) => void,
    ) {
      const deadline = AbortSignal.timeout(30 * 60_000)
      const active = AbortSignal.any([signal, deadline])
      const supported = await capabilities(active)
      if (!supported.includes(operation)) throw new Error('当前生成服务未提供所选能力')
      const inputs = await readGenerationReferences(references, active)
      const route = `jobs/${crypto.randomUUID()}`
      active.throwIfAborted()
      let terminal = false
      try {
        let state = await readState(route, active, {
          method: 'PUT', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ operation, prompt, inputs }),
        })
        while (state.status === 'queued' || state.status === 'running') {
          onStatus({ status: state.status, progress: state.progress })
          await delay(pollMs, undefined, { signal: active })
          state = await readState(route, active)
        }
        terminal = true
        if (state.status === 'failed') throw new Error('生成服务报告任务失败，请查看服务日志')
        if (state.status === 'cancelled') throw new Error('生成服务已取消任务')
        onStatus({ status: 'downloading' })
        return await download(route, operation, directory, active)
      } catch (error) {
        if (terminal) {
          if (signal.aborted) throw new Error('已停止下载，服务端任务已经完成')
          throw error
        }
        if (signal.aborted) onStatus({ status: 'cancelling' })
        const remote = await readState(route, AbortSignal.timeout(5000), { method: 'DELETE' }).catch(() => null)
        if (signal.aborted || deadline.aborted) {
          if (remote?.status === 'cancelled') throw new Error('生成服务已确认取消任务')
          if (remote?.status === 'succeeded') throw new Error('生成服务已完成任务，编辑器已停止下载')
          if (remote?.status === 'failed') throw new Error('生成服务报告任务失败')
          throw new Error('已停止等待，无法确认生成服务已取消任务')
        }
        throw error
      }
    },
  }
}
