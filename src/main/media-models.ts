import { copyFile, link, mkdtemp, rename, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, extname, isAbsolute, join } from 'node:path'
import type { Settings } from '../shared/bridge'
import type { clipLayout } from '../shared/project'
import { checkVideoPath, mediaTool } from './media'
import { writeDerivative } from './media-derivatives'
import { maskImageWorker } from './u2net-python'

const sherpaExe = 'sherpa-onnx-offline-source-separation.exe'
const spleeterFiles = ['vocals.fp16.onnx', 'accompaniment.fp16.onnx'] as const
const fileExists = async (path: string) => isAbsolute(path) && await stat(path).then((info) => info.isFile(), () => false)

export async function configuredMediaModels(settings: Settings) {
  const { u2netPython = '', u2netModel = '', spleeterExe = '', spleeterModelDir = '' } = settings
  const superres = await fileExists(settings.superresPython ?? '') && await fileExists(settings.superresModel ?? '') &&
    extname(settings.superresModel ?? '').toLowerCase() === '.pb'
  const [python, net, exe, ...stems] = await Promise.all([
    /^python(?:3(?:\.\d+)?)?\.exe$/i.test(basename(u2netPython)) && fileExists(u2netPython),
    extname(u2netModel).toLowerCase() === '.onnx' && fileExists(u2netModel),
    basename(spleeterExe).toLowerCase() === sherpaExe && fileExists(spleeterExe),
    ...spleeterFiles.map((file) => fileExists(join(spleeterModelDir, file))),
  ])
  return { masking: Boolean(python && net), stems: Boolean(exe && stems.every(Boolean)), superres }
}

export async function maskStillImage(path: string, output: string, settings: Settings, signal: AbortSignal) {
  if (!(await configuredMediaModels(settings)).masking) throw new Error('请先在设置 → 本地素材模型中配置 Python 和 U²-Net ONNX 模型')
  await writeDerivative(output, signal, async (partial) => {
    await mediaTool(settings.u2netPython!, ['-I', '-c', maskImageWorker, path, settings.u2netModel!, partial], 180_000, signal)
  })
}

export async function separateClipStems(path: string, clip: ReturnType<typeof clipLayout>[number],
  targetDirectory: string, settings: Settings, signal: AbortSignal) {
  if (!(await configuredMediaModels(settings)).stems) throw new Error('请先在设置 → 本地素材模型中配置 sherpa-onnx 程序和 Spleeter 模型目录')
  await checkVideoPath(path)
  const seconds = clip.to - clip.from
  if (seconds > 600) throw new Error('请先把人声分离范围缩短至 10 分钟以内')
  const workspace = await mkdtemp(join(tmpdir(), 'framecut-stems-'))
  try {
    await mediaTool('ffmpeg', ['-v', 'error', '-nostdin', '-y',
      '-ss', clip.from.toFixed(6), '-t', seconds.toFixed(6), '-protocol_whitelist', 'file', '-i', path,
      '-map', '0:a:0', '-af', 'aresample=async=1:first_pts=0', '-ac', '2', '-ar', '44100', '-c:a', 'pcm_s16le',
      join(workspace, 'mix.wav')], 180_000, signal)
    // The native Windows CLI accepts relative ASCII filenames even if the chosen model or temp path contains Unicode.
    await Promise.all(spleeterFiles.map(async (file) => {
      const from = join(settings.spleeterModelDir!, file)
      const to = join(workspace, file)
      await link(from, to).catch(() => copyFile(from, to))
    }))
    signal.throwIfAborted()
    await mediaTool(settings.spleeterExe!, [
      '--provider=cpu', '--num-threads=2', `--spleeter-vocals=${spleeterFiles[0]}`,
      `--spleeter-accompaniment=${spleeterFiles[1]}`, '--input-wav=mix.wav',
      '--output-vocals-wav=vocals.wav', '--output-accompaniment-wav=accompaniment.wav',
    ], 45 * 60_000, signal, workspace)
    const staging = await mkdtemp(join(targetDirectory, '.framecut-stems-'))
    const output = join(targetDirectory, `${basename(path, extname(path)).slice(0, 60)}-分轨-${crypto.randomUUID().slice(0, 8)}`)
    try {
      for (const file of ['vocals.wav', 'accompaniment.wav']) {
        const source = join(workspace, file)
        if ((await stat(source)).size <= 44) throw new Error('分轨程序生成了空音频')
        await copyFile(source, join(staging, file))
      }
      signal.throwIfAborted()
      await rename(staging, output)
      return output
    } finally {
      await rm(staging, { force: true, recursive: true })
    }
  } finally {
    await rm(workspace, { force: true, recursive: true })
  }
}
