import { ArrowDown, ArrowUp, Captions, ChevronDown, Film, SlidersHorizontal } from 'lucide-react'
import type { Selection } from '../shared/bridge'
import { defaultAnimation } from '../shared/animation'
import { clipLayout, type CommandName, type Project } from '../shared/project'
import { titleFonts } from '../shared/typefaces'
import { AnimationSource } from './AnimationSource'
import { timecode } from './format'
import { ClipMediaTools } from './ClipMediaTools'
import { gradePresets, type MediaDerivative } from '../shared/media-edit'

const animationFields = [
  { key: 'travel', label: '位移倍率', min: 0, max: 2 },
  { key: 'zoom', label: '缩放倍率', min: .25, max: 2 },
  { key: 'spin', label: '旋转倍率', min: 0, max: 2 },
  { key: 'opacity', label: '不透明度', min: 0, max: 1 },
] as const

const panFields = [
  ['startPanX', '起点横向 %'], ['startPanY', '起点纵向 %'],
  ['endPanX', '终点横向 %'], ['endPanY', '终点纵向 %'],
] as const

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
  beatCuts: () => void; separateStems: () => void; openRepairFrame: () => Promise<string | undefined>;
  processClip: (options: MediaDerivative) => void;
  trackFace: (effectId: string, clear?: boolean) => void;
}) {
  const { project, selection, command } = props
  const clip = selection?.track === 'video' ? clipLayout(project).find((item) => item.id === selection.id) : undefined
  const asset = project.assets.find((item) => item.id === clip?.assetId)
  const effect = selection?.track === 'effects' ? project.effects.find((item) => item.id === selection.id) : undefined
  const animation = effect?.animation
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
    {clip && asset && <fieldset disabled={props.busy || project.locked.includes('video')} className="properties" key={clip.id}>
      <h3 title={asset.name}><Film size={14}/> {asset.name}</h3>
      <div className="property-range">{timecode(clip.start)} – {timecode(clip.end)}</div>
      <NumberField label="源入点（秒）" value={clip.from} max={asset.duration} update={(from) => command('edit_clip', { id: clip.id, from })}/>
      <NumberField label="源出点（秒）" value={clip.to} max={asset.duration} update={(to) => command('edit_clip', { id: clip.id, to })}/>
      <NumberField label="速度" value={clip.speed} min={0.5} max={2} step={0.1} update={(speed) => command('edit_clip', { id: clip.id, speed })}/>
      <NumberField label="音量" value={clip.volume} max={1} step={0.05} update={(volume) => command('edit_clip', { id: clip.id, volume })}/>
      {clip.start > 0 && <label className="property-row"><span>入场转场</span>
        <select value={clip.transition ?? 'cut'} onChange={(event) => command('edit_clip', { id: clip.id, transition: event.target.value })}>
          <option value="cut">直接切换</option><option value="black">淡入淡出黑场</option><option value="white">淡入淡出白场</option>
        </select>
      </label>}
      {asset.hasAudio && <>
        <label className="property-row" title="导出时将本片段按 −16 LUFS、−2 dBTP 处理"><span>导出响度统一</span>
          <input type="checkbox" checked={clip.normalizeAudio ?? false}
            onChange={(event) => command('edit_clip', { id: clip.id, normalizeAudio: event.target.checked })}/>
        </label>
        <label className="property-row" title="导出时应用 FFT 降噪、均衡与压缩"><span>导出降噪与人声增强</span>
          <input type="checkbox" checked={clip.speechCleanup ?? false}
            onChange={(event) => command('edit_clip', { id: clip.id, speechCleanup: event.target.checked })}/>
        </label>
      </>}
      <ClipMediaTools hasAudio={asset.hasAudio} beatCuts={props.beatCuts} separateStems={props.separateStems}
        openRepairFrame={props.openRepairFrame} processClip={props.processClip}/>
      <button className="btn" disabled={asset.transcript.length < 2 || project.locked.includes('captions')}
        title="按字幕压缩选中片段中至少 1.2 秒的台词间隔，默认保留 0.4 秒"
        onClick={() => command('trim_dialogue_gaps', { id: clip.id })}>压缩台词间隔</button>
      <div className="property-actions">
        <button className="btn" onClick={() => command('move_clip', { id: clip.id, direction: 'earlier' })}><ArrowUp size={13}/>前移</button>
        <button className="btn" onClick={() => command('move_clip', { id: clip.id, direction: 'later' })}><ArrowDown size={13}/>后移</button>
      </div>
      <details className="property-details">
        <summary>调色</summary>
        <div className="property-actions">
          {Object.entries(gradePresets).map(([name, grade]) => <button key={name} className="btn"
            onClick={() => command('edit_clip', { id: clip.id, ...grade })}>{name}</button>)}
        </div>
        <NumberField label="亮度" value={clip.brightness ?? 1} min={0.5} max={1.5} step={0.05}
          update={(brightness) => command('edit_clip', { id: clip.id, brightness })}/>
        <NumberField label="对比度" value={clip.contrast ?? 1} min={0.5} max={1.5} step={0.05}
          update={(contrast) => command('edit_clip', { id: clip.id, contrast })}/>
        <NumberField label="饱和度" value={clip.saturation ?? 1} max={2} step={0.05}
          update={(saturation) => command('edit_clip', { id: clip.id, saturation })}/>
      </details>
      <details className="property-details">
        <summary>镜头运动</summary>
        <NumberField label="起点缩放" value={clip.startZoom ?? 1} min={1} max={3} step={0.05}
          update={(startZoom) => command('edit_clip', { id: clip.id, startZoom })}/>
        <NumberField label="终点缩放" value={clip.endZoom ?? 1} min={1} max={3} step={0.05}
          update={(endZoom) => command('edit_clip', { id: clip.id, endZoom })}/>
        {(clip.startZoom ?? 1) === 1 && (clip.endZoom ?? 1) === 1
          ? <small>放大画面后可设置平移。</small>
          : panFields.map(([key, label]) => <NumberField key={key} label={label} value={(clip[key] ?? .5) * 100} max={100} step={1}
            update={(value) => command('edit_clip', { id: clip.id, [key]: value / 100 })}/>)}
      </details>
    </fieldset>}
    {effect && <fieldset disabled={props.busy || project.locked.includes('effects')} className="properties" key={effect.id}>
      {effect.shape !== 'drawing' && effect.shape !== 'sticker' && <label className="property-row"><span>{effect.shape === 'lower-third' ? '人名' : '花字'}</span><input key={effect.text} defaultValue={effect.text} maxLength={100}
        onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }}
        onBlur={(e) => {
          if (e.target.value.trim() && e.target.value.trim() !== effect.text) command('edit_effect', { id: effect.id, text: e.target.value })
          else e.currentTarget.value = effect.text
        }}/></label>}
      {effect.shape !== 'drawing' && <label className="property-row"><span>形状</span><select value={effect.shape} onChange={(e) => command('edit_effect', { id: effect.id, shape: e.target.value })}>
        <option value="text">花字</option><option value="badge">卡片</option><option value="arrow">指示箭头</option>
        <option value="lower-third">人名条</option><option value="sticker">贴纸</option>
      </select></label>}
      {effect.shape === 'sticker' && <label className="property-row"><span>贴纸</span>
        <select value={effect.sticker ?? 'question'} onChange={(event) => command('edit_effect', { id: effect.id, sticker: event.target.value })}>
          <option value="question">问号</option><option value="star">星星</option><option value="heart">爱心</option>
        </select>
      </label>}
      {effect.shape !== 'drawing' && effect.shape !== 'sticker' && <label className="property-row"><span>字体</span>
        <select value={effect.typeface ?? 'default'} onChange={(event) => command('edit_effect', { id: effect.id, typeface: event.target.value })}>
          <option value="default">系统默认</option>
          {Object.entries(titleFonts).map(([id, face]) => <option key={id} value={id} style={{ fontFamily: face.family }}>{face.label}</option>)}
        </select>
      </label>}
      <label className="property-row"><span>动效</span><select value={animation ? 'keyframes' : effect.style} onChange={(e) => {
        const value = e.target.value
        command('edit_effect', value === 'keyframes' ? { id: effect.id, animation: defaultAnimation() }
          : { id: effect.id, style: value, animation: null })
      }}>
        <option value="keyframes">自定义关键帧</option>
        <option value="pop">弹出</option><option value="slide">滑入</option><option value="pulse">呼吸</option>
        <option value="fade">淡入</option><option value="none">静态</option>
      </select></label>
      {animation && <AnimationSource key={effect.id} animation={animation}
        update={(updated) => command('edit_effect', { id: effect.id, animation: updated })}/>}
      {animation && animationFields.map(({ key, label, min, max }) =>
        <NumberField key={key} label={label} value={animation.parameters[key]} min={min} max={max} step={.05}
          update={(value) => command('edit_effect', { id: effect.id,
            animation: { ...animation, parameters: { ...animation.parameters, [key]: value } },
          })}/>)}
      <label className="property-row"><span>颜色</span><input type="color" value={effect.color} onChange={(e) => command('edit_effect', { id: effect.id, color: e.target.value })}/></label>
      <NumberField label="开始（秒）" value={effect.start} update={(start) => command('edit_effect', { id: effect.id, start })}/>
      <NumberField label="时长（秒）" min={0.034} max={300} value={effect.duration} update={(duration) => command('edit_effect', { id: effect.id, duration })}/>
      {effect.shape === 'drawing'
        ? <NumberField label="线宽（像素）" value={effect.size * .12} min={1.68} max={22.8} step={.12}
          update={(width) => command('edit_effect', { id: effect.id, size: width / .12 })}/>
        : <NumberField label={effect.shape === 'sticker' ? '尺寸' : '字号'} value={effect.size} min={14} max={190} step={1}
          update={(size) => command('edit_effect', { id: effect.id, size })}/>}
      <NumberField label="横向位置 %" value={effect.x * 100} min={5} max={95} step={1} update={(x) => command('edit_effect', { id: effect.id, x: x / 100 })}/>
      <NumberField label="纵向位置 %" value={effect.y * 100} min={5} max={95} step={1} update={(y) => command('edit_effect', { id: effect.id, y: y / 100 })}/>
      <div className="property-actions">
        <button className="btn" title="跟踪包装起点画面中离包装最近的人脸" onClick={() => props.trackFace(effect.id)}>跟踪人脸</button>
        {effect.faceTrack && <button className="btn" onClick={() => props.trackFace(effect.id, true)}>清除跟踪</button>}
      </div>
    </fieldset>}
    {sound && <fieldset disabled={props.busy || project.locked.includes('sound')} className="properties" key={sound.id}>
      {sound.preset ? <label className="property-row"><span>音效</span><select value={sound.preset} onChange={(e) => command('edit_sound', { id: sound.id, preset: e.target.value })}>
        <option value="ding">叮</option><option value="whoosh">掠过</option><option value="hit">重击</option>
      </select></label> : <div className="property-row"><span>音频素材</span>{project.assets.find((asset) => asset.id === sound.assetId)?.name}</div>}
      <NumberField label="开始（秒）" value={sound.start} update={(start) => command('edit_sound', { id: sound.id, start })}/>
      <NumberField label="音量" value={sound.volume} max={1} step={0.05} update={(volume) => command('edit_sound', { id: sound.id, volume })}/>
    </fieldset>}
    {!clip && !effect && !sound && <div className="inspector-empty">选中时间线上的元素以编辑属性</div>}
  </section>
}
