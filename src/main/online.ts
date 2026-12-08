import { createWriteStream } from 'node:fs'
import { mkdir, mkdtemp, rename, rm } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { ReadableStream as NodeReadableStream } from 'node:stream/web'
import { onlineSearchSchema, provenanceSchema, type OnlineKind, type OnlineResult } from '../shared/online'
import type { Asset } from '../shared/project'
import { inspectAudio, inspectMedia, mediaTool } from './media'

const userAgent = 'FrameCutStudio/0.3 (https://github.com/aiqingyang66-maker/framecut-studio)'
const imageDecoders = { '.jpg': 'mjpeg', '.jpeg': 'mjpeg', '.png': 'png', '.webp': 'webp' }
const videoDemuxers = { '.webm': 'matroska', '.ogv': 'ogg', '.mp4': 'mov', '.mov': 'mov' }
const audioDemuxers = { '.mp3': 'mp3', '.wav': 'wav', '.flac': 'flac', '.m4a': 'mov', '.ogg': 'ogg', '.oga': 'ogg', '.opus': 'ogg', '.webm': 'matroska' }
type MediaFile = { url: string; kind: 'image' | 'video' | 'audio'; demuxer: string }
type Entry = { result: OnlineResult; media?: MediaFile }

function urlOn(value: unknown, hosts: readonly string[]) {
  if (typeof value !== 'string') return
  try {
    const url = new URL(value)
    if (url.protocol === 'https:' && !url.port && !url.username && !url.password && hosts.includes(url.hostname)) return url
  } catch {}
}
function text(value?: string, limit = 500) {
  return (typeof value === 'string' ? value : '').slice(0, 60_000).replace(/<[^>]*>/g, ' ')
    .replace(/&(?:amp|quot|lt|gt|apos|nbsp|#39);/g, (entity) => ({
      '&amp;': '&', '&quot;': '"', '&lt;': '<', '&gt;': '>', '&apos;': "'", '&#39;': "'", '&nbsp;': ' ',
    })[entity]!).replace(/\s+/g, ' ').trim().slice(0, limit)
}
const sourceHosts = ['commons.wikimedia.org', 'freesound.org', 'www.freesound.org', 'zh.wikipedia.org', 'en.wikipedia.org']
const mediaHosts = ['upload.wikimedia.org', 'cdn.freesound.org', 'freesound.org', 'www.freesound.org']
function licenseLink(value?: string) {
  return urlOn(value?.replace(/^http:/, 'https:'), ['creativecommons.org'])?.href
}
function mediaFile(value: unknown, kind: OnlineKind): MediaFile | undefined {
  const url = urlOn(value, mediaHosts)
  if (!url) return
  const mediaKind = kind === 'sound' || kind === 'music' ? 'audio' : kind
  if (mediaKind === 'reference') return
  const formats: Record<string, string> = mediaKind === 'image' ? imageDecoders : mediaKind === 'video' ? videoDemuxers : audioDemuxers
  const demuxer = formats[extname(url.pathname).toLowerCase()]
  if (demuxer) return { url: url.href, kind: mediaKind, demuxer }
}
function makeEntry(data: Omit<OnlineResult, 'id' | 'downloadable'>, media?: MediaFile): Entry | undefined {
  const proof = provenanceSchema.safeParse(data)
  if (!proof.success || !urlOn(data.sourceUrl, sourceHosts)) return
  return {
    result: { ...proof.data, description: data.description, id: crypto.randomUUID(), downloadable: Boolean(media) },
    media,
  }
}

async function json(fetcher: typeof fetch, base: string, params: Record<string, string>, signal: AbortSignal, token?: string) {
  const url = new URL(base)
  url.search = new URLSearchParams(params).toString()
  let response: Response
  try {
    response = await fetcher(url, { signal, redirect: 'error', headers: {
      'User-Agent': userAgent, Accept: 'application/json', ...(token ? { Authorization: `Token ${token}` } : {}),
    } })
  } catch {
    throw new Error('无法连接检索服务，请检查网络后重试')
  }
  if (!response.ok) throw new Error(`检索服务返回 ${response.status}${token && [401, 403].includes(response.status) ? '，请检查 Freesound API Token 和 API 使用权限' : ''}`)
  return response.json() as Promise<unknown>
}

