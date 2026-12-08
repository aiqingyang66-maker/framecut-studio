import { ClipboardCheck, X } from 'lucide-react'
import type { ReviewIssue } from '../shared/review'
import { timecode } from './format'

export function QualityReview({ issues, onLocate, onClose, onSplit, analysis }: {
  issues: ReviewIssue[]
  onLocate: (issue: ReviewIssue) => void
  onClose: () => void
  onSplit?: () => void
  analysis?: boolean
}) {
  const title = analysis ? '镜头与画面检测' : '质量检查'
  return <div className="modal-backdrop">
    <section className="settings-modal settings-wide" role="dialog" aria-modal="true" aria-label={title}
      onKeyDown={(event) => { if (event.key === 'Escape') onClose() }}>
      <header className="modal-title">
        <span><ClipboardCheck size={19}/> {title}</span>
        <button autoFocus className="icon-btn" title="关闭检查" onClick={onClose}><X size={19}/></button>
      </header>
      <p className="review-help">{analysis ? '选中片段内检测到的镜头突变、黑场和静止画面。点选结果可定位。'
        : '检查包装贴边、图层遮挡、字幕重叠和字幕截断。版面结果按文字和动画范围估算。'}</p>
      {onSplit && <button className="btn primary" onClick={onSplit}>按检测到的镜头切分</button>}
      {issues.length ? <ul className="review-list">
        {issues.map((issue, index) => <li key={index}>
          <button onClick={() => onLocate(issue)}>
            <time>{timecode(issue.time)}</time><small>{issue.category}</small><span>{issue.text}</span>
          </button>
        </li>)}
      </ul> : <p className="review-help" role="status">当前检查未发现问题。</p>}
    </section>
  </div>
}
