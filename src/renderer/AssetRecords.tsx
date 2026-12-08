import { useState, type FormEvent, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { assetRecordSchema, catalogSchema, type Catalog, type NamedRecord } from '../shared/asset-records'
import { clamp, readProject, type Asset, type Project } from '../shared/project'
import { timecode } from './format'

export function LibraryDialog({ title, children, onClose, closeDisabled }: {
  title: string; children: ReactNode; onClose: () => void; closeDisabled?: boolean
}) {
  return <div className="modal-backdrop">
    <section className="settings-modal settings-wide library-dialog" role="dialog" aria-modal="true" aria-label={title}>
      <header className="modal-title"><span>{title}</span><button type="button" className="icon-btn" aria-label="关闭" disabled={closeDisabled} onClick={onClose}><X size={19}/></button></header>
      {children}
    </section>
  </div>
}

function NameList({ title, rows, onChange }: { title: string; rows: NamedRecord[]; onChange: (rows: NamedRecord[]) => void }) {
  const [name, setName] = useState('')
  return <section>
    <h3>{title}</h3>
    {rows.map((item) => <div className="library-record" key={item.id}>
      <input aria-label={`${title}名称`} required maxLength={120} value={item.name}
        onChange={(event) => onChange(rows.map((row) => row.id === item.id ? { ...row, name: event.target.value } : row))}/>
      <input aria-label={`${title}备注`} placeholder="备注" maxLength={2000} value={item.notes}
        onChange={(event) => onChange(rows.map((row) => row.id === item.id ? { ...row, notes: event.target.value } : row))}/>
      <button type="button" className="btn" onClick={() => onChange(rows.filter((row) => row.id !== item.id))}>删除</button>
    </div>)}
    <div className="library-record">
      <input aria-label={`新增${title}名称`} maxLength={120} value={name} placeholder={`新增${title}名称`} onChange={(event) => setName(event.target.value)}/>
      <button type="button" className="btn" disabled={!name.trim() || rows.length >= 500}
        onClick={() => { onChange([...rows, { id: crypto.randomUUID(), name: name.trim(), notes: '' }]); setName('') }}>添加</button>
    </div>
  </section>
}

export function AssetRecords({ project, asset, sourceTime, onClose, onSave, onLocate }: {
  project: Project; asset?: Asset; sourceTime?: number;
  onClose: () => void; onSave: (project: Project) => void; onLocate: (time: number) => void
}) {
  const [catalog, setCatalog] = useState<Catalog>(project.catalog ?? { people: [], programs: [] })
  const [record, setRecord] = useState(asset?.record ?? { notes: '', scenes: [], people: [] })
  const [assetName, setAssetName] = useState(asset?.name ?? '')
  const [sceneTime, setSceneTime] = useState(sourceTime === undefined || !asset
    ? '0' : String(Math.min(asset.duration, Math.round(sourceTime * 1000) / 1000)))
  const [sceneText, setSceneText] = useState('')
  const [error, setError] = useState('')
  function save(event: FormEvent) {
    event.preventDefault()
    try {
      const nextCatalog = catalogSchema.parse(catalog)
      const peopleIds = new Set(catalog.people.map((person) => person.id))
      const programIds = new Set(catalog.programs.map((program) => program.id))
      const assets = project.assets.map((item) => {
        const selected = item.id === asset?.id
        const data = selected ? record : item.record
        if (!data) return item
        return {
          ...item, name: selected ? assetName.trim() : item.name,
          record: assetRecordSchema.parse({
            ...data, people: data.people.filter((id) => peopleIds.has(id)),
            program: data.program && programIds.has(data.program) ? data.program : undefined,
          }),
        }
      })
      onSave(readProject({ ...project, assets, catalog: nextCatalog }))
    } catch (error) {
      setError(error instanceof Error && error.name !== 'ZodError' ? error.message : '请填写有效的名称、关联和场记时间')
    }
  }
  return <LibraryDialog title="素材档案与人物库" onClose={onClose}>
    <form onSubmit={save} className="library-content">
      <NameList title="人物" rows={catalog.people} onChange={(people) => setCatalog({ ...catalog, people })}/>
      <NameList title="节目" rows={catalog.programs} onChange={(programs) => setCatalog({ ...catalog, programs })}/>
      {asset && <section>
        <h3>当前素材档案</h3>
        {asset.provenance && <label>来源与署名
          <textarea readOnly rows={3} value={[
            asset.provenance.title, asset.provenance.creator, asset.provenance.provider, asset.provenance.license,
            asset.provenance.sourceUrl, asset.provenance.licenseUrl, asset.provenance.preview && 'Freesound MP3 预览音频',
            '已转换文件格式以供剪辑',
          ].filter(Boolean).join(' · ')}/>
        </label>}
        <label>素材名<input required maxLength={300} value={assetName} onChange={(event) => setAssetName(event.target.value)}/></label>
        <label>备注<textarea maxLength={8000} rows={3} value={record.notes} onChange={(event) => setRecord({ ...record, notes: event.target.value })}/></label>
        <label>所属节目<select value={record.program ?? ''} onChange={(event) => setRecord({ ...record, program: event.target.value || undefined })}>
          <option value="">未关联</option>
          {catalog.programs.map((program) => <option key={program.id} value={program.id}>{program.name}</option>)}
        </select></label>
        {!!catalog.people.length && <fieldset className="library-people"><legend>出场人物</legend>
          {catalog.people.map((person) => <label className="modal-check" key={person.id}><input type="checkbox" checked={record.people.includes(person.id)}
            onChange={(event) => setRecord({ ...record, people: event.target.checked ? [...record.people, person.id] : record.people.filter((id) => id !== person.id) })}/>{person.name}</label>)}
        </fieldset>}
        <h3>场记</h3>
        {[...record.scenes].sort((a, b) => a.time - b.time).map((scene) => <div className="library-record" key={scene.id}>
          <button type="button" className="btn" title="在时间线上定位" onClick={() => onLocate(scene.time)}>{timecode(scene.time)}</button>
          <input className="scene-time" aria-label="修改场记时间（秒）" type="number" min="0" max={asset.duration} step="any"
            defaultValue={scene.time} key={scene.time} onBlur={(event) => {
              const value = event.currentTarget.valueAsNumber
              if (!Number.isFinite(value) || value < 0 || value > asset.duration) { event.currentTarget.value = String(scene.time); return }
              if (value !== scene.time) setRecord({ ...record, scenes: record.scenes.map((item) => item.id === scene.id ? { ...item, time: value } : item) })
            }}/>
          <input aria-label="场记内容" required maxLength={2000} value={scene.text}
            onChange={(event) => setRecord({ ...record, scenes: record.scenes.map((item) => item.id === scene.id ? { ...item, text: event.target.value } : item) })}/>
          <button type="button" className="btn" onClick={() => setRecord({ ...record, scenes: record.scenes.filter((item) => item.id !== scene.id) })}>删除</button>
        </div>)}
        <div className="library-record">
          <input className="scene-time" aria-label="源素材时间（秒）" type="number" min="0" max={asset.duration} step="any" value={sceneTime}
            onChange={(event) => setSceneTime(event.target.value)}/>
          <input aria-label="新增场记内容" placeholder="源素材时间（秒）对应的场记" maxLength={2000} value={sceneText} onChange={(event) => setSceneText(event.target.value)}/>
          <button type="button" className="btn" disabled={!sceneText.trim() || !sceneTime || Number(sceneTime) < 0 || Number(sceneTime) > asset.duration || record.scenes.length >= 1000} onClick={() => {
            setRecord({ ...record, scenes: [...record.scenes, { id: crypto.randomUUID(), time: clamp(Number(sceneTime), 0, asset.duration), text: sceneText.trim() }] })
            setSceneText('')
          }}>添加</button>
        </div>
      </section>}
      {error && <p role="alert" className="form-error">{error}</p>}
      <footer><button type="button" className="btn" onClick={onClose}>取消</button><button className="btn primary">应用到工程</button></footer>
    </form>
  </LibraryDialog>
}
