import {projectTools} from '../shared/project-capabilities'
import {groups,capId,native} from '../shared/catalog'
import { useEffect, useState, type FormEvent } from 'react'
import { Bot, Check, FolderOpen, Settings2, X } from 'lucide-react'
import { defaultSettings, type Settings as Config, type Bridge } from '../shared/bridge'

export function Settings({ api, onClose, onSaved }: { api: Bridge; onClose: () => void; onSaved: () => void }) {
  const [page,setPage]=useState('AI 能力')
  const pages=['账号','AI 能力','记忆','快捷键','渲染','通用','隐私']
  const [data, setData] = useState<Config>(defaultSettings)
  const [hasKey, setHasKey] = useState(false)
  const [key, setKey] = useState('')
  const [clear, setClear] = useState(false)
  const [checking,C]=useState(false),[promptResult,R]=useState('')
  const [probe,P]=useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(true)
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
    <form className="settings-modal" onSubmit={save} aria-label="设置">
      <div className="modal-title"><span><Settings2 size={19}/> 设置</span><button type="button" className="icon-btn" title="关闭设置" onClick={onClose}><X size={19}/></button></div>
      <div className="settings-layout"><nav aria-label="设置分类">{pages.map(n=><button key={n} type="button" aria-current={page===n?'page':undefined} onClick={()=>setPage(n)}>{n}</button>)}</nav>
      <div className="settings-content" key={page}>
      {page==='账号' && <><h2>本地工作区</h2><p>无需登录。通过自己的 API 或本机兼容服务接入模型。</p>      <h3><Bot size={16}/> 模型接入</h3>
      <label><span>OpenAI 兼容 API 基址</span><input value={data.apiBase} onChange={(e) => change('apiBase', e.target.value)} placeholder="https://api.example.com/v1"/></label>
      <label><span>模型名</span><input value={data.model} onChange={(e) => change('model', e.target.value)} placeholder="供应商提供的模型 ID"/></label>
      <label><span>API Key</span><input type="password" value={key} onChange={(e) => setKey(e.target.value)}
        placeholder={hasKey ? '已保存 · 留空保留当前基址的密钥' : '本机服务无需密钥时可留空'}/></label>
      {hasKey && <label className="modal-check"><input type="checkbox" checked={clear} onChange={(e) => setClear(e.target.checked)}/> 清除已保存的密钥</label>}
      <label className="modal-check"><input type="checkbox" checked={data.allowFrames} onChange={(e) => change('allowFrames', e.target.checked)}/>
        允许将相关视频截图发送给模型</label>
      <button type="button" className="btn" disabled={checking||saving} onClick={async()=>{C(true);R('');try{R(await api.promptCheck())}catch(e){R(String(e))}finally{C(false)}}}>{checking?'正在验证…':'验证已保存模型的提示词调用'}</button><p role="status">{promptResult}</p>
      <h3>本地能力工作台</h3><button className="btn" type="button" onClick={()=>void api.capPaths().then(paths=>setData(old=>({...old,...paths}))).catch(e=>setError(String(e)))}>识别本机已安装模型路径</button><label>Python 程序（留空使用 PATH）<input placeholder="python.exe 的绝对路径" value={data.pythonExe??''} onChange={e=>change('pythonExe',e.target.value)}/></label>
      <label>本地模型目录<input placeholder="包含 face / speaker 等模型子目录" value={data.modelsDir??''} onChange={e=>change('modelsDir',e.target.value)}/></label>
      <h3>外部能力适配器（可选，默认关闭）</h3><label>本机接口基址<input placeholder="http://127.0.0.1:端口" value={data.workerUrl??''} onChange={e=>{change('workerUrl',e.target.value);P('')}}/></label>
      <button type="button" className="btn" disabled={!data.workerUrl} onClick={()=>void api.capDiscover(data.workerUrl!).then(ids=>P('服务声明：'+ids.join(', '))).catch(e=>P(String(e)))}>探测能力</button><p>{probe}</p>
      <h3>本地转录 · whisper.cpp（可选）</h3>
      <label><span>whisper CLI</span><div className="modal-path"><input readOnly value={data.whisperExe} placeholder="选择 whisper-cli.exe"/><button type="button" className="icon-btn" onClick={() => void choose('exe')} title="选择转录程序"><FolderOpen size={16}/></button></div></label>
      <label><span>模型文件</span><div className="modal-path"><input readOnly value={data.whisperModel} placeholder="选择模型 .bin 文件"/><button type="button" className="icon-btn" onClick={() => void choose('model')} title="选择转录模型"><FolderOpen size={16}/></button></div></label>
</>}
      {page==='AI 能力' && <><h2>主 agent <small>理解需求、制定方案、调用下面的各项能力</small></h2>
      <div className="agent-current">现在用：　<strong>{data.model||'尚未配置'}</strong><button type="button" className="btn" onClick={()=>setPage('账号')}>去换模型</button></div>
      <div className="provider-line"><span>接入方式</span><span>可选模型</span></div><div className="provider-line"><b>API</b><span>OpenAI 兼容接口 · 自定义地址、模型名与 Key</span></div><div className="provider-line"><b>本机服务</b><span>本机兼容 API；订阅客户端尚未接入</span></div>
      <h2>能力列表 <small>共 {groups.reduce((n,[,rows])=>n+rows.length,0)} 项 · 以本版接入情况为准</small></h2>
      <p>内置功能由剪辑引擎执行，本地模型需自行安装，主 agent 使用上方配置的模型。</p>
      {groups.map(([title,rows])=><section key={title} className="cap-group"><h3>{title}</h3><table><thead><tr><th>能力</th><th>状态</th><th>可用模型 / 实现</th></tr></thead><tbody>{rows.map(([name,kind,detail])=><tr key={name}><td>{name}</td><td><span className={'cap-status '+(kind?'enabled':'')}>{native[capId(name)]?'本地入口':projectTools[capId(name)]?'本地已接入':!kind?'需适配器':kind==='本地模型'&&(!data.whisperExe||!data.whisperModel)||kind==='主 agent'&&(!data.model||!data.apiBase)?'待配置':'已接入'}</span></td><td>{native[capId(name)]?native[capId(name)][1]:projectTools[capId(name)]??(kind?<span className="cap-tag"><b>{kind}</b>{detail}</span>:'—')}</td></tr>)}</tbody></table></section>)}</>}
      {!['AI 能力','账号'].includes(page)&&<><h2>{page}</h2><p>{page==='记忆'?'对话保存在当前会话，不建立跨工程记忆。':page==='快捷键'?'Ctrl+S 保存　·　Ctrl+Shift+S 另存为　·　Ctrl+Z 撤销　·　Ctrl+Y 重做　·　空格 播放/暂停　·　Delete 删除选中元素':page==='渲染'?'导出 H.264 / AAC MP4，可选 720p、1080p、2160p 及 24–60 fps。画布比例在工程属性中设置。':page==='通用'?'FrameCut Studio · Windows 桌面版 · 中文界面':'模型会收到请求及相关工程数据。关闭截图开关后不会发送视频帧。'}</p>{page==='隐私'&&<label className="modal-check"><input type="checkbox" checked={data.allowFrames} onChange={e=>change('allowFrames',e.target.checked)}/>允许发送截图给模型</label>}</>}
      </div></div>
      {error && <p className="form-error">{error}</p>}
      <footer><button type="button" className="btn" onClick={onClose}>关闭</button><button className="btn primary" disabled={saving}><Check size={16}/> 保存</button></footer>
    </form>
  </div>
}
