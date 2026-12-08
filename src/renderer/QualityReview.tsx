import { useState } from 'react'
import { ClipboardCheck, X } from 'lucide-react'
import type { QualityReviewKind } from '../shared/bridge'
import type { ReviewIssue } from '../shared/review'
import { timecode } from './format'

export type ReviewMode = 'layout' | 'local-subtitles' | 'local-faces' | QualityReviewKind

export function QualityReview({ issues, onLocate, onClose, onSplit, analysis, message, error, quality }: {
  issues: ReviewIssue[]
  onLocate: (issue: ReviewIssue) => void
  onClose: () => void
  onSplit?: () => void
  analysis?: boolean
  message?: string
  error?: string
  quality?: {
    reference: string
    configured: boolean
    busy: string
    run: (mode: ReviewMode, reference: string) => void
    saveReference: (reference: string) => void
    canApply: (issue: ReviewIssue) => boolean
    apply: (issue: ReviewIssue) => void
    cancel: () => void
  }
}) {
  const title = analysis ? '镜头与画面检测' : '质量检查'
  const [reference, setReference] = useState(quality?.reference ?? '')
  const busy = Boolean(quality?.busy)
  return <div className="modal-backdrop">
    <section className="settings-modal settings-wide" role="dialog" aria-modal="true" aria-label={title}
      onKeyDown={(event) => { if (event.key === 'Escape' && !busy) onClose() }}>
      <header className="modal-title">
        <span><ClipboardCheck size={19}/> {title}</span>
        <button autoFocus className="icon-btn" title="关闭检查" disabled={busy} onClick={onClose}><X size={19}/></button>
      </header>
      {quality && <>
        <div className="review-controls">
          <button className="btn" disabled={busy} onClick={() => quality.run('layout', reference)}>版面检查</button>
          <button className="btn" disabled={busy} onClick={() => quality.run('beats', reference)} title="选择从成片起点对齐的参考音频">卡点核对…</button>
          <button className="btn" disabled={busy} onClick={() => quality.run('local-faces', reference)} title="读取素材库已识别的人脸">挡脸检查</button>
          <button className="btn" disabled={busy} onClick={() => quality.run('faces', reference)} title="导入带时间的人脸框 JSON">导入外部人脸框…</button>
        </div>
        <details className="review-reference">
          <summary>字幕校对</summary>
          <label>
            <span>工程参考写法（每行一条「误写 → 正写」或单独一个正确名称）</span>
            <textarea rows={3} maxLength={5000} value={reference} disabled={busy}
              placeholder="例：青阳街到 → 青阳街道" onChange={(event) => setReference(event.target.value)}/>
          </label>
          <div className="review-controls">
            <button className="btn" disabled={busy || reference.trim() === quality.reference} onClick={() => quality.saveReference(reference)}>保存参考</button>
            <button className="btn" disabled={busy} onClick={() => quality.run('local-subtitles', reference)}>本地校对</button>
            <button className="btn" disabled={busy || !quality.configured} onClick={() => quality.run('model-subtitles', reference)}
              title={quality.configured ? '向配置的主模型发送字幕文本和参考写法' : '请先在设置中配置主模型'}>用主模型校对</button>
          </div>
          <p className="review-help">主模型会接收字幕文字和参考写法。应用建议会修改同一素材在成片中的所有对应字幕。</p>
        </details>
      </>}
      {analysis && <p className="review-help">选中片段内检测到的镜头突变、黑场和静止画面。点选结果可定位。</p>}
      {quality?.busy && <div className="review-controls"><span role="status">{quality.busy}</span><button className="btn" onClick={quality.cancel}>停止任务</button></div>}
      {error && <p className="form-error" role="alert">{error}</p>}
      {message && <p className="review-help" role="status">{message}</p>}
      {onSplit && <button className="btn primary" onClick={onSplit}>按检测到的镜头切分</button>}
      {issues.length ? <ul className="review-list">
        {issues.map((issue, index) => <li key={index}>
          <button className="review-locate" disabled={busy} onClick={() => onLocate(issue)}>
            <time>{timecode(issue.time)}</time><small>{issue.category}</small><span>{issue.text}</span>
          </button>
          {issue.action && quality && <button className="btn review-apply" disabled={busy || !quality.canApply(issue)} onClick={() => quality.apply(issue)}>
            {issue.action.label}
          </button>}
        </li>)}
      </ul> : !busy && !error && <p className="review-help">{analysis ? '当前检查未发现问题。' : '暂无可定位的结果。'}</p>}
    </section>
  </div>
}