type CommonsPage = {
  title: string; index: number; imageinfo?: {
    url?: string; descriptionurl?: string; extmetadata?: Record<string, { value: string }>
  }[]
}
async function commons(query: string, kind: OnlineKind, signal: AbortSignal, fetcher: typeof fetch) {
  const type = kind === 'image' ? 'bitmap' : kind === 'video' ? 'video' : 'audio'
  const data = await json(fetcher, 'https://commons.wikimedia.org/w/api.php', {
    action: 'query', generator: 'search', gsrsearch: `${query}${kind === 'music' ? ' music' : ''} filetype:${type}`,
    gsrnamespace: '6', gsrlimit: '12', prop: 'imageinfo', iiprop: 'url|extmetadata',
    iiextmetadatafilter: 'Artist|LicenseShortName|LicenseUrl|ImageDescription', format: 'json', formatversion: '2',
  }, signal) as { query?: { pages?: CommonsPage[] }; error?: unknown }
  if (data.error) throw new Error('Wikimedia Commons 无法执行此检索')
  return (data.query?.pages ?? []).sort((a, b) => a.index - b.index).map((page) => {
    const info = page.imageinfo?.[0]
    if (!info?.descriptionurl) return
    const metadata = info.extmetadata
    const label = text(metadata?.LicenseShortName?.value, 200)
    const licenseUrl = licenseLink(metadata?.LicenseUrl?.value)
    const validLicense = licenseUrl || /^(?:public domain|cc0)$/i.test(label)
    return makeEntry({
      provider: 'Wikimedia Commons', title: text(page.title.replace(/^File:/i, '')), sourceUrl: info.descriptionurl,
      creator: text(metadata?.Artist?.value), description: text(metadata?.ImageDescription?.value, 700),
      license: label, licenseUrl,
    }, validLicense ? mediaFile(info.url, kind) : undefined)
  })
}

type FreesoundResult = {
  name: string; username?: string; url: string; license?: string; description?: string; previews?: Record<string, string>
}
async function freesound(query: string, kind: OnlineKind, token: string, signal: AbortSignal, fetcher: typeof fetch) {
  if (!token) throw new Error('请输入 Freesound API Token，或使用 Wikimedia Commons')
  const data = await json(fetcher, 'https://freesound.org/apiv2/search/', {
    query, ...(kind === 'music' ? { filter: 'category:Music' } : {}),
    page_size: '12', fields: 'id,name,username,url,license,description,previews',
  }, signal, token) as { results?: FreesoundResult[] }
  return (data.results ?? []).map((hit) => {
    const licenseUrl = licenseLink(hit.license)
    const path = licenseUrl ? new URL(licenseUrl).pathname : ''
    const license = path.startsWith('/publicdomain/zero/') ? 'CC0' : /^\/licenses\/by\//.test(path) ? 'CC BY'
      : /^\/licenses\/by-nc\//.test(path) ? 'CC BY-NC' : text(hit.license, 200)
    return makeEntry({
      provider: 'Freesound', title: text(hit.name), sourceUrl: hit.url, creator: text(hit.username),
      description: text(hit.description, 700), license, licenseUrl, preview: true,
    }, ['CC0', 'CC BY', 'CC BY-NC'].includes(license) ? mediaFile(hit.previews?.['preview-hq-mp3'], kind) : undefined)
  })
}

type Article = { title: string; pageid: number; snippet: string }
async function wikipedia(query: string, signal: AbortSignal, fetcher: typeof fetch) {
  const host = /\p{Script=Han}/u.test(query) ? 'zh.wikipedia.org' : 'en.wikipedia.org'
  const data = await json(fetcher, `https://${host}/w/api.php`, {
    action: 'query', list: 'search', srsearch: query, srlimit: '12', format: 'json', formatversion: '2',
  }, signal) as { query?: { search?: Article[] }; error?: unknown }
  if (data.error) throw new Error('Wikipedia 无法执行此检索')
  return (data.query?.search ?? []).map((article) => makeEntry({
    provider: 'Wikipedia', title: text(article.title), sourceUrl: `https://${host}/?curid=${article.pageid}`,
    description: text(article.snippet, 700), creator: 'Wikipedia contributors',
    license: 'CC BY-SA 4.0', licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/',
  }))
}

