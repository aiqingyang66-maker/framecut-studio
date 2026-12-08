import { app, dialog, safeStorage, type BrowserWindow } from 'electron'
import { constants } from 'node:fs'
import { copyFile, mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, extname, join, resolve } from 'node:path'
import { z } from 'zod'
import {
  generationExtension, generationOperations, generationRequestSchema, referenceKindSchema, referenceTypes,
  type GeneratedFile, type GenerationReference, type ReferenceKind,
} from '../shared/generation'
import type { Asset } from '../shared/project'
import { createGenerationClient, generationEndpoint, maxGenerationInputBytes } from './generation'
import { importGeneratedMedia } from './generation-media'

const connectionSchema = z.object({ enabled: z.boolean(), base: z.string().trim().max(2048) })
const configSchema = connectionSchema.extend({ key: z.string().default('') })
const secretSchema = z.string().trim().max(4096)
const fileID = z.string().uuid()
const settingsPath = () => join(app.getPath('userData'), 'generation.json')

async function loadConnection() {
  try {
    return configSchema.parse(JSON.parse(await readFile(settingsPath(), 'utf8')))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { enabled: false, base: '', key: '' }
    throw new Error('无法读取生成服务设置')
  }
}

async function configuredClient() {
  const config = await loadConnection()
  if (!config.enabled || !config.base) throw new Error('请先启用并配置生成服务')
  const key = config.key ? safeStorage.decryptString(Buffer.from(config.key, 'base64')) : ''
  return createGenerationClient(config.base, key)
}

type Handle = (name: string, listener: (...args: unknown[]) => unknown) => void

export function registerGenerationHandlers(handle: Handle, getWindow: () => BrowserWindow, remember: (asset: Asset) => void) {
  const references = new Map<ReferenceKind, GenerationReference & { path: string }>()
  let job: AbortController | undefined
  let latest: (GeneratedFile & { path: string }) | undefined
  let lastAsset: Asset | undefined
  let lastDirectory: string | undefined
  let saving = false
  let savingResult = false
  app.on('before-quit', () => job?.abort())

  handle('generation-settings', async () => {
    const { enabled, base, key } = await loadConnection()
    return { enabled, base, hasKey: Boolean(key) }
  })
  handle('generation-save-settings', async (value, enteredKey, clear) => {
    if (saving || job) throw new Error('生成服务设置暂时不可修改')
    const next = connectionSchema.parse(value)
    const key = secretSchema.parse(enteredKey)
    if (next.base) next.base = generationEndpoint(next.base).href
    if (next.enabled && !next.base) throw new Error('启用生成服务前请填写地址')
    if (key && !next.base) throw new Error('保存密钥前请填写服务地址')
    saving = true
    const partial = `${settingsPath()}.${crypto.randomUUID()}.tmp`
    try {
      const old = await loadConnection()
      if (key && !safeStorage.isEncryptionAvailable()) throw new Error('Windows 密钥存储当前不可用')
      const encrypted = key ? safeStorage.encryptString(key).toString('base64')
        : clear === true || next.base !== old.base ? '' : old.key
      await writeFile(partial, JSON.stringify({ ...next, key: encrypted }), { encoding: 'utf8', flag: 'wx' })
      await rename(partial, settingsPath())
    } finally {
      saving = false
      await rm(partial, { force: true })
    }
  })
  handle('generation-capabilities', async () => {
    return (await configuredClient()).capabilities(AbortSignal.timeout(20_000))
  })
  handle('generation-pick', async (value) => {
    if (job) throw new Error('生成任务正在运行')
    const kind = referenceKindSchema.parse(value)
    const { label, formats } = referenceTypes[kind]
    const result = await dialog.showOpenDialog(getWindow(), {
      properties: ['openFile'], filters: [{ name: label, extensions: Object.keys(formats) }],
    })
    if (result.canceled || !result.filePaths[0]) return null
    const path = result.filePaths[0]
    const info = await stat(path)
    if (!info.isFile() || !info.size || info.size > maxGenerationInputBytes) throw new Error('请选择不超过 12 MiB 的参考文件')
    const selection = { id: crypto.randomUUID(), name: basename(path) }
    references.set(kind, { ...selection, path })
    return selection
  })
  handle('generation-start', async (value) => {
    if (job || saving || savingResult) throw new Error('生成服务正忙')
    const request = generationRequestSchema.parse(value)
    const inputs = (Object.entries(request.references) as [ReferenceKind, string][]).map(([kind, id]) => {
      const selected = references.get(kind)
      if (!selected || selected.id !== id) throw new Error('请重新选择参考文件')
      return { kind, path: selected.path }
    })
    const controller = new AbortController()
    job = controller
    const { signal } = controller
    let directory: string | undefined
    const notify = (value: unknown) => {
      const window = getWindow()
      if (!window.isDestroyed()) window.webContents.send('editor:generation-progress', value)
    }
    try {
      const client = await configuredClient()
      const root = join(app.getPath('userData'), 'generated')
      await mkdir(root, { recursive: true })
      directory = await mkdtemp(join(root, 'job-'))
      const { path, mime } = await client.generate(request, inputs, directory, signal, notify)
      notify({ status: 'importing' })
      const name = `${generationOperations[request.operation].label}-${basename(directory).slice(4)}.${generationExtension(mime)}`
      let asset: Asset | undefined
      let importError: string | undefined
      try {
        asset = await importGeneratedMedia(path, mime, name, directory, signal)
      } catch (error) {
        if (signal.aborted) throw new Error('已停止导入，服务端任务已经完成')
        importError = error instanceof Error ? error.message : '无法准备可导入素材'
      }
      signal.throwIfAborted()
      if (asset) remember(asset)
      if (lastDirectory && !lastAsset) void rm(lastDirectory, { recursive: true, force: true }).catch(() => {})
      const file = { id: crypto.randomUUID(), name }
      latest = { ...file, path }
      lastDirectory = directory
      lastAsset = asset
      directory = undefined
      return { file, asset, importError }
    } finally {
      try {
        if (directory) await rm(directory, { force: true, recursive: true })
      } finally {
        job = undefined
      }
    }
  })
  handle('generation-cancel', () => job?.abort(new Error('已停止生成')))
  handle('generation-save-result', async (id) => {
    if (job || savingResult) throw new Error('生成服务正忙')
    if (!latest || latest.id !== fileID.parse(id)) throw new Error('生成结果已失效')
    const source = latest
    savingResult = true
    try {
      const extension = extname(source.name)
      const result = await dialog.showSaveDialog(getWindow(), {
        defaultPath: source.name, filters: [{ name: extension.slice(1).toUpperCase(), extensions: [extension.slice(1)] }],
      })
      if (result.canceled || !result.filePath) return null
      const target = result.filePath
      if (extname(target).toLowerCase() !== extension) throw new Error(`请将文件保存为 ${extension} 格式`)
      if (resolve(target).toLowerCase() === resolve(source.path).toLowerCase()) return target
      // Stage in the destination directory, then replace the file selected in the native dialog.
      const partial = `${target}.${crypto.randomUUID()}.tmp`
      try {
        await copyFile(source.path, partial, constants.COPYFILE_EXCL)
        await rename(partial, target)
      } finally {
        await rm(partial, { force: true })
      }
      return target
    } finally {
      savingResult = false
    }
  })
}
