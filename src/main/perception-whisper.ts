import { readFile } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { z } from 'zod'
import { type Settings } from '../shared/bridge'
import { transcriptSchema } from '../shared/project'
import { isFile, perceptionWorkspace, runPython } from './perception'

export async function checkWhisperModel(directory: string) {
  if (!isAbsolute(directory)) throw new Error('请先选择 CTranslate2 格式的本地 faster-whisper 模型文件夹')
  for (const file of ['config.json', 'model.bin', 'tokenizer.json']) {
    if (!await isFile(join(directory, file))) throw new Error(`本地 faster-whisper 模型缺少 ${file}`)
  }
}

export function testFasterWhisper(settings: Settings, signal: AbortSignal) {
  return perceptionWorkspace(async (cwd) => {
    await checkWhisperModel(settings.fasterWhisperModel)
    await runPython(settings.localPython, 'whisper.py', cwd, ['probe', settings.fasterWhisperModel], signal, 120_000)
  })
}

export function transcribeFasterWhisper(audio: string, settings: Settings, signal: AbortSignal) {
  return perceptionWorkspace(async (cwd) => {
    await checkWhisperModel(settings.fasterWhisperModel)
    await runPython(settings.localPython, 'whisper.py', cwd, ['transcribe', settings.fasterWhisperModel, audio], signal, 90 * 60_000)
    const lines = z.array(transcriptSchema).parse(JSON.parse(await readFile(join(cwd, 'result.json'), 'utf8')))
    if (!lines.length) throw new Error('未检测到可转录的人声')
    return lines
  })
}
