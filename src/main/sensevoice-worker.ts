import type { Transcript } from '../shared/project'
import { readSpeechRegions, speechRate as sampleRate } from './speech-regions'
import { groupSpeakers, testSpeakerModel } from './perception/speakers'

type Stream = { acceptWaveform(input: { sampleRate: number; samples: Float32Array }): void }
const { OfflineRecognizer } = require('sherpa-onnx-node') as {
  OfflineRecognizer: new (config: object) => {
    createStream(): Stream
    decode(stream: Stream): void
    getResult(stream: Stream): { text: string }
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
  const lines: Transcript[] = []
  await readSpeechRegions(audio, (start, samples) => {
    const stream = recognizer.createStream()
    stream.acceptWaveform({ sampleRate, samples })
    recognizer.decode(stream)
    const text = recognizer.getResult(stream).text.replace(/<\|[^|]*\|>/g, '').trim()
    if (text) lines.push({ start: start / sampleRate, end: (start + samples.length) / sampleRate, text })
  })
  return lines
}

if (process.parentPort) {
  const port = process.parentPort
  const [audio, mode] = process.argv.slice(2)
  const job = mode === 'speakers' ? groupSpeakers(audio) : mode === 'probe'
    ? Promise.resolve().then(testSpeakerModel) : recognizeSpeech(audio)
  void job.then(
    (result) => port.postMessage({ result }),
    (error: unknown) => port.postMessage({ error: String(error) }),
  )
}
