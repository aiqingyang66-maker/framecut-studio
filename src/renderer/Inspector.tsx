import { ArrowDown, ArrowUp, Captions, ChevronDown, Film, SlidersHorizontal } from 'lucide-react'
import type { Selection } from '../shared/bridge'
import { transitions, looks, clipLayout, type CommandName, type Project } from '../shared/project'
import { timecode } from './format'

function NumberField({ label, value, update, min = 0, max, step = 0.01 }: {
  label: string; value: number; update: (value: number) => void; min?: number; max?: number; step?: number;
}) {
  return <label className="property-row"><span>{label}</span><input type="number" min={min} max={max} step={step}
    key={value} defaultValue={Number(value.toFixed(3))}
    onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }}
    onBlur={(e) => {
      const change = e.currentTarget.valueAsNumber
      e.currentTarget.value = String(Number(value.toFixed(3)))
      if (Number.isFinite(change) && Math.abs(change - value) > 0.00001) update(change)
    }}/></label>
}

export function Inspector(props: {
  project: Project; selection: Selection | null; busy: boolean;
  command: (name: CommandName, data: unknown) => void; aspect: (aspect: Project['aspect']) => void;
}) {
  const { project, selection, command } = props
  const clip = selection?.track === 'video' ? clipLayout(project).find((item) => item.id === selection.id) : undefined
  const asset = project.assets.find((item) => item.id === clip?.assetId)
  const effect = selection?.track === 'effects' ? project.effects.find((item) => item.id === selection.id) : undefined
  const layer=project.layers?.find(l=>l.id===selection?.id)
  const sound = selection?.track === 'sound' ? project.sounds.find((item) => item.id === selection.id) : undefined
  return <section className="inspector" aria-label="属性面板">
    <header className="panel-bar"><span><SlidersHorizontal size={15}/> 属性</span><ChevronDown size={14}/></header>
    <fieldset disabled={props.busy} className="properties">
      <label className="property-row"><span>画布</span><select value={project.aspect} onChange={(e) => props.aspect(e.target.value as Project['aspect'])}>
        <option value="16:9">16:9 横屏</option><option value="9:16">9:16 竖屏</option>
      </select></label>
      <label className="property-row"><span><Captions size={14}/> 自动字幕</span>
        <input className="switch-input" type="checkbox" checked={project.captions} onChange={(e) => command('set_captions', { enabled: e.target.checked })}/>
      </label>
    </fieldset>
    {layer&&<fieldset key={layer.id} disabled={props.busy||project.locked.includes(layer.track)} className="properties"><h3>{layer.track.toUpperCase()} · {project.assets.find(a=>a.id===layer.assetId)?.name}</h3>
      {([['时间线起点','start',0,86400],['源入点','from',0,layer.to],['源出点','to',layer.from,project.assets.find(a=>a.id===layer.assetId)!.duration],['音量','volume',0,1],...(layer.track.startsWith('v')?[['画面比例','scale',.05,1],['横向位置','x',0,1],['纵向位置','y',0,1]]:[])] as [string,'start'|'from'|'to'|'volume'|'scale'|'x'|'y',number,number][]).map(([label,key,min,max])=><NumberField key={key} label={label} value={layer[key]} min={min} max={max} update={v=>command('edit_layer',{id:layer.id,[key]:v})}/>)}
    </fieldset>}
    {clip && asset && <fieldset disabled={props.busy || project.locked.includes('video')} className="properties" key={clip.id}>
      <h3 title={asset.name}><Film size={14}/> {asset.name}</h3>
      <div className="property-range">{timecode(clip.start)} – {timecode(clip.end)}</div>
      <NumberField label="源入点（秒）" value={clip.from} max={asset.duration} update={(from) => command('edit_clip', { id: clip.id, from })}/>
      <NumberField label="源出点（秒）" value={clip.to} max={asset.duration} update={(to) => command('edit_clip', { id: clip.id, to })}/>
      <label className="property-row"><span>调色滤镜</span><select value={clip.look ?? 'original'} onChange={e => command('edit_clip',{id:clip.id, look:e.target.value})}>
        {Object.entries(looks).map(([key,[name]]) => <option key={key} value={key}>{name}</option>)}</select></label>
      <label className="property-row"><span>入场转场</span><select value={clip.transition??'cut'} onChange={e=>command('edit_clip',{id:clip.id,transition:e.target.value})}>{Object.entries(transitions).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
      {clip.transition&&clip.transition!=='cut'&&<NumberField label="转场时长（秒）" value={clip.transitionSeconds??.6} min={.1} max={3} step={.1} update={transitionSeconds=>command('edit_clip',{id:clip.id,transitionSeconds})}/>}
      <NumberField label="镜头起始倍率" value={clip.zoomStart??1} min={1} max={3} step={.05} update={zoomStart=>command('edit_clip',{id:clip.id,zoomStart})}/>
      <NumberField label="镜头结束倍率" value={clip.zoomEnd??1} min={1} max={3} step={.05} update={zoomEnd=>command('edit_clip',{id:clip.id,zoomEnd})}/>
      <NumberField label="速度" value={clip.speed} min={0.5} max={2} step={0.1} update={(speed) => command('edit_clip', { id: clip.id, speed })}/>
      <NumberField label="音量" value={clip.volume} max={1} step={0.05} update={(volume) => command('edit_clip', { id: clip.id, volume })}/>
      <div className="property-actions">
        <button className="btn" onClick={() => command('move_clip', { id: clip.id, direction: 'earlier' })}><ArrowUp size={13}/>前移</button>
        <button className="btn" onClick={() => command('move_clip', { id: clip.id, direction: 'later' })}><ArrowDown size={13}/>后移</button>
      </div>
    </fieldset>}
    {effect && <fieldset disabled={props.busy || project.locked.includes('effects')} className="properties" key={effect.id}>
      <label className="property-row"><span>花字</span><input key={effect.text} defaultValue={effect.text} maxLength={100}
        onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }}
        onBlur={(e) => {
          if (e.target.value.trim() && e.target.value.trim() !== effect.text) command('edit_effect', { id: effect.id, text: e.target.value })
          else e.currentTarget.value = effect.text
        }}/></label>
      <label className="property-row"><span>形状</span><select value={effect.shape} onChange={(e) => command('edit_effect', { id: effect.id, shape: e.target.value })}>
        <option value="text">花字</option><option value="badge">卡片</option><option value="arrow">指示箭头</option>
      </select></label>
      <label className="property-row"><span>动效</span><select value={effect.style} onChange={(e) => command('edit_effect', { id: effect.id, style: e.target.value })}>
        <option value="pop">弹出</option><option value="slide">滑入</option><option value="pulse">呼吸</option>
        <option value="fade">淡入</option><option value="none">静态</option>
      </select></label>
      <label className="property-row"><span>颜色</span><input type="color" value={effect.color} onChange={(e) => command('edit_effect', { id: effect.id, color: e.target.value })}/></label>
      <NumberField label="开始（秒）" value={effect.start} update={(start) => command('edit_effect', { id: effect.id, start })}/>
      <NumberField label="时长（秒）" min={0.034} max={300} value={effect.duration} update={(duration) => command('edit_effect', { id: effect.id, duration })}/>
      <NumberField label="字号" value={effect.size} min={14} max={190} step={1} update={(size) => command('edit_effect', { id: effect.id, size })}/>
      <NumberField label="横向位置 %" value={effect.x * 100} min={5} max={95} step={1} update={(x) => command('edit_effect', { id: effect.id, x: x / 100 })}/>
      <NumberField label="纵向位置 %" value={effect.y * 100} min={5} max={95} step={1} update={(y) => command('edit_effect', { id: effect.id, y: y / 100 })}/>
    </fieldset>}
    {sound && <fieldset disabled={props.busy || project.locked.includes('sound')} className="properties" key={sound.id}>
      <label className="property-row"><span>音效</span><select value={sound.preset} onChange={(e) => command('edit_sound', { id: sound.id, preset: e.target.value })}>
        <option value="ding">叮</option><option value="whoosh">掠过</option><option value="hit">重击</option>
      </select></label>
      <NumberField label="开始（秒）" value={sound.start} update={(start) => command('edit_sound', { id: sound.id, start })}/>
      <NumberField label="音量" value={sound.volume} max={1} step={0.05} update={(volume) => command('edit_sound', { id: sound.id, volume })}/>
    </fieldset>}
    {!layer && !clip && !effect && !sound && <div className="inspector-empty">选中时间线上的元素以编辑属性</div>}
  </section>
}
