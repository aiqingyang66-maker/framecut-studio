import assert from 'node:assert/strict'
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { applyCommand, clipLayout, freshProject, projectDuration } from '../src/shared/project'
import { analyzeVideoClip, exportMovie, grabFrame, inspectMedia, makeSounds, mediaTool } from '../src/main/media'

test('Windows FFmpeg 构建产物含剪辑后的画面、花字和音效', { timeout: 120_000 }, async () => {
  const work = await mkdtemp(join(tmpdir(), 'framecut-smoke-'))
  try {
    const source = join(work, '测试 source.mp4')
    const output = join(work, '测试 export.mp4')
    await mediaTool('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=blue:s=320x180:d=2.4:r=30',
      '-f', 'lavfi', '-i', 'sine=f=440:d=2.4', '-c:v', 'libx264', '-c:a', 'aac', '-shortest', source])
    const asset = await inspectMedia(source)
    assert(asset.hasAudio)
    assert.match(await grabFrame(source, 0.9, new AbortController().signal), /^data:image\/jpeg;base64,/)
    let project = applyCommand({ ...freshProject(), assets: [asset] }, 'insert_clip', { assetId: asset.id })
    project = applyCommand(project, 'split_clip', { id: project.clips[0].id, time: 1.2 })
    project = applyCommand(project, 'edit_clip', { id: project.clips[0].id, volume: 0 })
    project = applyCommand(project, 'edit_clip', { id: project.clips[1].id, speed: 2, volume: 0 })
    project = applyCommand(project, 'add_effect', {
      start: 0.6, duration: 0.7, text: '钱包告急', x: .5, y: .43, size: 66, color: '#ffdc58', shape: 'text', style: 'pop', typeface: 'happy',
    })
    project = applyCommand(project, 'add_sound', { start: 0.6, preset: 'ding', volume: 0.7 })
    project = applyCommand(project, 'add_effect', {
      start: .1, duration: .3, text: '手绘', x: .5, y: .5, size: 70, color: '#ff0000', shape: 'drawing', style: 'none',
      points: [{ x: -.2, y: .1 }, { x: .2, y: .1 }],
    })
    const sounds = join(work, 'sounds')
    await makeSounds(sounds)
    let progress = 0
    await exportMovie(project, output, sounds, new AbortController().signal, (value) => { progress = value }, resolve('public/edigent/fonts'))
    assert.equal(progress, 1)
    assert((await stat(output)).size > 5000)
    const rendered = await inspectMedia(output)
    assert(Math.abs(rendered.duration - 1.8) <= 1 / 30, rendered.duration.toString())

    const image = async (at: string) => (await mediaTool('ffmpeg', ['-v', 'error', '-ss', at, '-i', output,
      '-frames:v', '1', '-vf', 'scale=320:180', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'])).stdout
    const before = await image('0.2')
    const after = await image('0.9')
    const countYellow = (buffer: Buffer) => {
      let colored = 0
      for (let index = 0; index < buffer.length; index += 3) {
        if (buffer[index] > 160 && buffer[index + 1] > 150 && buffer[index + 2] < 130) colored++
      }
      return colored
    }
    assert.equal(countYellow(before), 0)
    const stroke = (108 * 320 + 160) * 3
    assert(before[stroke] > 180 && before[stroke + 2] < 50, 'expected a red freehand stroke')
    assert(countYellow(after) > 35, 'expected rasterized Chinese title pixels')

    const audio = async (at: string) => (await mediaTool('ffmpeg', ['-v', 'error', '-ss', at, '-i', output,
      '-t', '0.12', '-map', '0:a:0', '-ac', '1', '-ar', '48000', '-f', 's16le', '-'])).stdout
    const peak = (samples: Buffer) => {
      let max = 0
      for (let i = 0; i + 1 < samples.length; i += 2) max = Math.max(max, Math.abs(samples.readInt16LE(i)))
      return max
    }
    assert(peak(await audio('0.20')) < 20)
    assert(peak(await audio('0.62')) > 1000)
  } finally {
    await rm(work, { force: true, recursive: true })
  }
})

test('FFmpeg 检测黑场和突变，可对变速片段分割且不改变成片时长', { timeout: 30_000 }, async () => {
  const work = await mkdtemp(join(tmpdir(), 'framecut-scenes-'))
  try {
    const source = join(work, 'scenes.mp4')
    await mediaTool('ffmpeg', ['-v', 'error', '-y',
      '-f', 'lavfi', '-i', 'color=c=black:s=160x90:d=1.3:r=30',
      '-f', 'lavfi', '-i', 'color=c=white:s=160x90:d=1.4:r=30',
      '-filter_complex', '[0:v][1:v]concat=n=2:v=1:a=0', '-c:v', 'libx264', source])
    const asset = await inspectMedia(source)
    let project = applyCommand({ ...freshProject(), assets: [asset] }, 'insert_clip', { assetId: asset.id })
    const id = project.clips[0].id
    project = applyCommand(project, 'edit_clip', { id, from: .1, speed: 1.5 })
    const clip = clipLayout(project)[0]
    const { cuts, intervals } = await analyzeVideoClip(source, clip, new AbortController().signal)
    assert.deepEqual(cuts, [0.8])
    assert(intervals.some(({ kind, end }) => kind === 'black' && Math.abs(end - .8) < .04))
    assert(intervals.some(({ kind, start, end }) => kind === 'freeze' && Math.abs(start - .8) < .04 && end === clip.end))
    const split = applyCommand(project, 'split_clip_at_scenes', { id, times: cuts })
    assert.equal(projectDuration(split), projectDuration(project))
    assert.equal(split.clips.length, 2)
    assert(Math.abs(split.clips[1].from - 1.3) < 1e-8)
    assert.throws(() => applyCommand({ ...project, locked: ['video'] }, 'split_clip_at_scenes', { id, times: cuts }), /锁定/)
  } finally {
    await rm(work, { force: true, recursive: true })
  }
})

test('调色、镜头推拉和平移实际应用于导出帧，剪切后运动连续', { timeout: 60_000 }, async () => {
  const work = await mkdtemp(join(tmpdir(), 'framecut-grade-'))
  try {
    const source = join(work, 'source.mp4')
    const output = join(work, 'export.mp4')
    await mediaTool('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi',
      '-i', 'color=blue:s=320x180:d=1:r=30,drawbox=x=120:y=50:w=80:h=80:color=yellow:t=fill',
      '-c:v', 'libx264', source])
    const asset = await inspectMedia(source)
    let project = applyCommand({ ...freshProject(), assets: [asset] }, 'insert_clip', { assetId: asset.id })
    const id = project.clips[0].id
    project = applyCommand(project, 'edit_clip', { id, saturation: 0, contrast: 1.1, brightness: .8, endZoom: 3, endPanX: .8 })
    project = applyCommand(project, 'split_clip', { id, time: .5 })
    assert.equal(project.clips[0].endZoom, 2)
    assert.equal(project.clips[1].startZoom, 2)
    assert.equal(project.clips[0].endPanX, .65)
    assert.equal(project.clips[1].startPanX, .65)
    assert.equal(project.clips[1].saturation, 0)
    await exportMovie(project, output, work, new AbortController().signal, () => {})
    const pixel = async (at: string, x = 80) => (await mediaTool('ffmpeg', ['-v', 'error', '-ss', at, '-i', output,
      '-frames:v', '1', '-vf', `scale=320:180,crop=2:2:${x}:90`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'])).stdout.subarray(0, 3)
    const before = Array.from(await pixel('0.03'))
    const after = Array.from(await pixel('0.90'))
    assert.equal(before.length, 3)
    assert.equal(after.length, 3)
    assert(Math.max(...before) - Math.min(...before) < 6, before.toString())
    assert(Math.max(...after) - Math.min(...after) < 6, after.toString())
    assert(after[0] > before[0] + 100, `camera should bring the bright box into view: ${before}, ${after}`)
    const right = await pixel('0.90', 230)
    assert(after[0] > right[0] + 100, 'pan should move the bright box out of the right side')
  } finally {
    await rm(work, { force: true, recursive: true })
  }
})
