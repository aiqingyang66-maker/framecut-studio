import { createReadStream } from 'node:fs'
import type { Transcript } from '../shared/project'

const sampleRate = 16_000
const windowSize = 512

type Stream = { acceptWaveform(input: { sampleRate: number; samples: Float32Array }): void }
const { OfflineRecognizer, Vad } = require('sherpa-onnx-node') as {
  OfflineRecognizer: new (config: object) => {
    createStream(): Stream
    decode(stream: Stream): void
    getResult(stream: Stream): { text: string }
  }
  Vad: new (config: object, seconds: number) => {
    acceptWaveform(samples: Float32Array): void
    isEmpty(): boolean
    front(enableExternalBuffer: boolean): { start: number; samples: Float32Array }
    pop(): void
    flush(): void
  }
}

async function recognizeSpeech(audio: string): Promise<Transcript[]> {
  const recognizer = new OfflineRecognizer({
    featConfig: { sampleRate, featureDim: 80 },
    modelConfig: {
      tokens: 'tokens.txt',
      senseVoice: { model: 'model.int8.onnx', language: 'auto', useInverseTextNormalization: 1 },
      numThreads: 2,
      provider: 'cpu',
    },
  })
  const vad = new Vad({
    sampleRate,
    numThreads: 1,
    sileroVad: {
      model: 'silero_vad.onnx',
      threshold: 0.5, minSpeechDuration: 0.25, minSilenceDuration: 0.35, maxSpeechDuration: 16, windowSize,
    },
  }, 60)
  const lines: Transcript[] = []
  let sampleCount = 0
  const drain = () => {
    while (!vad.isEmpty()) {
      const { start, samples } = vad.front(false)
      vad.pop()
      const stream = recognizer.createStream()
      stream.acceptWaveform({ sampleRate, samples })
      recognizer.decode(stream)
      const text = recognizer.getResult(stream).text.replace(/<\|[^|]*\|>/g, '').trim()
      const end = Math.min(start + samples.length, sampleCount)
      if (text && end > start) lines.push({ start: start / sampleRate, end: end / sampleRate, text })
    }
  }

  const waveform = new Float32Array(windowSize)
  let buffered = Buffer.alloc(0)
  for await (const chunk of createReadStream(audio)) {
    const bytes = Buffer.concat([buffered, chunk as Buffer])
    let offset = 0
    for (; offset + windowSize * 2 <= bytes.length; offset += windowSize * 2) {
      for (let index = 0; index < windowSize; index++) {
        waveform[index] = bytes.readInt16LE(offset + index * 2) / 32768
      }
      sampleCount += windowSize
      vad.acceptWaveform(waveform)
      drain()
    }
    buffered = Buffer.from(bytes.subarray(offset))
  }
  if (buffered.length) {
    waveform.fill(0)
    const remaining = Math.floor(buffered.length / 2)
    for (let index = 0; index < remaining; index++) waveform[index] = buffered.readInt16LE(index * 2) / 32768
    sampleCount += remaining
    vad.acceptWaveform(waveform)
  }
  vad.flush()
  drain()
  return lines
}

if (process.parentPort) {
  const port = process.parentPort
  const audio = process.argv[2]
  void recognizeSpeech(audio).then(
    (lines) => port.postMessage(lines),
    (error: unknown) => {
      console.error(error)
      port.postMessage(null)
    },
  )
}
