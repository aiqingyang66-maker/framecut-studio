import { useEffect, useState, type FormEvent } from 'react'
import { Bot, Check, FolderOpen, Settings2, X } from 'lucide-react'
import { defaultSettings, type Settings as Config, type Bridge } from '../shared/bridge'
import { capabilityGroups, capabilityStatus } from '../shared/capabilities'

export function Settings({ api, onClose, onSaved }: { api: Bridge; onClose: () => void; onSaved: () => void }) {
  const [data, setData] = useState<Config>(defaultSettings)
  const [hasKey, setHasKey] = useState(false)
  const [key, setKey] = useState('')
  const [clear, setClear] = useState(false)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(true)
  const [page, setPage] = useState<'model' | 'capabilities'>('model')
  const change = <K extends keyof Config>(field: K, value: Config[K]) => setData((old) => ({ ...old, [field]: value }))
  useEffect(() => {
    void api.settings().then(({ hasKey, ...settings }) => { setHasKey(hasKey); setData(settings) })
      .catch((error: Error) => setError(error.message)).finally(() => setSaving(false))
  }, [api])
  async function save(event: FormEvent) {
    event.preventDefault()
    setSaving(true)
    setError('')
    try {
      await api.saveSettings(data, key, clear)
      onSaved()
    } catch (error) {
      setError((error as Error).message)
      setSaving(false)
    }
  }
  async function choose(kind: 'exe' | 'model') {
    try {
      const path = await api.pickWhisper(kind)
      if (path) change(kind === 'exe' ? 'whisperExe' : 'whisperModel', path)
    } catch (error) {
      setError((error as Error).message)
    }
  }
  return <div className="modal-backdrop">
    <form className={`settings-modal ${page === 'capabilities' ? 'settings-wide' : ''}`} onSubmit={save} aria-label="设置">
      <div className="modal-title"><span><Settings2 size={19}/> 设置</span><button type="button" className="icon-btn" title="关闭设置" onClick={onClose}><X size={19}/></button></div>
      <nav className="settings-nav" aria-label="设置分类">
        <button type="button" className="btn" aria-pressed={page === 'capabilities'} onClick={() => setPage('capabilities')}>AI 能力</button>
        <button type="button" className="btn" aria-pressed={page === 'model'} onClick={() => setPage('model')}>模型接入</button>
      </nav>
      {page === 'capabilities' ? <div className="capability-groups">
        {capabilityGroups.map(({ title, capabilities }) => <table className="capability-table" key={title}>
          <caption>{title}</caption>
          <thead><tr><th scope="col">能力</th><th scope="col">状态</th><th scope="col">模型与功能</th></tr></thead>
          <tbody>{capabilities.map((capability) => {
            const { status, detail, configurable } = capabilityStatus(capability, data)
            return <tr key={capability[0]}>
              <th scope="row">{capability[0]}</th>
              <td><span className="capability-state" data-status={status}>{status}</span></td>
              <td><div className="capability-detail">
                <span>{detail}</span>
                {configurable && <button type="button" className="btn" onClick={() => setPage('model')}>配置</button>}
              </div></td>
            </tr>
          })}</tbody>
        </table>)}
      </div> : <>
      <h3><Bot size={16}/> 模型接入</h3>
      <label><span>OpenAI 兼容 API 基址</span><input value={data.apiBase} onChange={(e) => change('apiBase', e.target.value)} placeholder="https://api.example.com/v1"/></label>
      <label><span>模型名</span><input value={data.model} onChange={(e) => change('model', e.target.value)} placeholder="供应商提供的模型 ID"/></label>
      <label><span>API Key</span><input type="password" value={key} onChange={(e) => setKey(e.target.value)}
        placeholder={hasKey ? '已保存 · 留空保留当前基址的密钥' : '本机服务无需密钥时可留空'}/></label>
      {hasKey && <label className="modal-check"><input type="checkbox" checked={clear} onChange={(e) => setClear(e.target.checked)}/> 清除已保存的密钥</label>}
      <label className="modal-check"><input type="checkbox" checked={data.allowFrames} onChange={(e) => change('allowFrames', e.target.checked)}/>
        允许将相关视频截图发送给模型</label>
      <h3>本地转录 · whisper.cpp（可选）</h3>
      <label><span>whisper CLI</span><div className="modal-path"><input readOnly value={data.whisperExe} placeholder="选择 whisper-cli.exe"/><button type="button" className="icon-btn" onClick={() => void choose('exe')} title="选择转录程序"><FolderOpen size={16}/></button></div></label>
      <label><span>模型文件</span><div className="modal-path"><input readOnly value={data.whisperModel} placeholder="选择模型 .bin 文件"/><button type="button" className="icon-btn" onClick={() => void choose('model')} title="选择转录模型"><FolderOpen size={16}/></button></div></label>
      </>}
      {error && <p className="form-error">{error}</p>}
      <footer><button type="button" className="btn" onClick={onClose}>取消</button><button className="btn primary" disabled={saving}><Check size={16}/> 保存</button></footer>
    </form>
  </div>
}