export async function lookupOnline(input: unknown, fetcher = fetch): Promise<Entry[]> {
  const { query, kind, source, token } = onlineSearchSchema.parse(input)
  const signal = AbortSignal.timeout(18_000)
  const entries = kind === 'reference' ? await wikipedia(query, signal, fetcher)
    : (kind === 'sound' || kind === 'music') && source === 'freesound' ? await freesound(query, kind, token, signal, fetcher)
    : await commons(query, kind, signal, fetcher)
  return entries.filter((entry): entry is Entry => entry !== undefined).slice(0, 12)
}

const maxDownload = 128 * 1024 * 1024
async function getMedia(media: MediaFile, path: string, fetcher: typeof fetch) {
  const signal = AbortSignal.timeout(120_000)
  let url = new URL(media.url)
  for (let redirects = 0; redirects <= 3; redirects++) {
    const response = await fetcher(url, { signal, redirect: 'manual', headers: { 'User-Agent': userAgent } })
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel()
      const location = response.headers.get('location')
      const target = location && urlOn(new URL(location, url).href, mediaHosts)
      if (!target) throw new Error('素材服务返回了不支持的下载地址')
      url = target
      continue
    }
    if (!response.ok || !response.body) throw new Error(`下载失败（HTTP ${response.status}）`)
    if (Number(response.headers.get('content-length')) > maxDownload) {
      await response.body.cancel()
      throw new Error('在线素材大小超出 128 MB')
    }
    let bytes = 0
    const limit = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        bytes += chunk.length
        if (bytes > maxDownload) callback(new Error('在线素材大小超出 128 MB'))
        else callback(null, chunk)
      },
    })
    await pipeline(Readable.fromWeb(response.body as NodeReadableStream<Uint8Array>), limit, createWriteStream(path, { flags: 'wx' }), { signal })
    return
  }
  throw new Error('下载地址重定向次数过多')
}

export async function storeOnlineAsset(entry: Entry, library: string, fetcher = fetch): Promise<Asset> {
  const media = entry.media
  if (!media) throw new Error('此结果只能打开来源页面')
  await mkdir(library, { recursive: true })
  const workspace = await mkdtemp(join(library, '.import-'))
  try {
    const input = join(workspace, 'download')
    const suffix = media.kind === 'audio' ? '.mp3' : '.mp4'
    const mediaId = crypto.randomUUID() + suffix
    const output = join(workspace, mediaId)
    await getMedia(media, input, fetcher)
    await mediaTool('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-nostdin',
      '-protocol_whitelist', 'file',
      ...(media.kind === 'image'
        ? ['-loop', '1', '-framerate', '30', '-pattern_type', 'none', '-f', 'image2', '-c:v', media.demuxer]
        : ['-f', media.demuxer]),
      '-i', input, '-map_metadata', '-1', '-map_chapters', '-1',
      ...(media.kind === 'audio'
        ? ['-map', '0:a:0', '-vn', '-c:a', 'libmp3lame', '-q:a', '2']
        : ['-map', '0:v:0', '-map', '0:a:0?', '-vf',
          'scale=1920:1080:force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1',
          ...(media.kind === 'image' ? ['-t', '5'] : []),
          '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-movflags', '+faststart']),
      output,
    ], 180_000)
    const asset = media.kind === 'audio' ? await inspectAudio(output) : await inspectMedia(output)
    const path = join(library, mediaId)
    await rename(output, path)
    return { ...asset, path, name: entry.result.title, kind: media.kind, provenance: provenanceSchema.parse(entry.result) }
  } finally {
    await rm(workspace, { recursive: true, force: true })
  }
}

export function onlineLibrary() {
  const results = new Map<string, Entry>()
  return {
    async search(input: unknown) {
      const entries = await lookupOnline(input)
      results.clear()
      for (const entry of entries) results.set(entry.result.id, entry)
      return entries.map((entry) => entry.result)
    },
    get(id: string) {
      const entry = results.get(id)
      if (!entry) throw new Error('请重新检索，在线结果已失效')
      return entry
    },
  }
}
