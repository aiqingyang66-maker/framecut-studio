import { useEffect, useState, type FormEvent } from 'react'
import type { Bridge } from '../shared/bridge'
import type { ClapRank, ClapStatus } from '../shared/clap'
import type { Project } from '../shared/project'
import { LibraryDialog } from './AssetRecords'
import { displayError } from './OnlineLibrary'

export function MusicSearch({ api, project, selected, onClose, onSelect }: {
  api: Bridge; project: Project; selected?: string; onClose: () => void; onSelect: (id: string) => void
}) {
  const available = project.assets.filter((asset) => asset.hasAudio)
  const [status, setStatus] = useState<ClapStatus>()
  const [mode, setMode] = useState<'text' | 'audio'>('text')
  const [text, setText] = useState('')
  const [reference, setReference] = useState(available.find((asset) => asset.id === selected)?.id ?? available[0]?.id ?? '')
  const [candidates, setCandidates] = useState(() => available.slice(0, 12).map((asset) => asset.id))
  const [rank, setRank] = useState<ClapRank>()
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  async function run(label: string, action: () => Promise<void>) {
    setError('')
    setBusy(label)
    try { await action() } catch (error) { setError(displayError(error)) } finally { setBusy('') }
  }
  function refresh() {
    void run('正在检查环境…', async () => setStatus(await api.clapStatus()))
  }
  useEffect(refresh, [])
  const selectedCandidates = mode === 'text' ? candidates : candidates.filter((id) => id !== reference)
  function search(event: FormEvent) {
    event.preventDefault()
    if (!selectedCandidates.length || busy) return
    setRank(undefined)
    void run('正在计算 CLAP 相似度…', async () => setRank(await api.rankClap(project, {
      candidateIds: selectedCandidates,
      ...(mode === 'text' ? { text } : { referenceId: reference }),
    })))
  }
  return <LibraryDialog title="本地音乐相似度" onClose={onClose} closeDisabled={Boolean(busy)}>
    {status && !status.ready && <section className="library-content">
      {!status.runtime && <>
        <p>安装 Node.js 22.12 或更新版本，确保 FFmpeg 已加入 PATH。在 PowerShell 中运行以下命令，完成后点「刷新状态」。</p>
        <label>安装运行库的命令<input readOnly value={`npm.cmd install --prefix '${status.directory.replaceAll("'", "''")}' --no-audit --no-fund @huggingface/transformers@3.8.1`}/></label>
      </>}
      <div className="library-actions">
        <button className="btn" disabled={Boolean(busy)} onClick={refresh}>刷新状态</button>
        <button className="btn primary" disabled={Boolean(busy) || !status.runtime} onClick={() => void run('正在下载并测试模型（约 162 MB）…',
          async () => setStatus(await api.setupClap()))}>下载并测试模型</button>
      </div>
    </section>}
    {status?.ready && <form onSubmit={search} className="library-content">
      <p>从工程素材中选最多 12 项。CLAP 离线比较每个素材开头的 10 秒。文字描述建议使用英文。</p>
      <label>查询方式<select value={mode} disabled={Boolean(busy)} onChange={(event) => { setRank(undefined); setMode(event.target.value as typeof mode) }}>
        <option value="text">文字描述</option><option value="audio">参考音频</option>
      </select></label>
      {mode === 'text'
        ? <label>音乐描述<input required maxLength={240} value={text} disabled={Boolean(busy)} placeholder="例如 gentle acoustic guitar"
          onChange={(event) => setText(event.target.value)}/></label>
        : <label>参考音频<select value={reference} disabled={Boolean(busy)} onChange={(event) => setReference(event.target.value)}>
          {available.map((asset) => <option key={asset.id} value={asset.id}>{asset.name}</option>)}
        </select></label>}
      {!available.length ? <p>请先导入音频或带音轨的视频。</p>
        : <fieldset className="library-people" disabled={Boolean(busy)}><legend>候选素材（{selectedCandidates.length} / 12）</legend>
          {available.map((asset) => {
            const isReference = mode === 'audio' && asset.id === reference
            const checked = candidates.includes(asset.id)
            return <label className="modal-check" key={asset.id}><input type="checkbox" checked={checked && !isReference}
              disabled={isReference || (!checked && candidates.length >= 12)} onChange={(event) => setCandidates(event.target.checked
                ? [...candidates, asset.id] : candidates.filter((id) => id !== asset.id))}/>{asset.name}</label>
          })}
        </fieldset>}
      <footer><button className="btn primary" disabled={Boolean(busy) || !selectedCandidates.length || (mode === 'text' ? !text.trim() : !reference)}>计算相似度</button></footer>
    </form>}
    {busy && <p role="status">{busy} <button className="btn" onClick={() => void api.cancel('clap')}>停止</button></p>}
    {error && <p role="alert" className="form-error">{error}</p>}
    {rank && <section>
      <h3>余弦相似度</h3>
      {rank.skipped.length > 0 && <p>有 {rank.skipped.length} 项音频无法读取。</p>}
      {rank.matches.map((match) => <div className="library-record" key={match.id}>
        <button type="button" className="btn" onClick={() => onSelect(match.id)}>{project.assets.find((asset) => asset.id === match.id)?.name}</button>
        <span>{match.score.toFixed(3)}</span>
      </div>)}
    </section>}
  </LibraryDialog>
}
