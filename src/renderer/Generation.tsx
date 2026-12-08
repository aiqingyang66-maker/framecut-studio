import { useEffect, useState, type FormEvent } from 'react'
import { Sparkles, X } from 'lucide-react'
import type { Bridge } from '../shared/bridge'
import {
  generationGroups, generationOperations, referenceTypes,
  type GeneratedFile, type GenerationOperation, type GenerationProgress, type GenerationReference, type ReferenceKind,
} from '../shared/generation'
import type { Asset } from '../shared/project'

export type GenerationPage = 'create' | 'connection'
const progressText: Record<GenerationProgress['status'], string> = {
  queued: '服务端排队中', running: '服务端生成中', downloading: '正在下载结果',
  importing: '正在准备可导入素材', cancelling: '正在确认服务端取消',
}
const formatError = (error: unknown) => String(error instanceof Error ? error.message : error)
  .replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '')

export function Generation({ api, initialPage, onClose, onImport }: {
  api: Bridge; initialPage: GenerationPage; onClose: () => void; onImport: (asset: Asset) => void;
}) {
  const [page, setPage] = useState(initialPage)
  const [enabled, setEnabled] = useState(false)
  const [base, setBase] = useState('')
  const [configured, setConfigured] = useState(false)
  const [hasKey, setHasKey] = useState(false)
  const [key, setKey] = useState('')
  const [clear, setClear] = useState(false)
  const [working, setWorking] = useState<'load' | 'check' | 'save' | 'pick' | 'generate' | 'export' | null>('load')
  const [supported, setSupported] = useState<GenerationOperation[] | null>(null)
  const [operation, setOperation] = useState<GenerationOperation | ''>('')
  const [prompt, setPrompt] = useState('')
  const [references, setReferences] = useState<Partial<Record<ReferenceKind, GenerationReference>>>({})
  const [progress, setProgress] = useState<GenerationProgress | null>(null)
  const [cancelling, setCancelling] = useState(false)
  const [result, setResult] = useState<GeneratedFile | null>(null)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const definition = operation ? generationOperations[operation] : undefined
  const selectedKinds: readonly ReferenceKind[] = definition?.inputs ?? []

  useEffect(() => {
    let current = true
    void api.generationSettings().then((config) => {
      if (!current) return
      setEnabled(config.enabled)
      setBase(config.base)
      setHasKey(config.hasKey)
      setConfigured(config.enabled)
    }).catch((error) => { if (current) setError(formatError(error)) })
      .finally(() => { if (current) setWorking(null) })
    return () => { current = false }
  }, [api])
  useEffect(() => api.onGenerationProgress(setProgress), [api])

  async function execute(kind: NonNullable<typeof working>, action: () => Promise<void>) {
    if (working) return
    setWorking(kind)
    setError('')
    setMessage('')
    try { await action() } catch (error) { setError(formatError(error)) }
    finally { setWorking(null) }
  }
  async function loadCapabilities() {
    setSupported(null)
    const available = await api.generationCapabilities()
    setSupported(available)
    setOperation((previous) => previous && available.includes(previous) ? previous : '')
  }
  function submit(event: FormEvent) {
    event.preventDefault()
    if (page === 'connection') {
      void execute('save', async () => {
        await api.saveGenerationSettings({ enabled, base }, key, clear)
        const config = await api.generationSettings()
        setEnabled(config.enabled)
        setBase(config.base)
        setHasKey(config.hasKey)
        setKey('')
        setClear(false)
        setConfigured(config.enabled)
        setSupported(null)
        setMessage(config.enabled ? '连接已保存。请在生成任务页查询支持的能力。' : '生成服务已关闭')
      })
      return
    }
    if (!operation || !supported?.includes(operation) || selectedKinds.some((kind) => !references[kind])) return
    void execute('generate', async () => {
      setProgress(null)
      setCancelling(false)
      setResult(null)
      const inputs = Object.fromEntries(selectedKinds.map((kind) => [kind, references[kind]!.id]))
      const output = await api.startGeneration({ operation, prompt, references: inputs })
      if (output.asset) onImport(output.asset)
      setResult(output.file)
      if (output.importError) setError(`导入失败，可以保存原始文件。\n${output.importError}`)
      else setMessage(output.asset ? '已导入素材库' : 'GLB 已生成，可以保存原始文件')
    })
  }
  function stop() {
    setCancelling(true)
    void api.cancelGeneration().catch((error) => {
      setCancelling(false)
      setError(formatError(error))
    })
  }

  return <div className="modal-backdrop">
    <form className="settings-modal" onSubmit={submit} role="dialog" aria-modal="true" aria-label="AI 生成">
      <div className="modal-title"><span><Sparkles size={19}/> AI 生成</span>
        <button type="button" className="icon-btn" title="关闭生成窗口" disabled={Boolean(working)} onClick={onClose}><X size={19}/></button>
      </div>
      <nav className="settings-nav" aria-label="生成分类">
        <button type="button" className="btn" disabled={Boolean(working)} aria-pressed={page === 'create'} onClick={() => setPage('create')}>生成任务</button>
        <button type="button" className="btn" disabled={Boolean(working)} aria-pressed={page === 'connection'} onClick={() => setPage('connection')}>连接设置</button>
      </nav>
      <fieldset className="model-fields generation-fields" disabled={Boolean(working)}>
        {page === 'connection' ? <>
          <label className="modal-check"><input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)}/> 启用外部生成服务</label>
          <label><span>FrameCut Generation API v1 基址</span>
            <input value={base} onChange={(e) => setBase(e.target.value)} maxLength={2048} placeholder="https://service.example.com/framecut/v1/"/>
          </label>
          <label><span>生成服务密钥</span>
            <input type="password" value={key} onChange={(e) => setKey(e.target.value)} maxLength={4096}
              placeholder={hasKey ? '已保存 · 留空保留同一地址的密钥' : '无需验证的服务可留空'}/>
          </label>
          {hasKey && <label className="modal-check"><input type="checkbox" checked={clear} onChange={(e) => setClear(e.target.checked)}/> 清除已保存的密钥</label>}
          <p className="review-help">服务需实现 FrameCut Generation API v1。提交生成任务时，输入文字和所选参考文件将发送到该服务。</p>
        </> : <>
          {working !== 'load' && !configured && <p className="review-help">生成服务默认关闭。请先在连接设置填写并启用兼容服务。</p>}
          {configured && <>
            <button type="button" className="btn" onClick={() => void execute('check', loadCapabilities)}>查询服务能力</button>
            {supported && !supported.length && <p className="review-help">服务未声明支持的生成能力。</p>}
          </>}
          {!!supported?.length && <>
            <label><span>生成类型</span>
              <select value={operation} onChange={(e) => {
                setOperation(e.target.value as GenerationOperation | '')
                setReferences({})
                setPrompt('')
                setMessage('')
                setError('')
              }}>
                <option value="">选择服务支持的生成类型</option>
                {generationGroups.map(({ label, operations }) => {
                  const available = operations.filter((item) => supported.includes(item))
                  return available.length > 0 && <optgroup key={label} label={label}>
                    {available.map((item) => <option key={item} value={item}>{generationOperations[item].label}</option>)}
                  </optgroup>
                })}
              </select>
            </label>
            {definition && <label><span>{definition.prompt}</span><textarea rows={4} maxLength={8000} value={prompt}
              required={operation !== 'avatar' && operation !== 'lip-sync'} onChange={(e) => setPrompt(e.target.value)}/></label>}
            {selectedKinds.map((kind) => <div className="generation-file" key={kind}>
              <button type="button" className="btn" onClick={() => void execute('pick', async () => {
                const file = await api.pickGenerationReference(kind)
                if (file) setReferences((old) => ({ ...old, [kind]: file }))
              })}>选择{referenceTypes[kind].label}</button>
              <span title={references[kind]?.name}>{references[kind]?.name ?? Object.keys(referenceTypes[kind].formats).join(' / ')}</span>
            </div>)}
            {selectedKinds.length > 0 && <p className="review-help">参考文件合计最多 12 MiB。请选择有权发送的内容。</p>}
            {operation === 'voice-clone' && <p className="review-help">请使用你自己的声音，或获得声音所有者授权的录音。</p>}
          </>}
        </>}
      </fieldset>
      {working === 'check' && <p role="status">正在查询服务能力…</p>}
      {working === 'generate' && <p role="status">
        {cancelling ? progressText.cancelling : progress ? progressText[progress.status] : '正在提交任务'}
        {!cancelling && progress?.progress !== undefined && ` · ${Math.round(progress.progress * 100)}%`}
      </p>}
      {message && <p role="status">{message}</p>}
      {error && <p className="modal-error" role="alert">{error}</p>}
      <footer>
        {page === 'create' && result && <button type="button" className="btn" disabled={Boolean(working)} onClick={() => void execute('export', async () => {
          const path = await api.saveGeneratedFile(result.id)
          if (path) setMessage(`已保存 ${result.name}`)
        })}>保存原始文件</button>}
        {working === 'generate' && <button type="button" className="btn" disabled={cancelling} onClick={stop}>取消任务</button>}
        {page === 'connection' && <button className="btn primary" disabled={Boolean(working)}>保存连接</button>}
        {page === 'create' && operation && working !== 'generate' && <button className="btn primary"
          disabled={Boolean(working) || selectedKinds.some((kind) => !references[kind])}>提交生成</button>}
      </footer>
    </form>
  </div>
}
