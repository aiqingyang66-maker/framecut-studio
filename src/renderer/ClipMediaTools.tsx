import { useRef, useState, type PointerEvent } from 'react'
import { derivativeLabel, mediaRecipeSchema, type MediaDerivative, type RepairRegion } from '../shared/media-edit'

const initial: RepairRegion = { x: .25, y: .25, width: .5, height: .5 }
const exampleRecipe = JSON.stringify({ version: 1, steps: [
  { op: 'crop', region: initial }, { op: 'flip', axis: 'horizontal' }, { op: 'grade', saturation: 0 },
] }, null, 2)

export function ClipMediaTools({ hasAudio, beatCuts, separateStems, openRepairFrame, processClip }: {
  hasAudio: boolean
  beatCuts: () => void
  separateStems: () => void
  openRepairFrame: () => Promise<string | undefined>
  processClip: (options: MediaDerivative) => void
}) {
  const [image, setImage] = useState('')
  const [region, setRegion] = useState(initial)
  const [recipe, setRecipe] = useState(exampleRecipe)
  const [recipeError, setRecipeError] = useState('')
  const gesture = useRef<{ x: number; y: number } | null>(null)
  const point = (event: PointerEvent<HTMLDivElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect()
    return {
      x: Math.min(1, Math.max(0, (event.clientX - bounds.left) / bounds.width)),
      y: Math.min(1, Math.max(0, (event.clientY - bounds.top) / bounds.height)),
    }
  }
  return <details>
    <summary>素材处理</summary>
    <div className="clip-media-actions">
      {hasAudio && <button className="btn" onClick={beatCuts}>按节拍切分</button>}
      {hasAudio && <button className="btn" onClick={separateStems}>导出人声与伴奏 WAV</button>}
      <button className="btn" onClick={() => processClip({ kind: 'upscale' })}>Lanczos 放大</button>
      <button className="btn" onClick={() => processClip({ kind: 'superres' })}>FSRCNN 2× AI 超分辨率</button>
      <button className="btn" onClick={() => processClip({ kind: 'interpolate' })}>{derivativeLabel.interpolate}</button>
      <button className="btn" onClick={async () => {
        const frame = await openRepairFrame()
        if (frame) setImage(frame)
      }}>{image ? '更新当前帧' : '框选修复区域'}</button>
      {image && <>
        <div className="clip-repair-frame" onPointerDown={(event) => {
          if (event.button !== 0) return
          gesture.current = point(event)
          event.currentTarget.setPointerCapture(event.pointerId)
        }} onPointerMove={(event) => {
          const anchor = gesture.current
          if (!anchor) return
          const next = point(event)
          setRegion({ x: Math.min(anchor.x, next.x), y: Math.min(anchor.y, next.y),
            width: Math.abs(anchor.x - next.x), height: Math.abs(anchor.y - next.y) })
        }} onPointerUp={() => { gesture.current = null }} onPointerCancel={() => { gesture.current = null }}>
          <img src={image} alt="源画面，拖动框选待修复区域" draggable={false}/>
          <div className="clip-repair-box" aria-hidden="true"
            style={{ left: `${region.x * 100}%`, top: `${region.y * 100}%`,
              width: `${region.width * 100}%`, height: `${region.height * 100}%` }}/>
        </div>
        <button className="btn" disabled={region.width < .01 || region.height < .01}
          onClick={() => processClip({ kind: 'repair', region })}>修复选定区域并保存</button>
      </>}
      <details className="animation-source">
        <summary>JSON 素材处理</summary>
        <label>依次裁剪、翻转、调色<textarea rows={7} maxLength={4000} spellCheck={false}
          value={recipe} onChange={(event) => { setRecipe(event.target.value); setRecipeError('') }}/></label>
        {recipeError && <p role="alert">{recipeError}</p>}
        <button className="btn" onClick={() => {
          try {
            processClip({ kind: 'recipe', recipe: mediaRecipeSchema.parse(JSON.parse(recipe)) })
          } catch {
            setRecipeError('请输入版本 1 JSON，包含 1–8 个 crop、flip 或 grade 步骤。')
          }
        }}>处理并保存为新素材</button>
      </details>
    </div>
  </details>
}
