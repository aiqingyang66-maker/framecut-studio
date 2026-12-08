import { useEffect, useState, type FormEvent } from 'react'
import { Bot, Check, FolderOpen, Plug, Settings2, X } from 'lucide-react'
import { defaultSettings, isModelConfigured, supportsGeminiVideo, transcriptionProvider, type Settings as Config, type Bridge, type DefaultPerception } from '../shared/bridge'
import { capabilityGroups, capabilityStatus } from '../shared/capabilities'
import { mediaModelFields, type ConfiguredMediaModels } from '../shared/media-edit'

const mediaFields = {
  u2netPython: ['U²-Net Python', '选择已安装依赖的 python.exe'],
  u2netModel: ['U²-Net 模型', '选择 u2netp.onnx'],
  spleeterExe: ['sherpa-onnx 程序', '选择 sherpa-onnx-offline-source-separation.exe'],
  spleeterModelDir: ['Spleeter 模型目录', '选择含两个 .fp16.onnx 的目录'],
  superresPython: ['超分辨率 Python', '选择安装 opencv-contrib-python-headless 的 python.exe'],
  superresModel: ['FSRCNN 2× 模型', '选择 FSRCNN_x2.pb'],
} as const

export function Settings({ api, onClose, onSaved, onOpenGeneration }: {
  api: Bridge; onClose: () => void; onSaved: () => void; onOpenGeneration: () => void;
}) {
  const [data, setData] = useState<Config>(defaultSettings)
  const [hasKey, setHasKey] = useState(false)
  const [hasSenseVoice, setHasSenseVoice] = useState(false)
  const [generationEnabled, setGenerationEnabled] = useState(false)
  const [hasClap, setHasClap] = useState(false)
  const [mediaModels, setMediaModels] = useState<ConfiguredMediaModels>()
  const [defaultPerception, setDefaultPerception] = useState<DefaultPerception>({ faceModels: false, speakerModel: false })
  const [key, setKey] = useState('')
  const [clear, setClear] = useState(false)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(true)
  const [checking, setChecking] = useState(false)
  const [passed, setPassed] = useState(false)
  const [localCheck, setLocalCheck] = useState<'faces' | 'speakers' | 'faster-whisper' | null>(null)
  const [page, setPage] = useState<'model' | 'capabilities' | 'media'>('model')
  const change = <K extends keyof Config>(field: K, value: Config[K]) => {
    setData((old) => ({ ...old, [field]: value }))
    setPassed(false)
    setError('')
    setLocalCheck(null)
  }
  useEffect(() => {
    void api.clapStatus().then(({ ready }) => setHasClap(ready)).catch(() => setHasClap(false))
    void api.settings().then(({ hasKey, hasSenseVoice, mediaModels, defaultPerception, ...settings }) => {
      setHasKey(hasKey)
      setHasSenseVoice(hasSenseVoice)
      setMediaModels(mediaModels)
      setDefaultPerception(defaultPerception)
      setData(settings)
    })
      .catch((error: Error) => setError(error.message)).finally(() => setSaving(false))
  }, [api])
  useEffect(() => {
    void api.generationSettings().then(({ enabled }) => setGenerationEnabled(enabled)).catch(() => {})
  }, [api])
  async function save(event: FormEvent) {
    event.preventDefault()
    if (saving || checking) return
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
  async function chooseLocal(kind: 'python' | 'models' | 'faster-whisper') {
    try {
      const path = await api.pickPerception(kind)
      if (path) change(kind === 'python' ? 'localPython' : kind === 'models' ? 'perceptionModels' : 'fasterWhisperModel', path)
    } catch (error) {
      setError((error as Error).message)
    }
  }
  async function testLocal(kind: 'faces' | 'speakers' | 'faster-whisper') {
    setChecking(true)
    setLocalCheck(null)
    setError('')
    try {
      await api.testPerception(data, kind)
      setLocalCheck(kind)
    } catch (error) {
      setError((error as Error).message)
    } finally {
      setChecking(false)
    }
  }
  async function test() {
    setChecking(true)
    setPassed(false)
    setError('')
    try {
      await api.testModel(data, key, clear)
      setPassed(true)
    } catch (error) {
      setError((error as Error).message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, ''))
    } finally {
      setChecking(false)
    }
  }
  function close() {
    if (checking) void api.cancel('model-test')
    onClose()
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
      <div className="modal-title"><span><Settings2 size={19}/> 设置</span><button type="button" className="icon-btn" title="关闭设置" onClick={close}><X size={19}/></button></div>
      <nav className="settings-nav" aria-label="设置分类">
        <button type="button" className="btn" aria-pressed={page === 'capabilities'} onClick={() => setPage('capabilities')}>AI 能力</button>
        <button type="button" className="btn" aria-pressed={page === 'model'} onClick={() => setPage('model')}>模型接入</button>
        <button type="button" className="btn" disabled={saving || checking} onClick={onOpenGeneration}>生成接入</button>
        <button type="button" className="btn" aria-pressed={page === 'media'} onClick={() => setPage('media')}>本地素材模型</button>
      </nav>
      {page === 'capabilities' ? <div className="capability-groups">
        {capabilityGroups.map(({ title, capabilities }) => <table className="capability-table" key={title}>
          <caption>{title}</caption>
          <thead><tr><th scope="col">能力</th><th scope="col">状态</th><th scope="col">模型与功能</th></tr></thead>
          <tbody>{capabilities.map((capability) => {
            const { status, detail, configurable, mediaConfig } = capabilityStatus(capability, data, hasSenseVoice, generationEnabled, hasClap, mediaModels, localCheck, defaultPerception)
            return <tr key={capability[0]}>
              <th scope="row">{capability[0]}</th>
              <td><span className="capability-state" data-status={status}>{status}</span></td>
              <td><div className="capability-detail">
                <span>{detail}</span>
                {configurable && <button type="button" className="btn"
                  onClick={capability[1] === 'generation' ? onOpenGeneration : () => setPage(mediaConfig ? 'media' : 'model')}>配置</button>}
              </div></td>
            </tr>
          })}</tbody>
        </table>)}
      </div> : page === 'media' ? <fieldset className="model-fields" disabled={saving || checking}>
        <p className="review-help">安装方式见项目 README 的「本地素材模型」。程序使用 CPU 在本机处理素材。</p>
        {mediaModelFields.map((field) => <label key={field}><span>{mediaFields[field][0]}</span>
          <div className="modal-path"><input readOnly value={data[field] ?? ''} placeholder={mediaFields[field][1]}/>
            <button type="button" className="icon-btn" aria-label={mediaFields[field][1]} onClick={async () => {
              try {
                const path = await api.pickMediaModel(field)
                if (path) change(field, path)
              } catch (error) { setError((error as Error).message) }
            }}><FolderOpen size={16}/></button>
            <button type="button" className="btn" disabled={!data[field]} onClick={() => change(field, '')}>清除</button>
          </div>
        </label>)}
      </fieldset> : <>
      <h3><Bot size={16}/> 模型接入</h3>
      <fieldset className="model-fields" disabled={saving || checking}>
      <label><span>主模型接口</span><select value={data.modelProvider} onChange={(event) => change('modelProvider', event.target.value as Config['modelProvider'])}>
        <option value="openai">OpenAI 兼容 API</option>
        <option value="claude-code">本机 Claude Code</option>
      </select></label>
      {data.modelProvider === 'openai' ? <>
      <label><span>OpenAI 兼容 API 基址</span><input value={data.apiBase} onChange={(e) => change('apiBase', e.target.value)} placeholder="https://api.example.com/v1"/></label>
      <label><span>模型名</span><input value={data.model} onChange={(e) => change('model', e.target.value)} placeholder="供应商提供的模型 ID"/></label>
      <label><span>API Key</span><input type="password" value={key} onChange={(e) => { setKey(e.target.value); setPassed(false); setError('') }}
        placeholder={hasKey ? '已保存 · 留空保留当前基址的密钥' : '本机服务无需密钥时可留空'}/></label>
      {hasKey && <label className="modal-check"><input type="checkbox" checked={clear} onChange={(e) => { setClear(e.target.checked); setPassed(false); setError('') }}/> 清除已保存的密钥</label>}
      <label className="modal-check"><input type="checkbox" checked={data.allowFrames} onChange={(e) => change('allowFrames', e.target.checked)}/>
        允许将相关视频截图发送给模型</label>
      {supportsGeminiVideo(data) && <label className="modal-check">
        <input type="checkbox" checked={data.allowVideo} onChange={(e) => change('allowVideo', e.target.checked)}/>
        允许在对话中手动附上选中视频的前 20 秒（含原声）
      </label>}
      </> : <>
        <p className="review-help">使用本机已登录的原生 Claude Code。安装后把 claude 加入 PATH 并重启应用。当前此接口处理文字和剪辑工具。</p>
        <label><span>Claude 模型（选填）</span><input value={data.claudeModel} onChange={(e) => change('claudeModel', e.target.value)}
          placeholder="留空使用 Claude Code 默认模型"/></label>
      </>}
      </fieldset>
      <div className="model-test">
        <button type="button" className="btn" disabled={saving || (!checking && !isModelConfigured(data))}
          onClick={() => checking ? void api.cancel('model-test') : void test()}><Plug size={15}/>{checking ? '停止测试' : '测试连接'}</button>
        {checking && <span role="status">正在请求测试工具…</span>}
        {passed && <span className="connection-passed" role="status"><Check size={14}/> 连接和工具调用正常</span>}
      </div>
      <h3>本地转录</h3>
      <label><span>语音识别引擎</span><select value={data.transcriptionProvider}
        disabled={saving || checking} onChange={(event) => change('transcriptionProvider', event.target.value as Config['transcriptionProvider'])}>
        <option value="auto">自动（沿用已有 Whisper 配置）</option>
        <option value="sensevoice">SenseVoiceSmall（离线 CPU）</option>
        <option value="whisper-cpp">whisper.cpp</option>
        <option value="faster-whisper">faster-whisper（本地 CUDA）</option>
      </select></label>
      {transcriptionProvider(data) === 'sensevoice' ? <p className="review-help">{hasSenseVoice
        ? '已找到 SenseVoiceSmall。支持普通话、粤语、英语、日语和韩语，生成带时间的字幕段。'
        : '未找到 SenseVoiceSmall。请使用完整 Windows 便携版，或在源码目录运行 npm run models:download。'}</p> : transcriptionProvider(data) === 'whisper-cpp' ? <>
      <label><span>whisper CLI</span><div className="modal-path"><input readOnly value={data.whisperExe} placeholder="选择 whisper-cli.exe"/><button type="button" className="icon-btn" onClick={() => void choose('exe')} title="选择转录程序"><FolderOpen size={16}/></button></div></label>
      <label><span>模型文件</span><div className="modal-path"><input readOnly value={data.whisperModel} placeholder="选择模型 .bin 文件"/><button type="button" className="icon-btn" onClick={() => void choose('model')} title="选择转录模型"><FolderOpen size={16}/></button></div></label>
      </> : <label><span>CUDA 模型文件夹</span><div className="modal-path"><input readOnly value={data.fasterWhisperModel} placeholder="选择本地 medium 或 large-v3 模型文件夹"/><button type="button" className="icon-btn" disabled={checking} onClick={() => void chooseLocal('faster-whisper')} title="选择 CUDA 模型"><FolderOpen size={16}/></button></div></label>}
      <h3>本地感知</h3>
      <label><span>本地 Python</span><div className="modal-path"><input readOnly value={data.localPython} placeholder="选择虚拟环境中的 python.exe"/><button type="button" className="icon-btn" disabled={checking} onClick={() => void chooseLocal('python')} title="选择 Python"><FolderOpen size={16}/></button></div></label>
      <label><span>感知模型文件夹</span><div className="modal-path">
        <input readOnly value={data.perceptionModels} placeholder={defaultPerception.faceModels || defaultPerception.speakerModel
          ? '使用默认模型文件夹' : '选择包含 YuNet、SFace 或 CAMPPlus 的文件夹'}/>
        <button type="button" className="icon-btn" disabled={checking} onClick={() => void chooseLocal('models')} title="选择感知模型"><FolderOpen size={16}/></button>
        {data.perceptionModels && <button type="button" className="btn" disabled={checking} onClick={() => change('perceptionModels', '')}>恢复默认</button>}
      </div></label>
      <div className="model-test">
        <button type="button" className="btn" disabled={saving || checking || !data.localPython || (!data.perceptionModels && !defaultPerception.faceModels)} onClick={() => void testLocal('faces')}>测试人脸模型</button>
        <button type="button" className="btn" disabled={saving || checking || (!data.perceptionModels && !defaultPerception.speakerModel) || !hasSenseVoice} onClick={() => void testLocal('speakers')}>测试说话人模型</button>
        {transcriptionProvider(data) === 'faster-whisper' && <button type="button" className="btn"
          disabled={saving || checking || !data.localPython || !data.fasterWhisperModel} onClick={() => void testLocal('faster-whisper')}>测试 CUDA 推理</button>}
        {checking && <button type="button" className="btn" onClick={() => void api.cancel('model-test')}>停止测试</button>}
        {localCheck && <span className="connection-passed" role="status">
          {localCheck === 'faces' ? 'YuNet 和 SFace 已通过本机推理测试' :
            localCheck === 'speakers' ? 'CAMPPlus 已通过本机推理测试' : 'faster-whisper 已通过 CUDA 推理测试'}
        </span>}
      </div>
      </>}
      {error && <p className="form-error" role="alert">{error}</p>}
      <footer><button type="button" className="btn" onClick={close}>取消</button><button className="btn primary" disabled={saving || checking}><Check size={16}/> 保存</button></footer>
    </form>
  </div>
}
