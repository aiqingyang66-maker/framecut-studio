import {deriveCaps,native,scans} from './catalog'
import {canvasSize,projectDuration,timelineTranscript,type Project} from './project'
import type {CapInput,CapResult} from './bridge'
export const projectTools:Record<string,string>={
 cap02:'选区词时标',cap12:'素材档案',cap14:'素材名 / 台词本地搜索',cap16:'本地声音素材检索',cap18:'本地视频素材检索',cap19:'本地配乐素材检索',
 cap44:'字幕 / 音效时差',cap45:'文字安全区与相互重叠估算'
}
export function readCapability(p:Project,q:CapInput):CapResult{
 const list=p.assets.filter(a=>!q.assetId||q.assetId===a.id),word=(q.text??'').trim().toLowerCase(),start=q.start??0,end=start+(q.duration??3)
 let value:unknown
 if(q.id==='cap02')value=timelineTranscript(p).filter(l=>l.end>start&&l.start<end).slice(0,100).map(l=>({text:l.text,start:l.start,end:l.end,words:l.words??null}))
 else if(q.id==='cap12')value=list.slice(0,80).map(a=>({id:a.id,name:a.name,kind:a.kind??'video',seconds:a.duration,hasAudio:a.hasAudio,lines:a.transcript.length}))
 else if(['cap14','cap16','cap18','cap19'].includes(q.id)){
  value=list.filter(a=>q.id==='cap18'?a.kind!=='audio':['cap16','cap19'].includes(q.id)?a.hasAudio:true).flatMap(a=>{
   const hits=a.transcript.filter(l=>word&&l.text.toLowerCase().includes(word)).slice(0,8)
   return !word||a.name.toLowerCase().includes(word)||hits.length?[{id:a.id,name:a.name,seconds:a.duration,hits}]:[]
  }).slice(0,80)
 }else if(q.id==='cap44'){
  const clauses=timelineTranscript(p).map(l=>l.start),sounds=p.sounds.map(s=>s.start)
  const near=(n:number,ts:number[])=>ts.length?n-ts.reduce((a,b)=>Math.abs(n-a)<Math.abs(n-b)?a:b):null
  value=p.effects.filter(e=>e.start>=start&&e.start<end).slice(0,100).map(e=>({text:e.text,start:e.start,deltaCaption:near(e.start,clauses),deltaSound:near(e.start,sounds)}))
 }else if(q.id==='cap45'){
  const {width,height}=canvasSize(p)
  const boxes=p.effects.filter(e=>e.start<end&&e.start+e.duration>start).slice(0,80).map(e=>{
   const w=Math.min(.9,[...e.text].length*e.size/width),h=e.size*1.25/height
   return {id:e.id,start:e.start,end:e.start+e.duration,text:e.text,l:e.x-w/2,r:e.x+w/2,t:e.y-h/2,b:e.y+h/2}
  })
  value={approximate:true,unsafe:boxes.filter(v=>v.l<.025||v.t<.025||v.r>.975||v.b>.975).map(v=>v.text),overlaps:boxes.flatMap((v,i)=>boxes.slice(i+1).filter(b=>v.start<b.end&&v.end>b.start&&v.l<b.r&&v.r>b.l&&v.t<b.b&&v.b>b.t).map(b=>[v.text,b.text])),duration:projectDuration(p)}
 }else throw Error('未知工程工具')
 return {report:JSON.stringify(value)}
}
export const localIds=Object.keys({...native,...deriveCaps,...scans,...projectTools})
