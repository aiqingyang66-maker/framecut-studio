import { processLabels,processModes,type ProcessMode } from '../shared/bridge'
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { createRoot } from 'react-dom/client'
import {
  ArrowDownToLine, Captions, Check, ChevronDown, CircleAlert, Clapperboard, FilePlus2, Film, FolderOpen,
  Link, Mic, Plus, Redo2, Save, Send, Settings2, Sparkles, Square, Undo2, Volume2,
} from 'lucide-react'
import type { Bridge, Selection } from '../shared/bridge'
import {
  layerTracks,isLayerTrack,type LayerTrack,transitions, looks, applyCommand, clamp, clipAt, clipLayout, frame, fps, freshProject, projectDuration, readProject,
  type Asset, type CommandName, type Project, type Track,
} from '../shared/project'
import {projectTools,readCapability} from '../shared/project-capabilities'
import { CapabilityLab } from './CapabilityLab'
import {attachCapabilityResult} from '../shared/project'
import { Inspector } from './Inspector'
import { Preview } from './Preview'
import { Settings } from './Settings'
import { Timeline } from './Timeline'
import { timecode } from './format'
import './style.css'

declare global { interface Window { framecut: Bridge } }
const api = window.framecut
type History = { present: Project; past: Project[]; future: Project[] }
type Chat = { role: 'user' | 'assistant' | 'error'; content: string }
type Busy = 'derive' | 'ai' | 'export' | 'transcribe' | 'file'
const initial = freshProject()
const prettyError = (error: unknown) => (error instanceof Error ? error.message : String(error))
  .replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '')

