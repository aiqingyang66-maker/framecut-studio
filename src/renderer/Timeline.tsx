import { useRef, useState, type PointerEvent } from 'react'
import { Captions, Film, Lock, LockOpen, Minus, Plus, Scissors, Sparkles, Trash2, Volume2 } from 'lucide-react'
import { clamp, clipLayout, cueLength, frame, projectDuration, timelineTranscript, type Project, type Track } from '../shared/project'
import type { Selection } from '../shared/bridge'
import { timecode } from './format'

const cueNames = { ding: '叮', whoosh: '掠过', hit: '重击' }
const rulerSteps = [0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800]
type Block = { id: string; name: string; start: number; end: number }
export function Timeline(props: {
  project: Project; selection: Selection | null; time: number; busy: boolean;
  seek: (time: number) => void; select: (selection: Selection) => void; toggleLock: (track: Track) => void;
  split: () => void; remove: () => void; move: (selection: Selection, delta: number) => void;
}) {
  const { project, selection, time } = props
  const [zoom, setZoom] = useState(78)
  const [ghost, setGhost] = useState<{ id: string; left: number } | null>(null)
  const drag = useRef<{ x: number; block: Block; selection: Selection } | null>(null)
  const duration = projectDuration(project)
  const shown = Math.max(duration, 12)
  const px = Math.min(zoom, 200_000 / shown)
  const totalWidth = Math.ceil(shown * px)
  const step = rulerSteps.find((value) => value * px >= 63) ?? 1800
  const ruler = Array.from({ length: Math.floor(shown / step) + 1 }, (_, i) => i * step)
  const assets = new Map(project.assets.map((asset) => [asset.id, asset.name]))
  const rows: { track: Track; name: string; icon: typeof Film; blocks: Block[] }[] = [
    { track: 'effects', name: '包装', icon: Sparkles, blocks: project.effects.map((effect) => ({
      id: effect.id, name: effect.text, start: effect.start, end: effect.start + effect.duration,
    })) },
    { track: 'captions', name: '字幕', icon: Captions, blocks: project.captions ? timelineTranscript(project)
      .map((line, index) => ({ ...line, id: String(index), name: line.text })) : [] },
    ...(['v3','v2','a1','a2'] as const).map(track=>({track,name:track.toUpperCase(),icon:track.startsWith('v')?Film:Volume2,blocks:(project.layers??[]).filter(l=>l.track===track).map(l=>({id:l.id,name:assets.get(l.assetId)??'素材',start:l.start,end:l.start+l.to-l.from}))})),
    { track: 'video', name: 'V1', icon: Film, blocks: clipLayout(project)
      .map((clip) => ({ ...clip, name: assets.get(clip.assetId) ?? '素材' })) },
    { track: 'sound', name: '音效', icon: Volume2, blocks: project.sounds.map((cue) => ({
      id: cue.id, name: cueNames[cue.preset], start: cue.start, end: cue.start + cueLength[cue.preset],
    })) },
  ]
  rows.sort((a,b)=>['effects','captions','v3','v2','video','a1','a2','sound'].indexOf(a.track)-['effects','captions','v3','v2','video','a1','a2','sound'].indexOf(b.track))
  const heads=useRef<HTMLDivElement>(null)
  const snapPointer = (event: PointerEvent<HTMLDivElement>) => {
    const start = event.currentTarget.getBoundingClientRect().left
    props.seek(frame(clamp((event.clientX - start) / px, 0, duration)))
  }
  const dragOver = (event: PointerEvent<HTMLButtonElement>) => {
    if (!drag.current) return
    const { x, block } = drag.current
    if (Math.abs(event.clientX - x) > 3) setGhost({ id: block.id, left: clamp(block.start * px + event.clientX - x, 0, duration * px - 1) })
  }
  const finishDrag = (event: PointerEvent<HTMLButtonElement>) => {
    if (!drag.current) return
    const item = drag.current
    drag.current = null
    setGhost(null)
    if (Math.abs(event.clientX - item.x) > 3) props.move(item.selection, (event.clientX - item.x) / px)
    else props.seek(Math.min(duration, item.block.start))
  }
  return <section className="timeline" aria-label="多轨时间线">
    <header className="panel-bar"><span><Film size={15}/> 时间线</span>
      <div className="timeline-tools">
        <button className="icon-btn" title="在播放头处切分" disabled={props.busy || !duration} onClick={props.split}><Scissors size={16}/></button>
        <button className="icon-btn" title="移除选中元素" disabled={props.busy || !selection} onClick={props.remove}><Trash2 size={15}/></button>
        <span className="tool-divider"/>
        <button className="icon-btn" title="缩小时间线" onClick={() => setZoom((z) => Math.max(18, z - 25))}><Minus size={14}/></button>
        <input type="range" min={18} max={220} value={zoom} onChange={(e) => setZoom(Number(e.target.value))} aria-label="时间线缩放"/>
        <button className="icon-btn" title="放大时间线" onClick={() => setZoom((z) => Math.min(220, z + 25))}><Plus size={14}/></button>
      </div>
    </header>
    <div className="track-body">
      <div className="track-headers" ref={heads}><div className="ruler-label">时间码</div>
        {rows.map(({ track, name, icon: Icon }) => <div key={track} className={`track-head track-${track}`}>
          <span><Icon size={15}/>{name}</span>
          <button className={`icon-btn ${project.locked.includes(track) ? 'active' : ''}`} disabled={props.busy}
            title={project.locked.includes(track) ? `解锁${name}轨` : `锁定${name}轨`} onClick={() => props.toggleLock(track)}>
            {project.locked.includes(track) ? <Lock size={13}/> : <LockOpen size={13}/>}
          </button>
        </div>)}
      </div>
      <div className="track-scroll" onScroll={e=>{if(heads.current)heads.current.scrollTop=e.currentTarget.scrollTop}}>
        <div className="track-content" style={{ height:24+36*rows.length,width: totalWidth, minWidth: '100%', '--grid': `${step * px}px` } as React.CSSProperties}
          onPointerDown={(e) => { if (e.button === 0) { e.currentTarget.setPointerCapture(e.pointerId); snapPointer(e) } }}
          onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) snapPointer(e) }}>
          <div className="ruler">{ruler.map((at) => <span key={at} style={{ left: at * px }}>{timecode(at, step < 1)}</span>)}</div>
          {rows.map(({ track, blocks }) => <div key={track} className={`lane lane-${track} ${project.locked.includes(track) ? 'locked' : ''}`}>
            {blocks.map((block) => {
              const selected = selection?.track === track && selection.id === block.id
              const at = ghost?.id === block.id ? ghost.left : block.start * px
              const style = { left: at, width: Math.max(10, (block.end - block.start) * px - 2) }
              return track === 'captions'
                ? <span key={block.id} className="clip-block caption-block" style={style} title={block.name}>{block.name}</span>
                : <button key={block.id} className={`clip-block ${selected ? 'selected' : ''}`} style={style} title={block.name}
                  onPointerDown={(e) => {
                    e.stopPropagation()
                    if (e.button !== 0) return
                    const target = { id: block.id, track }
                    props.select(target)
                    if (!props.busy && !project.locked.includes(track) && track !== 'video') {
                      drag.current = { x: e.clientX, block, selection: target }
                      e.currentTarget.setPointerCapture(e.pointerId)
                    } else props.seek(Math.min(duration, block.start))
                  }}
                  onPointerMove={dragOver} onPointerUp={finishDrag}
                  onPointerCancel={() => { drag.current = null; setGhost(null) }}
                  onClick={(e) => { if (e.detail === 0) { props.select({ id: block.id, track }); props.seek(block.start) } }}>
                  <span>{block.name}</span>
                </button>
            })}
          </div>)}
          <div className="playhead" style={{ left: time * px }}/>
        </div>
      </div>
    </div>
  </section>
}
