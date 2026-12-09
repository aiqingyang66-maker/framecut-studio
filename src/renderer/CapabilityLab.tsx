import {useEffect,useState} from 'react'
import {projectTools} from '../shared/project-capabilities'
import {capId,native,deriveCaps,scans,groups} from '../shared/catalog'
import type {Bridge,CapInput,CapResult} from '../shared/bridge'
import type {Asset} from '../shared/project'
export function CapabilityLab(p:{api:Bridge;assets:Asset[];artifacts?:NonNullable<import('../shared/project').Project['artifacts']>;selected?:string;busy:boolean;apply:(q:CapInput)=>Promise<CapResult>;settings:()=>void;ask:(text:string)=>void}){
 const [id,setId]=useState('cap25'),[text,setText]=useState(''),[asset,setAsset]=useState(p.selected??''),[start,S]=useState(0),[duration,D]=useState(3)
 const [external,E]=useState(false),[ids,I]=useState<string[]>([]),[msg,M]=useState('')
 const row=groups.flatMap(([,r])=>r).find(([n])=>capId(n)===id)!,local=native[id]||deriveCaps[id]||scans[id]||projectTools[id]
 useEffect(()=>{let live=true;p.api.settings().then(s=>s.workerUrl?p.api.capDiscover(s.workerUrl):[]).then(v=>{if(live)I(v)}).catch(e=>{if(live)M(String(e))});return()=>{live=false}},[p.api])
 async function execute(){try{
   if(!external&&!local){p.ask('请使用编辑器现有工具完成「'+row[0]+'」：'+text+(asset?'。所选素材 ID：'+asset:'')+'。目标区间：'+start+' 至 '+(start+duration)+' 秒。');return}
   const result=await p.apply({id,text,assetId:asset||undefined,start,duration,external})
   M(result.report+(result.asset?'\n已加入素材库：'+result.asset.name:''))
 }catch(e){M(String(e))}}
 return <section className="cap-lab"><h3>能力工作台</h3><label>能力<select value={id} onChange={e=>{setId(e.target.value);E(false);M('')}}>{groups.map(([g,r])=><optgroup key={g} label={g}>{r.map(([n])=><option key={n} value={capId(n)}>{n}</option>)}</optgroup>)}</select></label>
 <p>{external?'使用本机适配器，执行前确认。':native[id]?.[1]??projectTools[id]??(deriveCaps[id]?'本地 FFmpeg（处理整段素材）':row[2]||'此项需要外部服务。')}</p>
 <label>素材<select value={asset} onChange={e=>setAsset(e.target.value)}><option value="">不提供素材</option>{p.assets.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
 <label>原片起点（秒）<input type="number" min="0" value={start} onChange={e=>S(Number(e.target.value))}/></label><label>取样 / 生成时长（0.5–12 秒）<input type="number" min=".5" max="12" step=".5" value={duration} onChange={e=>D(Number(e.target.value))}/></label>
 <textarea maxLength={1200} placeholder="任务说明 / 台词 / 标题…" value={text} onChange={e=>setText(e.target.value)}/>
 <label><input type="checkbox" disabled={!ids.includes(id)} checked={external} onChange={e=>E(e.target.checked)}/>使用已探测的外部服务</label>
 <button className="btn" disabled={p.busy||(!external&&!local&&!row[1])} onClick={()=>void execute()}>{external?'请求外部执行':local?'本地执行':'转到 AI 助手'}</button> <button className="btn" onClick={p.settings}>配置</button>
 {p.artifacts?.map(a=><button key={a.id} className="btn" onClick={()=>void p.api.capReveal(a.id,a.format).catch(e=>M(String(e)))}>定位 {a.name}</button>)}
 <pre role="status">{msg}</pre></section>
}