function App() {
  const [history, setHistory] = useState<History>({ present: initial, past: [], future: [] })
  const project = history.present
  const [tab,setTab]=useState('AI 助手')
  const [refs,setRefs]=useState<{name:string,url:string}[]>([])
  const [spelling,setSpelling]=useState(''),[canonical,setCanonical]=useState('')
  const [info,setInfo]=useState('')
  const [saved, setSaved] = useState<Project>(initial)
  const [filename, setFilename] = useState('')
  const [assetId, setAssetId] = useState<string>()
  const [selection, setSelection] = useState<Selection | null>(null)
  const [time, setTime] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [busy, setBusy] = useState<Busy | null>(null)
  const active = useRef<Busy | null>(null)
  const [jobStatus, setJobStatus] = useState('')
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null)
  const [showSettings, setShowSettings] = useState(false)
  const [configured, setConfigured] = useState(false)
  const [prompt, setPrompt] = useState('')
  const [chat, setChat] = useState<Chat[]>([])
  const [proxies, setProxies] = useState<Record<string, number>>({})
  const bottom = useRef<HTMLDivElement>(null)
  const seekPosition = useRef(0)
  const duration = projectDuration(project)
  const dirty = saved !== project
  const selectedAsset = project.assets.find((asset) => asset.id === assetId)
  const clip = selection?.track === 'video' && project.clips.some((item) => item.id === selection.id) ? selection : null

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
    setConfigured(Boolean(settings.apiBase && settings.model))
  }).catch(() => setConfigured(false))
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
    setChat([]); setRefs([]);setSpelling('');setCanonical('');setTab('AI 助手')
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
      if (file) setNotice({ text: `已导出 ${file}` })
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
  const appendLayer=(asset:Asset,track:LayerTrack)=>{
    if(active.current)return
    try{
      const next=applyCommand(project,'insert_layer',{assetId:asset.id,track,start:frame(time)})
      commit(next);setSelection({track,id:next.layers!.at(-1)!.id})
    }catch(error){fail(error)}
  }
  const appendClip = (asset: Asset) => {
    if (active.current) return
    try {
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
      const replace = (item: Project) => ({ ...item, assets: item.assets.map((old) => old.id === asset.id
        ? { ...old, name: asset.name, path: asset.path, hasAudio: asset.hasAudio }
        : old) })
      setHistory((old) => ({ present: replace(old.present), past: old.past.map(replace), future: old.future.map(replace) }))
      setProxies((old) => ({ ...old, [asset.id]: 0 }))
      setNotice({ text: '素材已重新链接' })
    })
  }
  const proxy = (id: string) => void run('file', '正在生成兼容预览…', async () => {
    await api.proxy(id)
    setProxies((old) => ({ ...old, [id]: Date.now() }))
  })
  const derive = (mode:ProcessMode) => {
    if(!selectedAsset)return
    const source=selectedAsset
    void run('derive','正在'+processLabels[mode]+'…',async()=>{
      const asset=await api.derive(source.id,mode)
      asset.transcript=source.transcript.filter(c=>c.end<=asset.duration)
      commit({...project,assets:[...project.assets,asset]});setAssetId(asset.id)
      setNotice({text:'处理结果已加入素材库，原片未改动'})
    })
  }
  const subtitles = (transcribe: boolean) => {
    if (!selectedAsset) return
    const asset = selectedAsset
    void run(transcribe ? 'transcribe' : 'file', transcribe ? '本地语音转录中…' : '正在读入字幕…', async () => {
      const lines = await (transcribe ? api.transcribe(asset.id) : api.importSubtitles())
      if (!lines) return
      const valid = lines.filter((line) => line.start < asset.duration).map((line) => ({ ...line, end: Math.min(line.end, asset.duration) }))
      if (!valid.length) throw new Error('字幕时间超出所选素材范围')
      commit(readProject({
        ...project,
        assets: project.assets.map((item) => item.id === asset.id ? { ...item, transcript: valid } : item),
        captions: project.captions || !project.locked.includes('captions'),
      }))
      setNotice({ text: `已载入 ${valid.length} 段台词` })
    })
  }
  const split = () => {
    if(selection && isLayerTrack(selection.track)){command('split_layer',{id:selection.id,time});return}
    const target = clip ?? clipAt(project, time)
    if (target) command('split_clip', { id: target.id, time })
  }
  const remove = () => {
    if (!selection) return
    const names = { v2:'delete_layer',v3:'delete_layer',a1:'delete_layer',a2:'delete_layer',video: 'delete_clip', effects: 'delete_effect', sound: 'delete_sound' } as const
    command(names[selection.track], { id: selection.id })
    if (!project.locked.includes(selection.track)) setSelection(null)
  }
  const toggleLock = (track: Track) => {
    if (active.current) return
    commit({ ...project, locked: project.locked.includes(track) ? project.locked.filter((item) => item !== track) : [...project.locked, track] })
  }
  const place = (target: Selection, seconds: number) => {
    if(isLayerTrack(target.track)){const l=project.layers?.find(l=>l.id===target.id);if(l)command('edit_layer',{id:l.id,start:Math.max(0,frame(l.start+seconds))});return}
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
  function submit(event?: FormEvent) {
    event?.preventDefault()
    if (active.current || !prompt.trim()) return
    if (!configured) { setShowSettings(true); return }
    const text = prompt.trim()
    setPlaying(false)
    setPrompt('')
    setChat((old) => [...old, { role: 'user', content: text }])
    const recent = chat.flatMap(({ role, content }) => role === 'error' ? [] : [{ role, content: content.slice(0, 8000) }]).slice(-8)
    void run('ai', '正在发起 AI 任务…', async () => {
      const result = await api.chat(project, { prompt: text, history: recent, selection, time })
      if (result.edits) commit(result.project)
      setChat((old) => [...old, { role: 'assistant', content: result.reply }])
    }, (error) => setChat((old) => [...old, { role: 'error', content: prettyError(error) }]))
  }

  useEffect(() => {
    const listener = (event: KeyboardEvent) => {
      if (showSettings || document.activeElement?.matches('input,textarea,select,[contenteditable]')) return
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') { event.preventDefault(); save(event.shiftKey) }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') { event.preventDefault(); historyStep(event.shiftKey) }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'y') { event.preventDefault(); historyStep(true) }
      if (event.code === 'Space' && duration && !document.activeElement?.matches('button')) {
        event.preventDefault(); setPlaying((value) => !value)
      }
      if (event.key === 'Delete') remove()
    }
    window.addEventListener('keydown', listener)
    return () => window.removeEventListener('keydown', listener)
  })

  const tabs=['AI 助手','素材','参考','转场','滤镜','能力']
  async function addRef(file?:File){
    if(!file)return
    if(!['image/png','image/jpeg','image/webp'].includes(file.type)||file.size>8*1024*1024||refs.length>=6){setNotice({text:'最多 6 张 PNG/JPEG/WebP，每张不超过 8 MB',error:true});return}
    const reader=new FileReader();reader.onload=()=>setRefs(old=>[...old,{name:file.name,url:String(reader.result)}].slice(0,6));reader.readAsDataURL(file)
  }
  return <main className="app">
    <header className="topbar">
      <div className="brand"><div className="brand-mark"><Clapperboard size={19}/></div><span>FrameCut <b>Studio</b></span></div>
      <button className="icon-btn" title="工程菜单" onClick={()=>setInfo("工程菜单")}>☰</button>
      <input className="project-title" aria-label="工程名称" key={project.title} defaultValue={project.title}
        maxLength={120} disabled={Boolean(busy)} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }}
        onBlur={(e) => {
          const value = e.currentTarget.value.trim()
          if (value && value !== project.title && !active.current) commit({ ...project, title: value })
          else e.currentTarget.value = project.title
        }}/>
      {dirty && <i className="dirty-dot" title="未保存"/>}
      <button className="icon-btn" title="新工程" disabled={!!busy} onClick={newProject}>＋</button><div className="top-spacer"/>
      <div className="file-actions">
        <button className="icon-btn" title="撤销（Ctrl+Z）" disabled={Boolean(busy) || !history.past.length} onClick={() => historyStep(false)}><Undo2 size={17}/></button>
        <button className="icon-btn" title="重做（Ctrl+Y）" disabled={Boolean(busy) || !history.future.length} onClick={() => historyStep(true)}><Redo2 size={17}/></button>
        <span className="tool-divider"/>
        {['历史','版本','报告','任务'].map(n=><button className="header-chip" key={n} onClick={()=>setInfo(n)}>{n}{n==='历史'?' '+history.past.length:n==='任务'?' '+Number(!!busy):''}</button>)}
        <button className="account-pill" onClick={()=>setShowSettings(true)}>◉　本地工作区</button>
        <button className="header-chip" title="使用帮助" onClick={()=>setInfo('使用帮助')}>?</button>
        <button className="icon-btn" title="设置" disabled={Boolean(busy)} onClick={() => setShowSettings(true)}><Settings2 size={17}/></button>
      </div>
      <button className="btn primary export-btn" disabled={Boolean(busy) || !duration} onClick={()=>setInfo('导出设置')}><ArrowDownToLine size={16}/> 导出</button>
    </header>

    <div className="workspace">
      <aside className="left-rail"><nav className="rail-tabs" aria-label="素材与助手">{tabs.map(n=><button aria-pressed={tab===n} className={tab===n?'active':''} key={n} onClick={()=>setTab(n)}>{n}{n==='素材'?' '+project.assets.length:n==='参考'?' '+refs.length:''}</button>)}</nav>
        {tab==='AI 助手' &&       <section className="assistant" aria-label="AI 剪辑助手">
        <div className="messages">
          {!chat.length && <div className="chat-empty">
            <small>FrameCut AI</small><p>你好，我是 FrameCut 的 AI 助手。</p><p>可以直接描述你想怎么剪。选中图层或片段后，我会优先处理选中的部分。</p>
          </div>}
          {chat.map((message, index) => <div key={index} className={`message message-${message.role}`}>{message.content}</div>)}
          {busy === 'ai' && <div className="ai-progress"><span className="status-dot"/>{jobStatus}</div>}
          <div ref={bottom}/>
        </div>
        {selection && <div className="context-strip"><span className="status-dot"/>当前选中{selection.track === 'video' ? '视频片段' : selection.track === 'effects' ? '包装图层' : '音效'}</div>}
        <form className="composer" onSubmit={submit}>
          <textarea value={prompt} maxLength={8000} onChange={(e) => setPrompt(e.target.value)} placeholder="描述你想要的剪辑效果…"
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit() } }}/>
          <div className="composer-footer"><button type="button" className="btn" disabled={!!busy} onClick={importVideo}>↑ 上传素材</button>{busy === 'ai'
            ? <button type="button" className="submit-btn" title="停止 AI 任务" onClick={() => void api.cancel('ai')}><Square size={15}/></button>
            : <button className="submit-btn" title="发送" disabled={!prompt.trim() || Boolean(busy)}>发送</button>}</div>
        </form>
      </section>}
        {tab==='素材' &&         <section className="media-library" aria-label="素材库">
          <header className="panel-bar"><span><Film size={15}/> 素材库</span><ChevronDown size={14}/></header>
          <div className="media-tools"><button className="btn import-btn" disabled={Boolean(busy)} onClick={importVideo}><Plus size={16}/> 导入视频 / 音频</button></div>
          <div className="assets">
            {!project.assets.length && <p className="library-empty">导入视频后，点素材旁的加号放入时间线。</p>}
            {project.assets.map((asset) => <div key={asset.id} className={`asset ${asset.id === assetId ? 'active' : ''}`}>
              <button className="asset-select" title={asset.name} onClick={() => setAssetId(asset.id)}><span className="asset-icon"><Film size={16}/></span>
                <span className="asset-info"><strong>{asset.name}</strong><small>{timecode(asset.duration)}{asset.transcript.length > 0 && ' · 有台词'}</small></span></button>
              <button className="icon-btn" title="添加到时间线" disabled={Boolean(busy)} onClick={() => asset.kind==='audio'?appendLayer(asset,'a1'):appendClip(asset)}><Plus size={16}/></button>
            </div>)}
          </div>
          {selectedAsset && <div className="asset-tools">
            {layerTracks.map(t=><button className="btn" key={t} disabled={!!busy||project.locked.includes(t)||(t.startsWith('v')?selectedAsset.kind==='audio':!selectedAsset.hasAudio)} onClick={()=>appendLayer(selectedAsset,t)}>＋{t.toUpperCase()}</button>)}
            <button className="btn" title="导入该素材的 SRT 或 VTT" disabled={Boolean(busy)} onClick={() => subtitles(false)}><Captions size={14}/> 字幕</button>
            <button className="btn" title="本地转录该素材" disabled={Boolean(busy)} onClick={() => subtitles(true)}><Mic size={14}/> 转录</button>
            <select aria-label="本地素材处理" title="生成新素材，不修改原片" value="" disabled={Boolean(busy)} onChange={e=>derive(e.target.value as ProcessMode)}>
              <option value="" disabled>处理素材…</option>{processModes.map(m=><option key={m} value={m} disabled={!selectedAsset.hasAudio && ['normalize','denoise','voice'].includes(m)}>{processLabels[m]}</option>)}</select>
            <button className="icon-btn" title="重新链接原视频" disabled={Boolean(busy)} onClick={relink}><Link size={15}/></button>
          </div>}
        </section>}
        {tab==='能力'&&<CapabilityLab api={api} assets={project.assets} artifacts={project.artifacts} selected={assetId} busy={!!busy} settings={()=>setShowSettings(true)} ask={s=>{setTab('AI 助手');setPrompt(s)}} apply={async q=>{
          if(active.current)throw Error('任务运行中')
          if(!q.external&&projectTools[q.id])return readCapability(project,q)
          if(q.id==='cap01'&&project.locked.includes('captions'))throw Error('字幕轨已锁定')
          active.current='derive';setBusy('derive');setJobStatus('正在执行媒体能力…')
          try{const r=await api.capRun(q);const next=attachCapabilityResult(project,r);if(next!==project)commit(next);if(r.asset)setAssetId(r.asset.id);return r}
          finally{active.current=null;setBusy(null);setJobStatus('')}
        }}/>}
        {tab==='参考' && <div className="rail-content"><label className="ref-add">＋ 添加美术包装参考<input type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={e=>void addRef(e.target.files?.[0])}/></label><p>本次会话的参考图板，不会上传给模型或写入工程。</p>{refs.map((r,i)=><article key={i}><img src={r.url} alt={r.name}/><button className="btn" onClick={()=>setRefs(refs.filter((_,j)=>j!==i))}>移除 {r.name}</button></article>)}</div>}
        {tab==='转场' && <div className="rail-content"><h3>片段转场</h3><p>选中后一个片段设置入场。前一片段淡出，后一片段淡入；保留原有剪辑时长。</p>{Object.entries(transitions).map(([id,label])=><button className="btn" aria-pressed={(project.clips.find(c=>c.id===clip?.id)?.transition??'cut')===id} key={id} disabled={!clip||!!busy||project.locked.includes('video')} onClick={()=>clip&&command('edit_clip',{id:clip.id,transition:id})}>{label}</button>)}</div>}
        {tab==='滤镜' && <div className="rail-content"><h3>调色滤镜</h3><p>选中时间线中的视频片段以应用。</p>{Object.entries(looks).map(([id,[name]])=><button className="btn" disabled={!clip||!!busy||project.locked.includes('video')} key={id} onClick={()=>clip&&command('edit_clip',{id:clip.id,look:id})}>{name}</button>)}</div>}


      </aside>

      <div className="center">
        <Preview project={project} time={time} playing={playing} seek={seek} setPlaying={setPlaying} knownProxies={proxies} proxy={proxy}/>
        <div className="stage-tools">
          <button className="btn" disabled={Boolean(busy) || !duration} onClick={placeEffect}><Sparkles size={14}/> 花字</button>
          <button className="btn" disabled={Boolean(busy) || !duration}
            onClick={() => command('add_sound', { start: effectStart(), preset: 'ding', volume: 0.55 })}><Volume2 size={15}/> 音效</button>
          <span className="stage-spacer"/>
          <span>{project.clips.length} 个片段</span>
        </div>

      </div>


      <aside className="project-rail"><h3>工程</h3><div className="project-summary"><strong>{project.title}</strong><p>时长 {timecode(duration)} · {project.effects.length} 个画面图层 · {project.sounds.length} 个音效</p><button className="btn" disabled={!selectedAsset||!!busy} onClick={()=>subtitles(true)}>重新识别台词</button></div><fieldset className="project-glossary" disabled={!!busy||project.locked.includes('captions')}><legend>人名 / 节目名校对</legend>
        {(project.glossary??[]).map(r=><button key={r.from} className="btn" title="移除这条规则" onClick={()=>command('glossary_rule',{from:r.from,to:''})}>{r.from} → {r.to} ×</button>)}
        <input aria-label="台词原写法" value={spelling} maxLength={60} onChange={e=>setSpelling(e.target.value)} placeholder="台词原写法"/>
        <input aria-label="正确专名" value={canonical} maxLength={60} onChange={e=>setCanonical(e.target.value)} placeholder="正确专名"/>
        <button className="btn" disabled={!spelling.trim()||!canonical.trim()||(project.glossary?.length??0)>=100} onClick={()=>{command('glossary_rule',{from:spelling,to:canonical});setSpelling('');setCanonical('')}}>添加规则</button>
        <button className="btn" disabled={!project.glossary?.length||!project.assets.some(a=>a.transcript.length)} title="修改工程内所有素材的转录，可撤销" onClick={()=>command('apply_glossary',{})}>校对全部台词</button></fieldset>        <Inspector project={project} selection={selection} busy={Boolean(busy)} command={command}
          aspect={(aspect) => { if (!active.current) commit({ ...project, aspect }) }}/></aside>
    </div>

    <div className="full-timeline">        <Timeline project={project} selection={selection} time={time} busy={Boolean(busy)} seek={(next) => { setPlaying(false); seek(next) }}
          select={setSelection} toggleLock={toggleLock} split={split} remove={remove} move={place}/></div>
    <footer className="statusbar">
      <span><i className={busy ? 'working' : ''}/>{jobStatus || (dirty ? '未保存' : (filename || '本地工程'))}</span>
      {(busy === 'export' || busy === 'transcribe' || busy === 'derive') && <button className="stop-link" onClick={() => void api.cancel(busy)}>停止任务</button>}
      <span className="foot-right">Windows 桌面版 · v0.1.0</span>
    </footer>
    {info && <div className="modal-backdrop" onClick={()=>setInfo('')}><section role="dialog" aria-label={info} className="quick-panel" onClick={e=>e.stopPropagation()}><header><strong>{info}</strong><button className="icon-btn" onClick={()=>setInfo('')}>×</button></header>
      {info==='导出设置'?<div className="delivery"><label>输出分辨率<select aria-label="输出分辨率" value={project.delivery?.height??720} onChange={e=>commit({...project,delivery:{rate:project.delivery?.rate??30,height:Number(e.target.value) as 720|1080|2160}})}>{[720,1080,2160].map(n=><option key={n} value={n}>{n}p</option>)}</select></label><label>输出帧率<select aria-label="输出帧率" value={project.delivery?.rate??30} onChange={e=>commit({...project,delivery:{height:project.delivery?.height??720,rate:Number(e.target.value) as 24|25|30|50|60}})}>{[24,25,30,50,60].map(n=><option key={n}>{n}</option>)}</select></label><button className="btn primary" onClick={()=>{setInfo('');exportFile()}}>开始导出</button></div>:info==='工程菜单'?<div>{[['新建',newProject],['打开',open],['保存',()=>save()],['另存为',()=>save(true)]].map(([n,fn])=><button key={String(n)} disabled={!!busy} className="btn" onClick={()=>{setInfo('');(fn as ()=>void)()}}>{String(n)}</button>)}</div>:<p>{info==='历史'?'可撤销 '+history.past.length+' 步，可重做 '+history.future.length+' 步。':info==='版本'?'FrameCut Studio · v0.1.0':info==='任务'?jobStatus||'当前没有运行中的任务。':info==='报告'?`工程包含 ${project.assets.length} 个素材、${project.clips.length} 个视频片段；时长 ${timecode(duration)}。`:'从素材标签导入视频，再点击加号放入时间线。选中片段可编辑属性或让 AI 协助。'}</p>}</section></div>}
    {notice && <div role={notice.error ? 'alert' : 'status'} className={`toast ${notice.error ? 'error' : ''}`}>{notice.error ? <CircleAlert size={17}/> : <Check size={17}/>}<span>{notice.text}</span></div>}
    {showSettings && <Settings api={api} onClose={() => setShowSettings(false)} onSaved={() => {
      setShowSettings(false); refreshSettings(); setNotice({ text: '设置已保存' })
    }}/>}
  </main>
}

createRoot(document.getElementById('root')!).render(<App/>)
