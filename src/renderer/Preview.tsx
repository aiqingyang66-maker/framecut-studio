import { zoomAt, looks } from '../shared/project'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Clapperboard, Maximize, Pause, Play, SkipBack, SkipForward, Video } from 'lucide-react'
import { canvasSize, clipAt, clamp, cueLength, fps, projectDuration, timelineTranscript, type Project } from '../shared/project'
import { overlaySvg } from '../shared/overlay'
import { timecode } from './format'

function LayerPlayer({layer,time,playing}:{layer:import('../shared/project').Layer;time:number;playing:boolean}){
  const ref=useRef<HTMLVideoElement>(null),pos=layer.from+time-layer.start
  const sync=()=>{const el=ref.current;if(!el||!el.readyState)return
    el.volume=layer.volume;if(Math.abs(el.currentTime-pos)>(playing?.15:.014))el.currentTime=Math.max(0,pos)
    if(playing&&el.paused)void el.play().catch(()=>{});else if(!playing&&!el.paused)el.pause()
  }
  useEffect(sync,[time,playing,layer])
  return <video ref={ref} playsInline preload="auto" onLoadedMetadata={sync} onCanPlay={sync} src={`framecut-media://asset/${layer.assetId}`} style={layer.track.startsWith('a')?{display:'none'}:{
    left:Math.min(layer.x,1-layer.scale)*100+'%',top:Math.min(layer.y,1-layer.scale)*100+'%',width:layer.scale*100+'%',height:layer.scale*100+'%',background:'black'}}/>
}

export function Preview(props: {
  project: Project; time: number; playing: boolean; seek: (time: number) => void;
  setPlaying: (playing: boolean) => void; knownProxies: Record<string, number>; proxy: (id: string) => void;
}) {
  const { project, time, playing, seek, setPlaying } = props
  const video = useRef<HTMLVideoElement>(null)
  const screen = useRef<HTMLDivElement>(null)
  const players = useRef(new Map<string, HTMLAudioElement>())
  const previous = useRef(time)
  const [failed, setFailed] = useState('')
  const duration = projectDuration(project)
  const captions = useMemo(() => timelineTranscript(project), [project])
  const frameTime = Math.floor((time + 1e-7) * fps) / fps
  const current = clipAt(project, Math.min(frameTime, Math.max(0, duration - 1 / fps)))
  const asset = project.assets.find((item) => item.id === current?.assetId)
  const revision = asset && props.knownProxies[asset.id]
  const src = asset && `framecut-media://${revision ? 'proxy' : 'asset'}/${asset.id}?rev=${revision ?? 0}`
  const sourceTime = current ? clamp(current.from + (time - current.start) * current.speed, current.from, current.to - 0.001) : 0
  const activeFailure = src && failed === src

  const ensureFrame = () => {
    const element = video.current
    if (!element || !current || !element.readyState) return
    element.playbackRate = current.speed
    element.volume = current.volume
    if (Math.abs(element.currentTime - sourceTime) > (playing ? 0.16 : 0.014)) element.currentTime = sourceTime
    if (playing && element.paused) void element.play().catch(() => {})
    if (!playing && !element.paused) element.pause()
  }
  useEffect(ensureFrame, [src, sourceTime, current?.speed, current?.volume, playing])

  useEffect(() => {
    for (const [key, element] of players.current) {
      const cue = project.sounds.find((item) => item.id === key)
      if (!playing || !cue || time < cue.start || time >= cue.start + cueLength[cue.preset]) {
        element.pause()
        players.current.delete(key)
      }
    }
    if (playing) {
      for (const cue of project.sounds) {
        if (players.current.has(cue.id) || time < cue.start || time >= cue.start + cueLength[cue.preset]) continue
        const element = new Audio(`framecut-media://cue/${cue.preset}`)
        element.volume = cue.volume
        element.currentTime = Math.max(0, time - cue.start)
        players.current.set(cue.id, element)
        void element.play().catch(() => {})
      }
      if (Math.abs(time - previous.current) > 0.25) {
        for (const [key, element] of players.current) {
          const cue = project.sounds.find((item) => item.id === key)!
          element.currentTime = Math.max(0, time - cue.start)
        }
      }
    }
    previous.current = time
  }, [project.sounds, playing, time])
  useEffect(() => () => { for (const element of players.current.values()) element.pause() }, [])

  const { width, height } = canvasSize(project)
  return <section className="viewer" aria-label="视频预览">
    <header className="panel-bar"><span><Video size={15}/> 成片预览</span><span className="monitor-format">{project.aspect} · {fps} FPS</span></header>
    <div className="preview-area">
      <div className={`screen ${width < height ? 'portrait' : ''}`} ref={screen} style={{ '--ratio': width / height } as React.CSSProperties}>
        {src && <video style={{filter:looks[current?.look ?? 'original'][1],transform:current?`scale(${zoomAt(current,Math.round((frameTime-current.start)*fps))})`:undefined}} src={src} key={src} ref={video} playsInline preload="auto"
          onLoadedMetadata={ensureFrame} onCanPlay={ensureFrame} onError={() => setFailed(src)}/>}
        {(project.layers??[]).filter(l=>time>=l.start&&time<l.start+l.to-l.from).sort((a,b)=>a.track.localeCompare(b.track)).map(l=><LayerPlayer key={l.id} layer={l} time={time} playing={playing}/>)}
        {duration>0 && <div className="preview-overlay" aria-hidden="true" dangerouslySetInnerHTML={{ __html: overlaySvg(project, captions, frameTime) }}/>}
        {!duration && <div className="empty-screen"><div className="empty-icon"><Clapperboard size={30} strokeWidth={1.5}/></div>
          <strong>从一段视频开始</strong><span>导入素材并加入时间线</span></div>}
        {activeFailure && asset && <div className="empty-screen"><strong>当前素材无法预览</strong><button className="btn" onClick={() => props.proxy(asset.id)}>生成兼容预览</button></div>}
      </div>
    </div>
    <div className="transport">
      <div className="transport-time"><strong>{timecode(time)}</strong><span> / {timecode(duration)}</span></div>
      <div className="play-buttons">
        <button className="icon-btn" title="跳到开头" onClick={() => seek(0)}><SkipBack size={16}/></button>
        <button className="play-btn" title={playing ? '暂停' : '播放'} disabled={!duration} onClick={() => setPlaying(!playing)}>{playing ? <Pause size={17} fill="currentColor"/> : <Play size={17} fill="currentColor"/>}</button>
        <button className="icon-btn" title="跳到结尾" onClick={() => seek(duration)}><SkipForward size={16}/></button>
      </div>
      <button className="icon-btn fullscreen" title="全屏预览" onClick={() => {
        if (document.fullscreenElement) void document.exitFullscreen()
        else void screen.current?.requestFullscreen()
      }}><Maximize size={15}/></button>
    </div>
  </section>
}
