import { useEffect, useMemo, useRef, useState } from 'react'
import { Clapperboard, Maximize, Pause, Play, Video } from 'lucide-react'
import { canvasSize, clipLayout, clipCamera, clamp, cueDuration, fps, projectDuration, timelineTranscript, type DrawPoint, type Project } from '../shared/project'
import { clipFades } from '../shared/media-edit'
import { overlaySvg } from '../shared/overlay'
import { faceBoxesAt } from '../shared/perception'
import { timecode } from './format'
import { DrawingSurface } from './DrawingSurface'
import { EdigentIcon } from './EdigentIcon'

export function Preview(props: {
  project: Project; time: number; playing: boolean; seek: (time: number) => void;
  setPlaying: (playing: boolean) => void; knownProxies: Record<string, number>; proxy: (id: string) => void;
  onDraw?: (points: DrawPoint[]) => void;
  showFaces?: boolean;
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
  const clips = useMemo(() => clipLayout(project), [project])
  const positionedTime = Math.min(frameTime, Math.max(0, duration - 1 / fps))
  const index = clips.findIndex((clip) => positionedTime >= clip.start && positionedTime < clip.end)
  const current = clips[index]
  const fades = current ? clipFades(clips, index, fps) : undefined
  const fromStart = current ? (positionedTime - current.start) * fps : 0
  const toEnd = current ? (current.end - positionedTime) * fps : 0
  const fade = fades?.in && fromStart < fades.in.frames
    ? { color: fades.in.color, opacity: 1 - fromStart / fades.in.frames }
    : fades?.out && toEnd < fades.out.frames
      ? { color: fades.out.color, opacity: 1 - toEnd / fades.out.frames }
      : undefined
  const asset = project.assets.find((item) => item.id === current?.assetId)
  const revision = asset && props.knownProxies[asset.id]
  const src = asset && `framecut-media://${revision ? 'proxy' : 'asset'}/${asset.id}?rev=${revision ?? 0}`
  const sourceTime = current ? clamp(current.from + (time - current.start) * current.speed, current.from, current.to - 0.001) : 0
  const activeFailure = src && failed === src
  const speaker = asset?.speakers?.find((segment) => sourceTime >= segment.start && sourceTime < segment.end)
  const word = project.captions && captions.find((line) => frameTime >= line.start && frameTime < line.end)
    ?.words?.find((word) => frameTime >= word.start && frameTime < word.end)

  const ensureFrame = () => {
    const element = video.current
    if (!element || !current || !element.readyState) return
    element.playbackRate = current.speed
    element.volume = current.volume * (1 - (fade?.opacity ?? 0))
    if (Math.abs(element.currentTime - sourceTime) > (playing ? 0.16 : 0.014)) element.currentTime = sourceTime
    if (playing && element.paused) void element.play().catch(() => {})
    if (!playing && !element.paused) element.pause()
  }
  useEffect(ensureFrame, [src, sourceTime, current?.speed, current?.volume, fade?.opacity, playing])

  useEffect(() => {
    for (const [key, element] of players.current) {
      const cue = project.sounds.find((item) => item.id === key)
      if (!playing || !cue || time < cue.start || time >= cue.start + cueDuration(project, cue)) {
        element.pause()
        players.current.delete(key)
      } else {
        element.volume = cue.volume
      }
    }
    if (playing) {
      for (const cue of project.sounds) {
        if (players.current.has(cue.id) || time < cue.start || time >= cue.start + cueDuration(project, cue)) continue
        const element = new Audio(cue.assetId ? `framecut-media://asset/${cue.assetId}` : `framecut-media://cue/${cue.preset}`)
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
  }, [project, playing, time])
  useEffect(() => () => { for (const element of players.current.values()) element.pause() }, [])

  const { width, height } = canvasSize(project)
  const camera = current && clipCamera(current, Math.round((frameTime - current.start) * fps) / current.frames)
  const transform = camera && camera.zoom !== 1
    ? `translate(${(.5 - camera.x) * (camera.zoom - 1) * 100}%, ${(.5 - camera.y) * (camera.zoom - 1) * 100}%) scale(${camera.zoom})`
    : undefined
  const grade = current
    ? `saturate(${current.saturation ?? 1}) contrast(${current.contrast ?? 1}) brightness(${current.brightness ?? 1})`
    : undefined
  const faceScan = props.showFaces && asset?.faces
  const scale = faceScan ? Math.min(width / faceScan.width, height / faceScan.height) : 1
  const pictureWidth = faceScan ? faceScan.width * scale : width
  const pictureHeight = faceScan ? faceScan.height * scale : height
  return <section className="viewer" aria-label="视频预览">
    <header className="panel-bar"><span><Video size={15}/> 成片预览</span>
      {speaker && <span>说话人 {speaker.speaker}</span>}{word && <span title={`${word.start.toFixed(2)}–${word.end.toFixed(2)} 秒`}>{word.text.trim()}</span>}
      <span className="monitor-format">{project.aspect} · {fps} FPS</span></header>
    <div className="preview-area">
      <div className={`screen ${width < height ? 'portrait' : ''}`} ref={screen} style={{ '--ratio': width / height } as React.CSSProperties}>
        {src && <div className="preview-video-mask"><video src={src} key={src} ref={video} playsInline preload="auto"
          style={{ filter: grade, transform }}
          onLoadedMetadata={ensureFrame} onCanPlay={ensureFrame} onError={() => setFailed(src)}/></div>}
        {fade && <div className="preview-overlay" aria-hidden="true" style={{ backgroundColor: fade.color, opacity: fade.opacity }}/>}
        {current && <div className="preview-overlay" aria-hidden="true" dangerouslySetInnerHTML={{ __html: overlaySvg(project, captions, frameTime) }}/>}
        {faceScan && !activeFailure && <svg className="preview-overlay" viewBox={`0 0 ${width} ${height}`} aria-label="人脸识别标记">
          <g transform={camera ? `translate(${-camera.x * width * (camera.zoom - 1)} ${-camera.y * height * (camera.zoom - 1)}) scale(${camera.zoom})` : undefined}>
          {faceBoxesAt(faceScan, sourceTime).map((box) => {
            const x = (width - pictureWidth) / 2 + box.x * pictureWidth
            const y = (height - pictureHeight) / 2 + box.y * pictureHeight
            return <g key={box.person}>
              <rect x={x} y={y} width={box.width * pictureWidth} height={box.height * pictureHeight} fill="none" stroke="#65e6bd" strokeWidth={3}/>
              <text x={x + 4} y={y + 24} fill="#65e6bd" stroke="#16171c" strokeWidth={2} paintOrder="stroke" fontSize={24}>人物 {box.person}</text>
            </g>
          })}
          </g>
        </svg>}
        {!current && <div className="empty-screen"><div className="empty-icon"><Clapperboard size={30} strokeWidth={1.5}/></div>
          <strong>从一段视频开始</strong><span>导入素材并加入时间线</span></div>}
        {activeFailure && asset && <div className="empty-screen"><strong>当前素材无法预览</strong><button className="btn" onClick={() => props.proxy(asset.id)}>生成兼容预览</button></div>}
        {current && props.onDraw && <DrawingSurface width={width} height={height} onDraw={props.onDraw}/>}
      </div>
    </div>
    <div className="transport">
      <div className="transport-time"><strong>{timecode(time)}</strong><span> / {timecode(duration)}</span></div>
      <div className="play-buttons">
        <button className="icon-btn" title="跳到开头" onClick={() => seek(0)}><EdigentIcon name="previous"/></button>
        <button className="play-btn" title={playing ? '暂停' : '播放'} disabled={!duration || Boolean(props.onDraw)} onClick={() => setPlaying(!playing)}>{playing ? <Pause size={17} fill="currentColor"/> : <Play size={17} fill="currentColor"/>}</button>
        <button className="icon-btn" title="跳到结尾" onClick={() => seek(duration)}><EdigentIcon name="next"/></button>
      </div>
      <button className="icon-btn fullscreen" title="全屏预览" onClick={() => {
        if (document.fullscreenElement) void document.exitFullscreen()
        else void screen.current?.requestFullscreen()
      }}><Maximize size={15}/></button>
    </div>
  </section>
}
