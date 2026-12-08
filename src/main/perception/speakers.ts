import type { SpeakerSegment } from '../../shared/perception'
import { readSpeechRegions, speechRate } from '../speech-regions'

type Stream = {
  acceptWaveform(input: { samples: Float32Array; sampleRate: number }): void
  inputFinished(): void
}

const { SpeakerEmbeddingExtractor } = require('sherpa-onnx-node') as {
  SpeakerEmbeddingExtractor: new (config: object) => {
    createStream(): Stream
    isReady(stream: Stream): boolean
    compute(stream: Stream, enableExternalBuffer: boolean): Float32Array
  }
}
const makeExtractor = () => new SpeakerEmbeddingExtractor({ model: 'campplus.onnx', provider: 'cpu', numThreads: 2 })

function normalize(vector: Float32Array) {
  const norm = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0))
  if (!Number.isFinite(norm) || !norm) throw new Error('CAMPPlus 未返回有效的说话人特征')
  return vector.map((value) => value / norm)
}

function embedding(extractor: ReturnType<typeof makeExtractor>, samples: Float32Array) {
  const stream = extractor.createStream()
  stream.acceptWaveform({ samples, sampleRate: speechRate })
  stream.inputFinished()
  if (!extractor.isReady(stream)) return null
  return normalize(extractor.compute(stream, false))
}

export function testSpeakerModel() {
  const signal = Float32Array.from({ length: speechRate }, (_, i) => Math.sin(i * 0.1) * 0.1)
  if (!embedding(makeExtractor(), signal)) throw new Error('CAMPPlus 无法提取测试特征')
  return true
}

export async function groupSpeakers(audio: string) {
  const extractor = makeExtractor()
  const prototypes: Float32Array[] = []
  const groups: SpeakerSegment[] = []
  await readSpeechRegions(audio, (start, samples) => {
    if (samples.length < speechRate * 0.65) return
    // Balanced windows avoid a weak, very short final window.
    const windows = Math.ceil(samples.length / (3 * speechRate))
    for (let index = 0; index < windows; index++) {
      const from = Math.round(index * samples.length / windows)
      const to = Math.round((index + 1) * samples.length / windows)
      const vector = embedding(extractor, samples.subarray(from, to))
      if (!vector) continue
      let best = -1
      let highest = 0.55
      for (const [id, candidate] of prototypes.entries()) {
        const similarity = vector.reduce((sum, value, i) => sum + value * candidate[i], 0)
        if (similarity > highest) {
          best = id
          highest = similarity
        }
      }
      if (best === -1) {
        best = prototypes.length
        prototypes.push(vector)
      } else {
        prototypes[best] = normalize(prototypes[best].map((value, i) => value * 0.85 + vector[i] * 0.15))
      }
      const segment = { start: (start + from) / speechRate, end: (start + to) / speechRate, speaker: best + 1 }
      const previous = groups.at(-1)
      if (previous && previous.speaker === segment.speaker && segment.start - previous.end <= 0.25) previous.end = segment.end
      else groups.push(segment)
    }
  })
  return groups
}
