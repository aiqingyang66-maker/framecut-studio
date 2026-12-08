import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'

const directory = join(import.meta.dirname, '..', '.models', 'SenseVoiceSmall')
const senseVoice = 'https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/resolve/2365baeacb507f821a0c8120fcee3d484dba7a07'
const files = [
  ['model.int8.onnx', `${senseVoice}/model.int8.onnx?download=true`, 'c71f0ce00bec95b07744e116345e33d8cbbe08cef896382cf907bf4b51a2cd51'],
  ['tokens.txt', `${senseVoice}/tokens.txt`, 'f449eb28dc567533d7fa59be34e2abca8784f771850c78a47fb731a31429a1dc'],
  ['silero_vad.onnx', 'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/silero_vad.onnx', '9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6'],
  ['LICENSE-SenseVoiceSmall.txt', 'https://raw.githubusercontent.com/modelscope/FunASR/58830eca4012644aac0c3218c3ccc7d98f003fda/MODEL_LICENSE', '7dba975a2069691db4992b0592d70828b330d2f8a30a71450f4e152a554e84f8'],
  ['LICENSE-Silero-VAD.txt', 'https://raw.githubusercontent.com/snakers4/silero-vad/master/LICENSE', '2e63e9a38b6e8fc0c7bc37ce174caca1862870856c6daf5697cfb785e925520b'],
]

async function sha256(path) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('hex')
}

await mkdir(directory, { recursive: true })
await Promise.all(files.map(async ([name, url, expected]) => {
  const path = join(directory, name)
  if (await sha256(path).catch(() => '') === expected) return
  console.log(`Downloading ${name} for offline transcription`)
  const partial = `${path}.${randomUUID()}.partial`
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(600_000) })
    if (!response.ok || !response.body) throw new Error(`Download failed for ${name} (HTTP ${response.status})`)
    await pipeline(Readable.fromWeb(response.body), createWriteStream(partial))
    if (await sha256(partial) !== expected) throw new Error(`SHA-256 mismatch for ${name}`)
    await rename(partial, path)
  } finally {
    await rm(partial, { force: true })
  }
}))
await writeFile(join(directory, 'NOTICE.txt'), `SenseVoiceSmall by FunAudioLLM and Alibaba Group
Original model: https://huggingface.co/FunAudioLLM/SenseVoiceSmall
ONNX conversion by the sherpa-onnx project: ${senseVoice}
See LICENSE-SenseVoiceSmall.txt.

Silero VAD by Silero Team
Upstream: https://github.com/snakers4/silero-vad
ONNX distribution: https://github.com/k2-fsa/sherpa-onnx/releases/tag/asr-models
See LICENSE-Silero-VAD.txt.
`)
