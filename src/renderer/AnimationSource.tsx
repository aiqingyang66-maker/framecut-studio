import { useState } from 'react'
import { parseAnimationSource, type Animation } from '../shared/animation'

export function AnimationSource({ animation, update }: {
  animation: Animation; update: (animation: Animation) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const [error, setError] = useState('')
  const saved = JSON.stringify(animation, null, 2)
  return <details className="animation-source">
    <summary>动画 JSON</summary>
    <label>
      <span>可粘贴或复制关键帧和参数</span>
      <textarea aria-label="动画 JSON" spellCheck={false} maxLength={16_384} rows={10} value={draft ?? saved}
        onChange={(event) => { setDraft(event.target.value); setError('') }}/>
    </label>
    {error && <p role="alert">{error}</p>}
    <div className="property-actions">
      <button className="btn" type="button" disabled={draft === null} onClick={() => {
        if (draft === null) return
        try {
          update(parseAnimationSource(draft))
          setDraft(null)
          setError('')
        } catch (error) {
          setError(error instanceof Error ? error.message : String(error))
        }
      }}>应用 JSON</button>
      <button className="btn" type="button" disabled={draft === null}
        onClick={() => { setDraft(null); setError('') }}>恢复已应用</button>
    </div>
  </details>
}
