import { utilityProcess } from 'electron'
import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { transcriptSchema, type Transcript } from '../shared/project'

export async function hasSenseVoice(directory: string) {
  const files = await Promise.all(['model.int8.onnx', 'tokens.txt', 'silero_vad.onnx'].map(
    (file) => stat(join(directory, file)).then((info) => info.isFile(), () => false),
  ))
  return files.every(Boolean)
}

export function transcribeSenseVoice(audio: string, models: string, signal: AbortSignal) {
  signal.throwIfAborted()
  return new Promise<Transcript[]>((resolve, reject) => {
    // Relative model names let the native add-on load resources from Unicode Windows paths.
    const child = utilityProcess.fork(join(__dirname, 'sensevoice-worker.cjs'), [audio], {
      cwd: models, serviceName: 'FrameCut SenseVoiceSmall', stdio: 'ignore',
    })
    const stop = () => { child.kill() }
    let result: unknown
    signal.addEventListener('abort', stop, { once: true })
    child.on('error', stop)
    child.once('message', (message: unknown) => {
      result = message
      stop()
    })
    child.once('exit', () => {
      signal.removeEventListener('abort', stop)
      if (signal.aborted) return reject(signal.reason)
      const lines = z.array(transcriptSchema).safeParse(result)
      if (!lines.success) return reject(new Error('SenseVoiceSmall 本地转录失败。请检查模型文件和运行环境'))
      if (!lines.data.length) return reject(new Error('未检测到可转录的人声'))
      resolve(lines.data)
    })
  })
}
