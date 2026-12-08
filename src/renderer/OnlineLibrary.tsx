import { useState, type FormEvent } from 'react'
import type { Bridge } from '../shared/bridge'
import type { OnlineKind, OnlineResult } from '../shared/online'
import type { Asset } from '../shared/project'
import { LibraryDialog } from './AssetRecords'

const kinds: Record<OnlineKind, string> = { sound: '音效', music: '配乐', image: '图片', video: '视频', reference: '资料' }
export const displayError = (error: unknown) => String(error instanceof Error ? error.message : error)
  .replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '')

export function OnlineLibrary({ api, onImport, onClose }: { api: Bridge; onImport: (asset: Asset) => void; onClose: () => void }) {
  const [kind, setKind] = useState<OnlineKind>('sound')
  const [source, setSource] = useState<'commons' | 'freesound'>('commons')
  const [query, setQuery] = useState('')
  const [token, setToken] = useState('')
  const [results, setResults] = useState<OnlineResult[] | null>(null)
  const [imported, setImported] = useState<string[]>([])
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const audio = kind === 'sound' || kind === 'music'
  async function run(label: string, action: () => Promise<void>) {
    setBusy(label)
    setError('')
    try { await action() } catch (error) { setError(displayError(error)) } finally { setBusy('') }
  }
  function search(event: FormEvent) {
    event.preventDefault()
    if (busy || !query.trim()) return
    setResults(null)
    void run('正在检索…', async () => {
      setResults(await api.searchOnline({ kind, query, source, token: audio && source === 'freesound' ? token : '' }))
      setImported([])
    })
  }
  return <LibraryDialog title="在线素材与资料" onClose={() => { if (!busy) onClose() }} closeDisabled={Boolean(busy)}>
    <form className="library-content" onSubmit={search}>
      <div className="library-actions">
        <label>类型<select value={kind} disabled={Boolean(busy)} onChange={(event) => { setKind(event.target.value as OnlineKind); setResults(null) }}>
          {Object.entries(kinds).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
        {audio && <label>素材来源<select value={source} disabled={Boolean(busy)} onChange={(event) => { setSource(event.target.value as typeof source); setResults(null) }}>
          <option value="commons">Wikimedia Commons</option><option value="freesound">Freesound</option>
        </select></label>}
        <label className="library-search">检索词<input required value={query} disabled={Boolean(busy)} maxLength={240} onChange={(event) => setQuery(event.target.value)}/></label>
      </div>
      {audio && source === 'freesound' && <label>Freesound API Token<input type="password" autoComplete="off" maxLength={400} disabled={Boolean(busy)}
        value={token} onChange={(event) => setToken(event.target.value)} placeholder="本次打开窗口内使用"/></label>}
      <button className="btn primary" disabled={Boolean(busy) || !query.trim()}>检索</button>
    </form>
    {busy && <p role="status">{busy}</p>}
    {error && <p role="alert" className="form-error">{error}</p>}
    {results?.length === 0 && <p role="status">没有检索到匹配结果。</p>}
    {results?.map((item) => <article className="library-hit" key={item.id}>
      <strong>{item.title}</strong>
      <p>{[item.provider, item.creator, item.license, item.preview && 'MP3 预览音频'].filter(Boolean).join(' · ')}</p>
      {item.description && <p>{item.description}</p>}
      <div className="library-actions">
        <button className="btn" disabled={Boolean(busy)} onClick={() => void run('正在打开来源…', () => api.openOnlineSource(item.id))}>打开来源与许可</button>
        {item.downloadable && <button className="btn" disabled={Boolean(busy) || imported.includes(item.id)}
          onClick={() => void run('正在下载并转换素材…', async () => {
            onImport(await api.fetchOnlineAsset(item.id))
            setImported((old) => [...old, item.id])
          })}>{imported.includes(item.id) ? '已加入素材库' : '下载到素材库'}</button>}
      </div>
    </article>)}
  </LibraryDialog>
}
