import { utilityProcess } from 'electron'
import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { transcriptSchema, type Transcript } from '../shared/project'
import { speakerSegmentSchema } from '../shared/perception'

export async function hasSenseVoice(directory: string) {
  const files = await Promise.all(['model.int8.onnx', 'tokens.txt', 'silero_vad.onnx'].map(
    (file) => stat(join(directory, file)).then((info) => info.isFile(), () => false),
  ))
  return files.every(Boolean)
}

function runSpeechWorker<T>(mode: 'transcribe' | 'speakers' | 'probe', audio: string, models: string, signal: AbortSignal, schema: z.ZodType<T>) {
  signal.throwIfAborted()
  return new Promise<T>((resolve, reject) => {
    // Relative model names let the native add-on load resources from Unicode Windows paths.
    const child = utilityProcess.fork(join(__dirname, 'sensevoice-worker.cjs'), [audio || '.', mode], {
      cwd: models, serviceName: mode === 'transcribe' ? 'FrameCut SenseVoiceSmall' : 'FrameCut CAMPPlus', stdio: 'ignore',
    })
    const stop = () => { child.kill() }
    let result: unknown
    signal.addEventListener('abort', stop, { once: true })
    child.on('error', stop)
    let diagnostic: string | undefined
    child.once('message', (message: { result?: unknown; error?: string }) => {
      result = message.result
      diagnostic = message.error
      stop()
    })
    child.once('exit', () => {
      signal.removeEventListener('abort', stop)
      if (signal.aborted) return reject(signal.reason)
      const parsed = schema.safeParse(result)
      if (!parsed.success) return reject(new Error(diagnostic || '本地语音推理失败。请检查模型文件和运行环境'))
      resolve(parsed.data)
    })
  })
}

export function transcribeSenseVoice(audio: string, models: string, signal: AbortSignal): Promise<Transcript[]> {
  return runSpeechWorker('transcribe', audio, models, signal, z.array(transcriptSchema)).then((lines) => {
    if (!lines.length) throw new Error('未检测到可转录的人声')
    return lines
  })
}

export const speakerSegments = (audio: string, workspace: string, signal: AbortSignal) =>
  runSpeechWorker('speakers', audio, workspace, signal, z.array(speakerSegmentSchema))

export const probeSpeakerModel = (workspace: string, signal: AbortSignal) =>
  runSpeechWorker('probe', '', workspace, signal, z.literal(true))
