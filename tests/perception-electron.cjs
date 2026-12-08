// Exercise the built Windows utility process using public sherpa-onnx speech samples.
const { app, utilityProcess } = require('electron')
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { copyFile, mkdtemp, rm } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join, resolve } = require('node:path')
const resources = process.env.FRAMECUT_TEST_RESOURCES
const workerDirectory = resources ? resolve(resources, 'app.asar', 'build', 'main') : resolve('build/main')
const models = resolve(resources || '.models')

function worker(audio, mode, cwd) {
  return new Promise((resolveResult, reject) => {
    const script = join(workerDirectory, 'sensevoice-worker.cjs')
    const child = utilityProcess.fork(script, [audio, mode], { cwd, stdio: 'inherit' })
    const timeout = setTimeout(() => { child.kill(); reject(new Error('Timed out waiting for sherpa-onnx')) }, 90_000)
    child.on('exit', (code) => { clearTimeout(timeout); reject(new Error(`Utility process exit ${code}`)) })
    child.once('message', ({ result, error }) => {
      clearTimeout(timeout)
      if (error) reject(new Error(error))
      else resolveResult(result)
      child.kill()
    })
  })
}

app.whenReady().then(async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'framecut-speech-测试-'))
  try {
    const audio = join(cwd, 'fixture.pcm')
    execFileSync('ffmpeg', ['-v', 'error', '-i', resolve('.models/fixtures/speakers.wav'),
      '-ac', '1', '-ar', '16000', '-f', 's16le', audio], { windowsHide: true })
    await copyFile(join(models, 'SenseVoiceSmall', 'silero_vad.onnx'), join(cwd, 'silero_vad.onnx'))
    await copyFile(join(models, 'Perception', 'campplus.onnx'), join(cwd, 'campplus.onnx'))
    assert.equal(await worker('.', 'probe', cwd), true)
    const segments = await worker(audio, 'speakers', cwd)
    const speakerAt = (time) => segments.find(({ start, end }) => time >= start && time < end)?.speaker
    console.log('CAMPPlus speaker segments:', segments)
    const first = speakerAt(3.5)
    const second = speakerAt(12.5)
    const returns = speakerAt(19)
    assert(first && second && returns)
    assert.notEqual(first, second)
    assert.equal(first, returns)
    const subtitles = await worker(audio, 'transcribe', join(models, 'SenseVoiceSmall'))
    assert(subtitles.some(({ start, end, text }) => end > start && /[\u3400-\u9fff]/u.test(text)))
    console.log(`SenseVoiceSmall returned ${subtitles.length} real transcript cues.`)
    if (process.env.FRAMECUT_TEST_PYTHON) {
      await copyFile(join(workerDirectory, 'perception', 'faces.py'), join(cwd, 'faces.py'))
      for (const file of ['face_detection_yunet_2023mar.onnx', 'face_recognition_sface_2021dec.onnx']) {
        await copyFile(join(models, 'Perception', file), join(cwd, file))
      }
      execFileSync(resolve(process.env.FRAMECUT_TEST_PYTHON), ['-I', '-X', 'utf8', 'faces.py', 'probe', '.'], { cwd, windowsHide: true })
      console.log('YuNet and SFace ran from the Electron worker copy.')
    }
  } finally {
    await rm(cwd, { force: true, recursive: true, maxRetries: 3, retryDelay: 100 })
  }
}).then(() => app.exit(0), (error) => { console.error(error); app.exit(1) })
