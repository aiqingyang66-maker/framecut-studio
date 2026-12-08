import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { rankMusic } from '../src/main/clap'
import { exportMovie, inspectAudio, mediaTool } from '../src/main/media'
import { lookupOnline, storeOnlineAsset } from '../src/main/online'
import { applyCommand, cueDuration, freshProject, readProject, type Asset } from '../src/shared/project'
import { searchAssets } from '../src/shared/search'

test('legacy projects still load and scene notes, linked names and program names round-trip and search', () => {
  assert.deepEqual(readProject(freshProject()), freshProject())
  const person = { id: crypto.randomUUID(), name: '林小青', notes: '' }
  const program = { id: crypto.randomUUID(), name: '周末放映', notes: '' }
  const scene = { id: crypto.randomUUID(), time: 1.4, text: '第一次亮相' }
  const asset: Asset = { id: crypto.randomUUID(), name: '原始素材', path: 'test.mp4', duration: 2,
    hasAudio: false, transcript: [], record: { notes: '建立镜头', people: [person.id], program: program.id, scenes: [scene] } }
  const project = { ...freshProject(), assets: [asset], catalog: { people: [person], programs: [program] } }
  assert.deepEqual(readProject(JSON.parse(JSON.stringify(project))), project)
  for (const query of [person.name, program.name, scene.text, '建立镜头']) {
    assert.equal(searchAssets(project.assets, query, project.catalog)[0]?.asset.id, asset.id)
  }
  assert.throws(() => readProject({ ...project, catalog: { ...project.catalog, people: [] } }), /不存在/)
  scene.time = 3
  assert.throws(() => readProject(project), /超出素材范围/)
})

test('Freesound searches explicitly with token auth and returns attributed previews', async () => {
  const entries = await lookupOnline({ kind: 'sound', query: 'door', source: 'freesound', token: 'fixture-key' },
    async (request, init) => {
      const url = new URL(String(request))
      assert.equal(url.origin, 'https://freesound.org')
      assert.equal(url.pathname, '/apiv2/search/')
      assert.equal(url.searchParams.get('query'), 'door')
      assert.equal(new Headers(init?.headers).get('Authorization'), 'Token fixture-key')
      assert.equal(url.searchParams.get('token'), null)
      return Response.json({ results: [{
        name: 'Door close', username: 'Test artist', url: 'https://freesound.org/people/test/sounds/42/',
        license: 'http://creativecommons.org/licenses/by/4.0/',
        previews: { 'preview-hq-mp3': 'https://cdn.freesound.org/previews/42-hq.mp3' },
      }, {
        name: 'External media', url: 'https://freesound.org/people/test/sounds/43/',
        license: 'http://creativecommons.org/licenses/by/4.0/',
        previews: { 'preview-hq-mp3': 'https://other.example/preview.mp3' },
      }] })
    })
  const [preview, external] = entries.map(({ result }) => result)
  assert.equal(preview.creator, 'Test artist')
  assert.equal(preview.license, 'CC BY')
  assert.equal(preview.licenseUrl, 'https://creativecommons.org/licenses/by/4.0/')
  assert(preview.preview && preview.downloadable)
  assert.equal(external.downloadable, false)
})

test('Commons downloads become attributed still and music assets, enter the timeline and export with audible music',
  { timeout: 120_000 }, async () => {
    const work = await mkdtemp(join(tmpdir(), 'framecut-online-test-'))
    try {
      const tone = join(work, 'input.wav')
      const still = join(work, 'input.png')
      await mediaTool('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=f=624:d=2', tone])
      await mediaTool('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=320x180', '-frames:v', '1', '-threads', '1', still])
      const ingest = async (kind: 'image' | 'music', filename: string, path: string) => {
        const [entry] = await lookupOnline({ kind, query: filename }, async () => Response.json({
          query: { pages: [{ title: 'File:' + filename, index: 1, imageinfo: [{
            url: 'https://upload.wikimedia.org/wikipedia/commons/' + filename,
            descriptionurl: 'https://commons.wikimedia.org/wiki/File:' + filename,
            extmetadata: { LicenseShortName: { value: 'CC BY 4.0' },
              LicenseUrl: { value: 'https://creativecommons.org/licenses/by/4.0/' }, Artist: { value: '<b>Source Artist</b>' } },
          }] }] },
        }))
        await assert.rejects(storeOnlineAsset(entry, work, async () => new Response(null, {
          status: 302, headers: { Location: 'https://other.example/file' },
        })), /不支持的下载地址/)
        return storeOnlineAsset(entry, work, async () => new Response(await readFile(path)))
      }
      const visual = await ingest('image', 'still.png', still)
      const music = await ingest('music', 'piano.wav', tone)
      assert.equal(visual.kind, 'image')
      assert.equal(visual.duration, 5)
      assert.equal(music.kind, 'audio')
      assert.equal(music.provenance!.creator, 'Source Artist')
      let project = applyCommand({ ...freshProject(), assets: [visual, music] }, 'insert_clip', { assetId: visual.id })
      project = applyCommand(project, 'add_asset_sound', { assetId: music.id, start: .5, volume: 1 })
      assert.equal(cueDuration(project, project.sounds[0]), music.duration)
      assert.throws(() => applyCommand(project, 'insert_clip', { assetId: music.id }), /视频片段/)
      const output = join(work, 'movie.mp4')
      await exportMovie(project, output, work, new AbortController().signal, () => {})
      const { stdout } = await mediaTool('ffmpeg', ['-v', 'error', '-ss', '0.75', '-i', output,
        '-t', '0.10', '-ac', '1', '-f', 's16le', '-'])
      assert(stdout.some((_, i) => i % 2 === 0 && Math.abs(stdout.readInt16LE(i)) > 500))
    } finally {
      await rm(work, { recursive: true, force: true })
    }
  })

const clap = process.env.FRAMECUT_CLAP_TEST_DIR
test('real CLAP text-to-audio and audio-to-audio ranking via local FFmpeg and ONNX',
  { skip: !clap, timeout: 120_000 }, async () => {
    const work = await mkdtemp(join(tmpdir(), 'framecut-clap-rank-test-'))
    try {
      const audio = async (source: string, name: string) => {
        const path = join(work, name + '.wav')
        await mediaTool('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', source, '-t', '3', path])
        return inspectAudio(path)
      }
      const source = 'sine=frequency=440:sample_rate=48000'
      const [reference, close, other] = await Promise.all([
        audio(source, 'reference'), audio(source, 'matching'), audio('anoisesrc=c=white:r=48000:seed=42', 'noise'),
      ])
      const assets = [reference, close, other]
      const candidateIds = [other.id, close.id]
      const signal = new AbortController().signal
      const first = await rankMusic(clap!, { referenceId: reference.id, candidateIds }, assets, signal)
      assert.equal(first.matches[0].id, close.id)
      assert(first.matches[0].score > .99 && first.matches[0].score > first.matches[1].score)
      const second = await rankMusic(clap!, { text: 'white noise static', candidateIds }, assets, signal)
      assert.equal(second.matches.length, 2)
      assert(second.matches[0].score > second.matches[1].score)
    } finally {
      await rm(work, { recursive: true, force: true })
    }
  })
