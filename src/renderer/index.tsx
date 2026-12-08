import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { createRoot } from 'react-dom/client'
import { version } from '../../package.json'
import {
  ArrowDownToLine, Captions, Check, ChevronDown, CircleAlert, ClipboardCheck, FilePlus2, Film, FolderOpen,
  Link, Mic, Pencil, Plus, Save, Send, Settings2, Sparkles, Square, Volume2,
} from 'lucide-react'
import { isModelConfigured, supportsGeminiVideo, type Bridge, type Selection } from '../shared/bridge'
import { defaultAnimation } from '../shared/animation'
import {
  applyCommand, clamp, clipAt, clipLayout, frame, fps, freshProject, projectDuration, readProject,
  type Asset, type CommandName, type DrawPoint, type Project, type Track,
} from '../shared/project'
import { Inspector } from './Inspector'
import { EdigentIcon } from './EdigentIcon'
import { Generation, type GenerationPage } from './Generation'
import { AssetRecords } from './AssetRecords'
import { OnlineLibrary } from './OnlineLibrary'
import { MusicSearch } from './MusicSearch'
import { Preview } from './Preview'
import { QualityReview, type ReviewMode } from './QualityReview'
import { Settings } from './Settings'
import { Timeline } from './Timeline'
import { timecode } from './format'
import { reviewProject, type ReviewIssue } from '../shared/review'
import { parseProofreadingReference, reviewApprovedNames } from '../shared/proofreading'
import { reviewFaceObstructions } from '../shared/face-review'
import { searchAssets } from '../shared/search'
import { derivativeLabel, type MediaDerivative } from '../shared/media-edit'
import './style.css'
import './edigent.css'

declare global { interface Window { framecut: Bridge } }
const api = window.framecut
type History = { present: Project; past: Project[]; future: Project[] }
type Chat = { role: 'user' | 'assistant' | 'error'; content: string }
type Busy = 'ai' | 'export' | 'transcribe' | 'inspect' | 'file'
type Review = { issues: ReviewIssue[]; message?: string; error?: string; scene?: { id: string; cuts: number[] } }
const layoutHelp = '检查包装贴边、图层遮挡、字幕重叠和字幕截断。版面结果按文字和动画范围估算。'
const initial = freshProject()
const prettyError = (error: unknown) => (error instanceof Error ? error.message : String(error))
  .replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '')

function playCue(name: 'start' | 'stop' | 'reply' | 'done') {
  const audio = new Audio(`./edigent/cues/${name}.mp3`)
  audio.volume = .35
  void audio.play().catch(() => {})
}

