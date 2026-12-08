import { createReadStream } from 'node:fs'

export const speechRate = 16_000
const windowSize = 512

const { Vad } = require('sherpa-onnx-node') as {
  Vad: new (config: object, seconds: number) => {
    acceptWaveform(samples: Float32Array): void
    isEmpty(): boolean
    front(enableExternalBuffer: boolean): { start: number; samples: Float32Array }
    pop(): void
    flush(): void
  }
}

export async function readSpeechRegions(audio: string, onSpeech: (start: number, samples: Float32Array) => void) {
  const vad = new Vad({
    sampleRate: speechRate,
    numThreads: 1,
    sileroVad: {
      model: 'silero_vad.onnx',
      threshold: 0.5, minSpeechDuration: 0.25, minSilenceDuration: 0.35, maxSpeechDuration: 16, windowSize,
    },
  }, 60)
  let sampleCount = 0
  const drain = () => {
    while (!vad.isEmpty()) {
      const { start, samples } = vad.front(false)
      vad.pop()
      const length = Math.min(samples.length, sampleCount - start)
      if (length > 0) onSpeech(start, samples.subarray(0, length))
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
}
