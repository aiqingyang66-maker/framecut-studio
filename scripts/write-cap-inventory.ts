import {groups,names,native,deriveCaps,scans,capId} from '../src/shared/catalog'
import {projectTools} from '../src/shared/project-capabilities'
import {writeFileSync} from 'node:fs'
const rows=groups.flatMap(([group,items])=>items.map(([name,kind,desc])=>{
 const id=capId(name)
 const path=native[id]?.[1]??projectTools[id]??(deriveCaps[id]?'本地派生素材：'+deriveCaps[id]:scans[id]?'本地取样统计':desc)
 const type=native[id]||projectTools[id]||deriveCaps[id]||scans[id]?'工作台本地执行':kind?'现有助手 / 编辑器':'外部适配器（默认关闭）'
 return {id,group,name,type,path:path||'需部署并配置实际供应商；未调用'}
}))
if(rows.length!==47||names.length!==47)throw Error('目录数量错误')
const totals=Object.fromEntries([...new Set(rows.map(r=>r.type))].map(k=>[k,rows.filter(r=>r.type===k).length]))
console.log(totals);writeFileSync('AI-COVERAGE.md','# FrameCut 能力执行清单\n\n'+Object.entries(totals).map(([k,v])=>k+'：'+v).join('；')+'。这记录的是调用路径，不代表和原软件算法或质量等价。所有 ID 均可由已配置适配器按能力声明覆盖。\n\n|ID|分组|能力|默认入口|实际实现 / 缺口|\n|---|---|---|---|---|\n'+rows.map(r=>'|'+Object.values(r).map(v=>v.replaceAll('|','／')).join('|')+'|').join('\n')+'\n')
