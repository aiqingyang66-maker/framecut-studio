import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'

const target = resolve(process.argv[2] ?? join(import.meta.dirname, '..', '.models', 'Perception'))
const zoo = 'opencv/opencv_zoo/48b10fa505aeb51fbd127fc60a5c660040e823b7/models'
const speakerRelease = 'https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models'
const speakerSource = 'alibaba-damo-academy/3D-Speaker/065629c313eaf1a01c65c640c46d77e61e9607b4'
const files = [
  ['face_detection_yunet_2023mar.onnx', `https://media.githubusercontent.com/media/${zoo}/face_detection_yunet/face_detection_yunet_2023mar.onnx`, '8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4'],
  ['face_recognition_sface_2021dec.onnx', `https://media.githubusercontent.com/media/${zoo}/face_recognition_sface/face_recognition_sface_2021dec.onnx`, '0ba9fbfa01b5270c96627c4ef784da859931e02f04419c829e83484087c34e79'],
  ['campplus.onnx', `${speakerRelease}/3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx`, '53cab20ba8f2eb2f6e2d89ecc18e88ef3222169b61b4419cbc13666744a4574b'],
  ['LICENSE-face_detection_yunet.txt', `https://raw.githubusercontent.com/${zoo}/face_detection_yunet/LICENSE`, 'c83b8120c50ccbd4c4f96edf53141bdd566ebb8f8e9227e415326aa1b1aba958'],
  ['LICENSE-face_recognition_sface.txt', `https://raw.githubusercontent.com/${zoo}/face_recognition_sface/LICENSE`, 'cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30'],
  ['LICENSE-3D-Speaker.txt', `https://raw.githubusercontent.com/${speakerSource}/LICENSE`, 'c71d239df91726fc519c6eb72d318ec65820627232b2f796219e87dcf35d0ab4'],
]

async function sha256(path) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('hex')
}

await mkdir(target, { recursive: true })
await Promise.all(files.map(async ([name, url, expected]) => {
  const path = join(target, name)
  if (await sha256(path).catch(() => '') === expected) return
  console.log(`Downloading ${name}`)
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

await writeFile(join(target, 'NOTICE.txt'), [
  'FrameCut optional local perception models',
  ...files.map(([name, url]) => `${name}  ${url}`),
  'YuNet: MIT. SFace: Apache-2.0. 3D-Speaker CAMPPlus: Apache-2.0.',
  '',
].join('\n'))