function App() {
  const [history, setHistory] = useState<History>({ present: initial, past: [], future: [] })
  const project = history.present
  const [saved, setSaved] = useState<Project>(initial)
  const [filename, setFilename] = useState('')
  const [assetId, setAssetId] = useState<string>()
  const [assetQuery, setAssetQuery] = useState('')
  const [selection, setSelection] = useState<Selection | null>(null)
  const [time, setTime] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [drawing, setDrawing] = useState(false)
  const [showFaces, setShowFaces] = useState(false)
  const [busy, setBusy] = useState<Busy | null>(null)
  const active = useRef<Busy | null>(null)
  const [jobStatus, setJobStatus] = useState('')
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null)
  const [showSettings, setShowSettings] = useState(false)
  const [generationPage, setGenerationPage] = useState<GenerationPage | null>(null)
  const [showRecords, setShowRecords] = useState(false)
  const [showOnline, setShowOnline] = useState(false)
  const [showMusic, setShowMusic] = useState(false)
  const [review, setReview] = useState<Review | null>(null)
  const [configured, setConfigured] = useState(false)
  const [canSendVideo, setCanSendVideo] = useState(false)
  const [attachVideo, setAttachVideo] = useState<string>()
  const [prompt, setPrompt] = useState('')
  const [chat, setChat] = useState<Chat[]>([])
  const [proxies, setProxies] = useState<Record<string, number>>({})
  const bottom = useRef<HTMLDivElement>(null)
  const seekPosition = useRef(0)
  const duration = projectDuration(project)
  const dirty = saved !== project
  const selectedAsset = project.assets.find((asset) => asset.id === assetId)
  const foundAssets = useMemo(() => searchAssets(project.assets, assetQuery, project.catalog), [project.assets, assetQuery, project.catalog])
  const clip = selection?.track === 'video' && project.clips.some((item) => item.id === selection.id) ? selection : null
  useEffect(() => setAttachVideo(undefined), [clip?.id])

  useEffect(() => api.onEvent((event) => setJobStatus(event.type === 'ai' ? event.message : `正在导出 · ${Math.round(event.progress * 100)}%`)), [])
  useEffect(() => {
    const check = (event: BeforeUnloadEvent) => { if (dirty) event.returnValue = false }
    window.addEventListener('beforeunload', check)
    return () => window.removeEventListener('beforeunload', check)
  }, [dirty])
  useEffect(() => { bottom.current?.scrollIntoView({ block: 'nearest' }) }, [chat.length])
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(null), notice.error ? 11000 : 4800)
    return () => clearTimeout(timer)
  }, [notice])
  const refreshSettings = () => void api.settings().then((settings) => {
    setConfigured(isModelConfigured(settings))
    setCanSendVideo(settings.hasKey && settings.allowVideo && supportsGeminiVideo(settings))
  }).catch(() => { setConfigured(false); setCanSendVideo(false) })
  useEffect(refreshSettings, [])

  const seek = useCallback((next: number) => {
    seekPosition.current = clamp(next, 0, duration)
    setTime(seekPosition.current)
  }, [duration])
  useEffect(() => { if (seekPosition.current > duration) seek(duration) }, [duration, seek])
  useEffect(() => {
    if (!playing) return
    if (seekPosition.current >= duration) seek(0)
    let last = performance.now()
    let id = 0
    const tick = (now: number) => {
      const next = seekPosition.current + (now - last) / 1000
      last = now
      seek(next)
      if (next >= duration) setPlaying(false)
      else id = requestAnimationFrame(tick)
    }
    if (duration) id = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(id)
  }, [playing, duration, seek])

  function fail(error: unknown) {
    setNotice({ text: prettyError(error), error: true })
  }
  function commit(next: Project) {
    if (next === project) return
    setHistory((old) => ({ present: next, past: [...old.past.slice(-79), old.present], future: [] }))
  }
  function command(name: CommandName, data: unknown) {
    if (active.current) return
    try {
      const next = applyCommand(project, name, data)
      commit(next)
      if (name === 'add_effect') setSelection({ track: 'effects', id: next.effects.at(-1)!.id })
      if (name === 'add_sound') setSelection({ track: 'sound', id: next.sounds.at(-1)!.id })
      if (name === 'trim_dialogue_gaps') {
        setPlaying(false)
        setNotice({ text: `已缩短 ${(duration - projectDuration(next)).toFixed(2)} 秒，按 Ctrl+Z 可撤销` })
      }
      return true
    } catch (error) {
      fail(error)
    }
  }
  function historyStep(redo: boolean) {
    if (active.current) return
    setHistory((old) => {
      if (redo) {
        const next = old.future[0]
        return next ? { present: next, past: [...old.past, old.present], future: old.future.slice(1) } : old
      }
      const next = old.past.at(-1)
      return next ? { present: next, past: old.past.slice(0, -1), future: [old.present, ...old.future] } : old
    })
    setSelection(null)
  }
  async function run(kind: Busy, message: string, work: () => Promise<void>, onError = fail) {
    if (active.current) return
    active.current = kind
    setBusy(kind)
    setJobStatus(message)
    try {
      await work()
    } catch (error) {
      onError(error)
    } finally {
      active.current = null
      setBusy(null)
      setJobStatus('')
    }
  }
  function replaceProject(value: Project, name = '') {
    setHistory({ present: value, past: [], future: [] })
    setSaved(value)
    setFilename(name)
    setPlaying(false)
    seek(0)
    setProxies({})
    setSelection(null)
    setAssetId(value.assets[0]?.id)
    setAssetQuery('')
    setDrawing(false)
    setChat([])
  }
  const confirmReplace = () => !dirty || window.confirm('当前工程有未保存的修改。要放弃这些修改吗？')
  const newProject = () => {
    if (active.current || !confirmReplace()) return
    void run('file', '正在新建工程…', async () => { await api.reset(); replaceProject(freshProject()) })
  }
  const open = () => {
    if (active.current || !confirmReplace()) return
    void run('file', '正在打开工程…', async () => {
      const result = await api.open()
      if (result) replaceProject(result.project, result.name)
    })
  }
  const save = (saveAs = false) => void run('file', '正在保存…', async () => {
    const name = await api.save(project, saveAs)
    if (name) {
      setSaved(project)
      setFilename(name)
      setNotice({ text: '工程已保存' })
    }
  })
  const exportFile = () => {
    if (!duration) return
    setPlaying(false)
    void run('export', '正在准备导出…', async () => {
      const file = await api.exportMovie(project)
      if (file) {
        setNotice({ text: `已导出 ${file}` })
        playCue('done')
      }
    })
  }
  const importVideo = () => void run('file', '正在读取素材…', async () => {
    const result = await api.importVideos()
    if (result.assets.length) {
      commit({ ...project, assets: [...project.assets, ...result.assets] })
      setAssetId(result.assets[0].id)
    }
    if (result.errors.length) setNotice({ text: result.errors.join('\n'), error: true })
  })
  const appendClip = (asset: Asset) => {
    if (active.current) return
    try {
      if (asset.kind === 'audio') {
        const next = applyCommand(project, 'add_asset_sound', { assetId: asset.id, start: effectStart(), volume: .75 })
        commit(next)
        setSelection({ track: 'sound', id: next.sounds.at(-1)!.id })
        setPlaying(false)
        return
      }
      const next = applyCommand(project, 'insert_clip', { assetId: asset.id })
      commit(next)
      setSelection({ track: 'video', id: next.clips.at(-1)!.id })
      setPlaying(false)
      seek(duration)
    } catch (error) { fail(error) }
  }
  const relink = () => {
    if (!selectedAsset) return
    void run('file', '正在重新链接素材…', async () => {
      const asset = await api.relink(selectedAsset)
      if (!asset) return
      const replace = (item: Project) => ({
        ...item,
        assets: item.assets.map((old) => old.id === asset.id
          ? { ...old, name: asset.name, path: asset.path, hasAudio: asset.hasAudio, faces: undefined, speakers: undefined }
          : old),
        effects: item.effects.map((effect) => effect.faceTrack?.assetId === asset.id ? { ...effect, faceTrack: undefined } : effect),
      })
      setHistory((old) => ({ present: replace(old.present), past: old.past.map(replace), future: old.future.map(replace) }))
      setProxies((old) => ({ ...old, [asset.id]: 0 }))
      setNotice({ text: '素材已重新链接' })
    })
  }
  const proxy = (id: string) => void run('file', '正在生成兼容预览…', async () => {
    await api.proxy(id)
    setProxies((old) => ({ ...old, [id]: Date.now() }))
  })
  const subtitles = (transcribe: boolean) => {
    if (!selectedAsset) return
    const asset = selectedAsset
    void run(transcribe ? 'transcribe' : 'file', transcribe ? '本地语音转录中…' : '正在读入字幕…', async () => {
      const lines = await (transcribe ? api.transcribe(asset.id) : api.importSubtitles())
      if (!lines) return
      const valid = lines.filter((line) => line.start < asset.duration).map((line) => ({
        ...line,
        end: Math.min(line.end, asset.duration),
        ...(line.words ? { words: line.words.filter((word) => word.start < asset.duration)
          .map((word) => ({ ...word, end: Math.min(word.end, asset.duration) })) } : {}),
      }))
      if (!valid.length) throw new Error('字幕时间超出所选素材范围')
      commit(readProject({
        ...project,
        assets: project.assets.map((item) => item.id === asset.id ? { ...item, transcript: valid } : item),
        captions: project.captions || !project.locked.includes('captions'),
      }))
      const words = valid.reduce((sum, line) => sum + (line.words?.length ?? 0), 0)
      setNotice({ text: `已载入 ${valid.length} 段台词${words ? `，${words} 个词级时间戳` : ''}` })
    })
  }
  const split = () => {
    const target = clip ?? clipAt(project, time)
    if (target) command('split_clip', { id: target.id, time })
  }
  const scanFaces = () => {
    if (!selectedAsset) return
    void run('inspect', '正在本地识别素材中的人脸…', async () => {
      const faces = await api.scanFaces(selectedAsset)
      commit({ ...project, assets: project.assets.map((asset) => asset.id === selectedAsset.id ? { ...asset, faces } : asset) })
      setShowFaces(true)
      const count = new Set(faces.boxes.map(({ person }) => person)).size
      setNotice({ text: count ? `标记了 ${count} 组人脸，每 ${faces.interval} 秒采样` : '采样画面中未发现人脸' })
    })
  }
  const scanSpeakers = () => {
    if (!selectedAsset?.hasAudio) return
    void run('inspect', '正在本地分析说话人…', async () => {
      const speakers = await api.scanSpeakers(selectedAsset.id)
      commit({ ...project, assets: project.assets.map((asset) => asset.id === selectedAsset.id ? { ...asset, speakers } : asset) })
      const count = new Set(speakers.map(({ speaker }) => speaker)).size
      setNotice({ text: count ? `已标记 ${count} 组说话人的 ${speakers.length} 段语音` : '未找到足够长的语音段' })
    })
  }
  const trackFace = (effectId: string, clear = false) => {
    if (active.current || project.locked.includes('effects')) return
    if (clear) {
      commit({ ...project, effects: project.effects.map((effect) => effect.id === effectId ? { ...effect, faceTrack: undefined } : effect) })
      return
    }
    void run('inspect', '正在本地跟踪人脸…', async () => {
      const faceTrack = await api.trackOverlay(project, effectId)
      commit({ ...project, effects: project.effects.map((effect) => effect.id === effectId ? { ...effect, faceTrack } : effect) })
      setNotice({ text: `已添加人脸跟踪（${faceTrack.points.length} 个采样点）` })
    })
  }
  const analyze = () => {
    if (!clip) return
    setPlaying(false)
    void run('inspect', '正在检测镜头切换、黑场和静止画面…', async () => {
      const { cuts, intervals } = await api.analyzeClip(project, clip.id)
      const issues: ReviewIssue[] = [
        ...cuts.map((time): ReviewIssue => ({ time, category: '镜头', clipId: clip.id, text: '检测到镜头切换' })),
        ...intervals.map(({ kind, start, end }): ReviewIssue => ({
          time: start, category: '画面', clipId: clip.id,
          text: `${kind === 'black' ? '黑场' : '画面静止'} · 持续 ${(end - start).toFixed(2)} 秒`,
        })),
      ]
      setReview({ issues: issues.sort((a, b) => a.time - b.time), scene: { id: clip.id, cuts } })
    })
  }
  const saveReviewReference = (value: string) => {
    try {
      parseProofreadingReference(value)
      commit(readProject({ ...project, proofreadingReference: value }))
      setReview((current) => current && { ...current, error: undefined })
    } catch (error) {
      setReview((current) => current && { ...current, error: prettyError(error) })
    }
  }
  const runReview = (mode: ReviewMode, reference: string) => {
    if (active.current) return
    const error = (value: unknown) => setReview((current) => current && { ...current, error: prettyError(value) })
    try {
      if (mode === 'layout') {
        setReview({ issues: reviewProject(project), message: layoutHelp })
      } else if (mode === 'local-subtitles') {
        setReview(reviewApprovedNames({ ...project, proofreadingReference: reference }))
      } else if (mode === 'local-faces') {
        setReview(reviewFaceObstructions(project))
      } else {
        const snapshot = mode === 'model-subtitles' ? readProject({ ...project, proofreadingReference: reference }) : project
        setReview((current) => current && { ...current, error: undefined })
        void run('inspect', '正在检查…', async () => {
          const result = await api.runQualityReview(snapshot, mode)
          if (result) setReview(result)
        }, error)
      }
    } catch (value) {
      error(value)
    }
  }
  const beatCuts = () => {
    if (!clip || project.locked.includes('video')) return
    setPlaying(false)
    void run('inspect', '正在检测音轨的节拍…', async () => {
      const times = await api.analyzeBeats(project, clip.id)
      if (!times.length) throw new Error('所选片段未检测到明显的节拍')
      commit(applyCommand(project, 'split_clip_at_scenes', { id: clip.id, times }))
      setNotice({ text: `已按 ${times.length} 处明显节拍切分` })
    })
  }
  const openRepairFrame = async () => {
    if (!clip) return
    setPlaying(false)
    let image: string | undefined
    await run('inspect', '正在读取源画面…', async () => { image = await api.repairFrame(project, clip.id, time) })
    return image
  }
  const maskImage = () => {
    void run('inspect', '正在处理静态图片抠像…', async () => {
      const output = await api.maskStillImage()
      if (output) setNotice({ text: `已保存透明 PNG · ${output}` })
    })
  }
  const separateStems = () => {
    if (!clip) return
    setPlaying(false)
    void run('inspect', '正在以 CPU 分离人声与伴奏…', async () => {
      const directory = await api.separateStems(project, clip.id)
      if (directory) setNotice({ text: `已保存人声与伴奏 WAV · ${directory}` })
    })
  }
  const processClip = (options: MediaDerivative) => {
    if (!clip) return
    setPlaying(false)
    void run('inspect', `正在处理源片段 · ${derivativeLabel[options.kind]}…`, async () => {
      const asset = await api.processClip(project, clip.id, options)
      if (!asset) return
      commit({ ...project, assets: [...project.assets, asset] })
      setAssetId(asset.id)
      setAssetQuery('')
      setNotice({ text: `已保存并导入 ${asset.name}` })
    })
  }
  const remove = () => {
    if (!selection) return
    const names = { video: 'delete_clip', effects: 'delete_effect', sound: 'delete_sound' } as const
    command(names[selection.track], { id: selection.id })
    if (!project.locked.includes(selection.track)) setSelection(null)
  }
  const toggleLock = (track: Track) => {
    if (active.current) return
    commit({ ...project, locked: project.locked.includes(track) ? project.locked.filter((item) => item !== track) : [...project.locked, track] })
  }
  const place = (target: Selection, seconds: number) => {
    if (target.track === 'video') return
    const items = target.track === 'effects' ? project.effects : project.sounds
    const item = items.find((item) => item.id === target.id)
    if (!item) return
    const start = clamp(frame(item.start + seconds), 0, Math.max(0, duration - 1 / fps))
    command(target.track === 'effects' ? 'edit_effect' : 'edit_sound', { id: target.id, start })
  }
  const effectStart = () => clamp(frame(time), 0, Math.max(0, duration - 1 / fps))
  const placeEffect = () => {
    command('add_effect', { start: effectStart(), duration: 1.4, text: '新花字', shape: 'text', style: 'pop', x: 0.5, y: 0.38, color: '#ffdc58', size: 68 })
  }
  const placeAnimation = () => {
    command('add_effect', { start: effectStart(), duration: 2, text: '自定义动画', shape: 'badge', style: 'none',
      x: .5, y: .38, color: '#ffdc58', size: 68, animation: defaultAnimation() })
  }
  const placeDrawing = (points: DrawPoint[]) => {
    command('add_effect', { start: effectStart(), duration: 2, text: '自由画', shape: 'drawing',
      style: 'none', x: .5, y: .5, color: '#ffdc58', size: 50, points })
    setDrawing(false)
  }
  const canDraw = !busy && duration > 0 && !project.locked.includes('effects')
  function submit(event?: FormEvent) {
    event?.preventDefault()
    if (active.current || !prompt.trim()) return
    if (!configured) { setShowSettings(true); return }
    const text = prompt.trim()
    const includeSelectedVideo = Boolean(canSendVideo && clip && attachVideo === clip.id)
    setPlaying(false)
    setPrompt('')
    setAttachVideo(undefined)
    setChat((old) => [...old, { role: 'user', content: text }])
    const recent = chat.flatMap(({ role, content }) => role === 'error' ? [] : [{ role, content: content.slice(0, 8000) }]).slice(-8)
    playCue('start')
    void run('ai', '正在发起 AI 任务…', async () => {
      const result = await api.chat(project, { prompt: text, history: recent, selection, time, includeSelectedVideo })
      if (result.edits) commit(result.project)
      setChat((old) => [...old, { role: 'assistant', content: result.reply }])
      playCue(result.edits ? 'done' : 'reply')
    }, (error) => setChat((old) => [...old, { role: 'error', content: prettyError(error) }]))
  }

  useEffect(() => {
    const listener = (event: KeyboardEvent) => {
      if (showSettings || showRecords || showOnline || showMusic || generationPage || review || document.activeElement?.matches('input,textarea,select,[contenteditable]')) return
      if (event.key === 'Escape' && drawing) setDrawing(false)
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') { event.preventDefault(); save(event.shiftKey) }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') { event.preventDefault(); historyStep(event.shiftKey) }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'y') { event.preventDefault(); historyStep(true) }
      if (event.code === 'Space' && duration && !drawing && !document.activeElement?.matches('button')) {
        event.preventDefault(); setPlaying((value) => !value)
      }
      if (event.key === 'Delete') remove()
    }
    window.addEventListener('keydown', listener)
    return () => window.removeEventListener('keydown', listener)
  })

  return <main className="app">
    <header className="topbar">
      <div className="brand"><img className="logo-img" src="./edigent/logo.svg" alt=""/><span className="brand-name">FrameCut <span className="g">Studio</span></span></div>
      <div className="top-separator"/>
      <input className="project-title" aria-label="工程名称" key={project.title} defaultValue={project.title}
        maxLength={120} disabled={Boolean(busy)} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }}
        onBlur={(e) => {
          const value = e.currentTarget.value.trim()
          if (value && value !== project.title && !active.current) commit({ ...project, title: value })
          else e.currentTarget.value = project.title
        }}/>
      {dirty && <i className="dirty-dot" title="未保存"/>}
      <div className="top-spacer"/>
      <div className="file-actions">
        <button className="icon-btn" title="新建工程" disabled={Boolean(busy)} onClick={newProject}><FilePlus2 size={17}/></button>
        <button className="icon-btn" title="打开工程" disabled={Boolean(busy)} onClick={open}><FolderOpen size={17}/></button>
        <button className="icon-btn" title="保存工程（Ctrl+S）" disabled={Boolean(busy)} onClick={() => save()}><Save size={16}/></button>
        <span className="tool-divider"/>
        <button className="icon-btn" title="撤销（Ctrl+Z）" disabled={Boolean(busy) || !history.past.length} onClick={() => historyStep(false)}><EdigentIcon name="undo" size={17}/></button>
        <button className="icon-btn" title="重做（Ctrl+Y）" disabled={Boolean(busy) || !history.future.length} onClick={() => historyStep(true)}><EdigentIcon name="redo" size={17}/></button>
        <span className="tool-divider"/>
        <button className="icon-btn" title="设置" disabled={Boolean(busy)} onClick={() => setShowSettings(true)}><Settings2 size={17}/></button>
      </div>
      <button className="btn primary export-btn" disabled={Boolean(busy) || !duration} onClick={exportFile}><ArrowDownToLine size={16}/> 导出</button>
    </header>

    <div className="workspace">
      <aside className="left-rail">
        <section className="media-library" aria-label="素材库">
          <header className="panel-bar"><span><Film size={15}/> 素材库</span><ChevronDown size={14}/></header>
          <div className="media-tools">
            <div className="library-actions">
              <button className="btn" disabled={Boolean(busy)} onClick={importVideo}><Plus size={16}/> 导入</button>
              <button className="btn" disabled={Boolean(busy)} onClick={() => { setPlaying(false); setShowRecords(true) }}>档案与人物</button>
              <button className="btn" disabled={Boolean(busy)} onClick={() => { setPlaying(false); setShowOnline(true) }}>在线检索</button>
              <button className="btn" disabled={Boolean(busy)} onClick={() => { setPlaying(false); setShowMusic(true) }}>音乐相似度</button>
              <button className="btn" disabled={Boolean(busy)} onClick={() => { setPlaying(false); setGenerationPage('create') }}>
                <Sparkles size={15}/> AI 生成
              </button>
              <button className="btn" disabled={Boolean(busy)} onClick={maskImage}>图片抠像</button>
            </div>
            {project.assets.length > 0 && <input className="asset-search" type="search" aria-label="搜索素材"
              value={assetQuery} maxLength={200} onChange={(event) => setAssetQuery(event.target.value)} placeholder="搜索素材、台词、场记或人物"/>}
          </div>
          <div className="assets">
            {!project.assets.length && <p className="library-empty">导入视频后，点素材旁的加号放入时间线。</p>}
            {!!project.assets.length && !foundAssets.length && <p className="library-empty">没有匹配的素材。</p>}
            {foundAssets.map(({ asset, match }) => <div key={asset.id} className={`asset ${asset.id === assetId ? 'active' : ''}`}>
              <button className="asset-select" title={asset.name} onClick={() => setAssetId(asset.id)}><span className="asset-icon">{asset.kind === 'audio' ? <Volume2 size={16}/> : <Film size={16}/>}</span>
                <span className="asset-info"><strong>{asset.name}</strong><small title={match?.text}>
                  {match ? `${timecode(match.start)} · ${match.text}` : `${timecode(asset.duration)}${asset.transcript.length ? ' · 有台词' : ''}`}
                </small></span></button>
              <button className="icon-btn" title={asset.kind === 'audio' && !duration ? '先将画面加入时间线' : '添加到时间线'} disabled={Boolean(busy) || (asset.kind === 'audio' && !duration)}
                onClick={() => appendClip(asset)}><Plus size={16}/></button>
            </div>)}
          </div>
          {selectedAsset && <div className="asset-tools">
            <button className="btn" title="导入该素材的 SRT 或 VTT" disabled={Boolean(busy)} onClick={() => subtitles(false)}><Captions size={14}/> 字幕</button>
            <button className="btn" title="本地转录该素材" disabled={Boolean(busy) || !selectedAsset.hasAudio} onClick={() => subtitles(true)}><Mic size={14}/> 转录</button>
            <button className="btn" disabled={Boolean(busy) || selectedAsset.kind === 'audio'} onClick={scanFaces}>识别人脸</button>
            <button className="btn" disabled={Boolean(busy) || !selectedAsset.hasAudio} onClick={scanSpeakers}>区分说话人</button>
            <button className="icon-btn" title="重新链接原视频" disabled={Boolean(busy)} onClick={relink}><Link size={15}/></button>
          </div>}
        </section>
        <Inspector project={project} selection={selection} busy={Boolean(busy)} command={command} trackFace={trackFace}
          beatCuts={beatCuts} separateStems={separateStems} openRepairFrame={openRepairFrame} processClip={processClip}
          aspect={(aspect) => { if (!active.current) commit({ ...project, aspect }) }}/>
      </aside>

      <div className="center">
        <Preview project={project} time={time} playing={playing} seek={seek} setPlaying={setPlaying} knownProxies={proxies} proxy={proxy}
          showFaces={showFaces} onDraw={drawing && canDraw ? placeDrawing : undefined}/>
        <div className="stage-tools">
          {project.assets.some((asset) => asset.faces?.boxes.length) && <button className="btn" aria-pressed={showFaces}
            onClick={() => setShowFaces(!showFaces)}>人脸框</button>}
          <button className="btn" disabled={Boolean(busy) || !duration} onClick={placeEffect}><Sparkles size={14}/> 花字</button>
          <button className="btn" disabled={!canDraw} onClick={placeAnimation}>代码动画</button>
          <button className="btn" disabled={!canDraw} aria-pressed={drawing && canDraw} title="在预览上拖动画线"
            onClick={() => { setPlaying(false); setDrawing(!drawing) }}><Pencil size={14}/> 自由画</button>
          <button className="btn" disabled={Boolean(busy) || !duration}
            onClick={() => command('add_sound', { start: effectStart(), preset: 'ding', volume: 0.55 })}><Volume2 size={15}/> 音效</button>
          <button className="btn" disabled={Boolean(busy) || !duration} onClick={() => {
            setPlaying(false)
            setReview({ issues: reviewProject(project), message: layoutHelp })
          }}><ClipboardCheck size={14}/> 质量检查</button>
          <button className="btn" title="分析选中片段的镜头、黑场与静止画面" disabled={Boolean(busy) || !clip}
            onClick={analyze}><Film size={14}/> 镜头检测</button>
          <span className="stage-spacer"/>
          <span>{project.clips.length} 个片段</span>
        </div>
      </div>

      <section className="assistant" aria-label="AI 剪辑助手">
        <header className="panel-bar"><span><Sparkles size={16}/> AI 剪辑</span><button className="ai-state" title="配置模型" disabled={Boolean(busy)} onClick={() => setShowSettings(true)}>
          <i className={configured ? 'online' : ''}/>{configured ? '已配置' : '配置模型'}
        </button></header>
        <div className="messages">
          {!chat.length && <div className="chat-empty">
            <div className="assistant-icon"><Sparkles size={23} strokeWidth={1.6}/></div>
            <h2>想怎么剪？</h2>
            <p>选中一段视频，用文字告诉 AI 要怎么改。</p>
            <div className="prompt-suggestions">
              {['给选中的片段加一个弹出的花字', '读一下台词，找个地方加综艺音效', '把选中的这段视频调成 1.25 倍速'].map((value) =>
                <button key={value} onClick={() => setPrompt(value)}>{value}</button>)}
            </div>
          </div>}
          {chat.map((message, index) => <div key={index} className={`message message-${message.role}`}>{message.content}</div>)}
          {busy === 'ai' && <div className="ai-progress"><span className="status-dot"/>{jobStatus}</div>}
          <div ref={bottom}/>
        </div>
        {selection && <div className="context-strip"><span className="status-dot"/>当前选中{selection.track === 'video' ? '视频片段' : selection.track === 'effects' ? '包装图层' : '音效'}</div>}
        <form className="composer" onSubmit={submit}>
          <textarea value={prompt} maxLength={8000} onChange={(e) => setPrompt(e.target.value)} placeholder="描述你想要的剪辑效果…"
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit() } }}/>
          {canSendVideo && clip && <label className="video-attachment">
            <input type="checkbox" checked={attachVideo === clip.id} disabled={Boolean(busy)}
              onChange={(e) => setAttachVideo(e.target.checked ? clip.id : undefined)}/>
            发给 Gemini：选中片段前 20 秒（含原声）
          </label>}
          <div className="composer-footer"><span>Enter 发送</span>{busy === 'ai'
            ? <button type="button" className="submit-btn" title="停止 AI 任务" onClick={() => {
              playCue('stop')
              void api.cancel('ai')
            }}><Square size={15}/></button>
            : <button className="submit-btn" title="发送" disabled={!prompt.trim() || Boolean(busy)}><Send size={15}/></button>}</div>
        </form>
      </section>
    </div>

    <Timeline project={project} selection={selection} time={time} busy={Boolean(busy)} seek={(next) => { setPlaying(false); seek(next) }}
      select={setSelection} toggleLock={toggleLock} split={split} remove={remove} move={place}/>

    <footer className="statusbar">
      <span><i className={busy ? 'working' : ''}/>{jobStatus || (dirty ? '未保存' : (filename || '本地工程'))}</span>
      {(busy === 'export' || busy === 'transcribe' || busy === 'inspect') && <button className="stop-link" onClick={() => void api.cancel(busy)}>停止任务</button>}
      <span className="foot-right">Windows 桌面版 · v{version}</span>
    </footer>
    {notice && <div role={notice.error ? 'alert' : 'status'} className={`toast ${notice.error ? 'error' : ''}`}>{notice.error ? <CircleAlert size={17}/> : <Check size={17}/>}<span>{notice.text}</span></div>}
    {review && <QualityReview issues={review.issues} message={review.message} error={review.error} analysis={Boolean(review.scene)} onClose={() => setReview(null)}
      quality={review.scene ? undefined : {
        reference: project.proofreadingReference ?? '', configured, busy: busy === 'inspect' ? jobStatus : '',
        run: runReview, saveReference: saveReviewReference, cancel: () => void api.cancel('inspect'),
        canApply: ({ action }) => !project.locked.includes(action?.name === 'edit_effect' ? 'effects'
          : action?.name === 'edit_sound' ? 'sound' : 'captions'),
        apply: ({ action, ...issue }) => {
          if (action && command(action.name, action.input)) {
            setReview({ ...review, issues: review.issues.filter((target) => target.action !== action) })
            seek(issue.time)
          }
        },
      }}
      onSplit={review.scene && review.scene.cuts.length > 0 && !project.locked.includes('video') ? () => {
        const { id, cuts } = review.scene!
        command('split_clip_at_scenes', { id, times: cuts })
        setReview(null)
      } : undefined} onLocate={(issue) => {
      seek(issue.time)
      if (issue.effectId) setSelection({ track: 'effects', id: issue.effectId })
      else if (issue.soundId) setSelection({ track: 'sound', id: issue.soundId })
      else setSelection(issue.clipId ? { track: 'video', id: issue.clipId } : null)
      setReview(null)
    }}/>}
    {showRecords && <AssetRecords project={project} asset={selectedAsset}
      sourceTime={(() => {
        const current = clipAt(project, time)
        return current && current.assetId === assetId ? current.from + (time - current.start) * current.speed : undefined
      })()} onClose={() => setShowRecords(false)} onSave={(next) => { commit(next); setShowRecords(false) }}
      onLocate={(source) => {
        const match = clipLayout(project).find((item) => item.assetId === assetId && source >= item.from && source <= item.to)
        if (match) seek(match.start + (source - match.from) / match.speed)
        else setNotice({ text: '该时间点尚未放入时间线' })
      }}/>}
    {showOnline && <OnlineLibrary api={api} onClose={() => setShowOnline(false)} onImport={(asset) => {
      commit({ ...project, assets: [...project.assets, asset] })
      setAssetId(asset.id)
    }}/>}
    {showMusic && <MusicSearch api={api} project={project} selected={assetId} onClose={() => setShowMusic(false)}
      onSelect={(id) => { setAssetId(id); setAssetQuery(''); setShowMusic(false) }}/>}
    {generationPage && <Generation api={api} initialPage={generationPage} onClose={() => setGenerationPage(null)} onImport={(asset) => {
      commit({ ...project, assets: [...project.assets, asset] }); setAssetId(asset.id); setAssetQuery('')
    }}/>}
    {showSettings && <Settings api={api} onClose={() => setShowSettings(false)} onOpenGeneration={() => {
      setShowSettings(false); setPlaying(false); setGenerationPage('connection')
    }} onSaved={() => {
      setShowSettings(false); refreshSettings(); setNotice({ text: '设置已保存' })
    }}/>}
  </main>
}

createRoot(document.getElementById('root')!).render(<App/>)
