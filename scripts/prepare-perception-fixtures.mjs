import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const directory = join(import.meta.dirname, '..', '.models', 'fixtures')
await mkdir(directory, { recursive: true })
async function download(name, url) {
  const path = join(directory, name)
  const response = await fetch(url, { signal: AbortSignal.timeout(120_000) })
  if (!response.ok) throw new Error(`下载测试素材失败 (${response.status}): ${name}`)
  await writeFile(path, Buffer.from(await response.arrayBuffer()))
  return path
}

// Public-domain NASA and US Navy portraits, via the libraries' public example data.
const astronaut = 'https://raw.githubusercontent.com/scikit-image/scikit-image/v0.25.2/skimage/data/astronaut.png'
const grace = 'https://raw.githubusercontent.com/matplotlib/matplotlib/v3.10.1/lib/matplotlib/mpl-data/sample_data/grace_hopper.jpg'
const speech = 'https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models'
const [left, right, first, second, third] = await Promise.all([
  download('astronaut.png', astronaut),
  download('grace.jpg', grace),
  ...['leijun-test-sr-1.wav', 'fangjun-test-sr-1.wav', 'leijun-test-sr-2.wav'].map((name) => download(name, `${speech}/${name}`)),
])

const render = (args, name) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args, join(directory, name)], { windowsHide: true })
render(['-loop', '1', '-i', left, '-loop', '1', '-i', right,
  '-filter_complex', '[0:v]scale=320:320,setsar=1[a];[1:v]scale=320:320,setsar=1[b];[a][b]hstack[v]',
  '-map', '[v]', '-pix_fmt', 'yuv420p', '-t', '3'], 'two-faces.mp4')
render(['-loop', '1', '-i', left, '-f', 'lavfi', '-i', 'color=black:s=640x360:r=30',
  '-filter_complex', '[0:v]scale=320:320[face];[1:v][face]overlay=x=55+45*t:y=20',
  '-pix_fmt', 'yuv420p', '-t', '3'], 'moving-face.mp4')
render(['-i', first, '-i', second, '-i', third, '-f', 'lavfi', '-i', 'anullsrc=r=16000:cl=mono:d=1',
  '-filter_complex', '[0:a][3:a][1:a][3:a][2:a]concat=n=5:v=0:a=1[out]', '-map', '[out]',
  '-ac', '1', '-ar', '16000'], 'speakers.wav')
