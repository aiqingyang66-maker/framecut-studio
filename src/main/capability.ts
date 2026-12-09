import {z} from 'zod'
import {execFile} from 'node:child_process'
import {mkdir,readFile,rm,writeFile,stat,mkdtemp} from 'node:fs/promises'
import {join,isAbsolute,basename} from 'node:path'
import {transcriptSchema} from '../shared/project'
import {capRequest,processModes,type Settings,type CapResult} from '../shared/bridge'
import {names, native,deriveCaps,scans} from '../shared/catalog'
import {deriveMedia,inspectMedia,mediaTool,scanAudio,scanShots} from './media'

export function gateway(base:string,path:string){
 const u=new URL(base)
 if(u.protocol!=='http:'||!['127.0.0.1','[::1]'].includes(u.hostname)||u.username||u.password||u.search||u.hash)throw Error('仅支持明确配置的本机 HTTP 适配器（127.0.0.1 或 [::1]）')
 u.pathname=u.pathname.replace(/\/+$/,'')+'/'+path;return u
}
async function jsonLimited(r:Response,max:number){
 if(!r.ok||!r.body)throw Error('能力服务 HTTP '+r.status)
 const reader=r.body.getReader(), chunks:Buffer[]=[];let bytes=0
 try{for(;;){const {value,done}=await reader.read();if(done)break;bytes+=value.length;if(bytes>max)throw Error('响应超出大小上限');chunks.push(Buffer.from(value))}}
 finally{await reader.cancel().catch(()=>{})}
 return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}
export async function discover(base:string,signal=AbortSignal.timeout(4000)){
 const r=await fetch(gateway(base,'capabilities'),{redirect:'error',signal})
 return z.object({version:z.literal(1),ids:z.array(capRequest.shape.id).max(47)}).parse(await jsonLimited(r,8192)).ids
}
export async function executeCapability(input:unknown,ctx:{
 settings:Settings;source?:(id:string)=>string;directory:string;script:string;signal:AbortSignal;
 confirm:(message:string)=>Promise<boolean>
}):Promise<CapResult>{
 const q=capRequest.parse(input),local=native[q.id],mode=deriveCaps[q.id],name=names[Number(q.id.slice(3))-1]
 const source=q.assetId?ctx.source?.(q.assetId):undefined
 if(q.assetId&&!source)throw Error('素材未导入')
 await mkdir(ctx.directory,{recursive:true})
 const artifactId=crypto.randomUUID(),base=join(ctx.directory,artifactId)
 let artifact:CapResult['artifact'],rawPath=''
 let output='',keep=false,report=''
 try{
 if(q.external){
  const url=ctx.settings.workerUrl
  if(!url||!(await discover(url,AbortSignal.any([ctx.signal,AbortSignal.timeout(4000)]))).includes(q.id))throw Error('适配器未声明支持此能力')
  if(!await ctx.confirm('能力：'+name+'\n适配器：'+url+'\n指令：'+q.text+'\n'+(source?'将传送所选素材不超过 '+q.duration+' 秒的媒体片段。':'不发送媒体文件。')+'\n本地适配器可能调用云服务并计费。是否继续？'))throw Error('用户取消调用')
  let media:unknown
  if(source){
   const a=await inspectMedia(source);if(q.start>=a.duration)throw Error('素材区间无效')
   const temp=await mkdtemp(base+'-')
   try{const audio=a.kind==='audio',file=join(temp,audio?'clip.wav':'clip.mp4')
    await mediaTool('ffmpeg',['-v','error','-nostdin','-ss',String(q.start),'-t',String(q.duration),'-protocol_whitelist','file','-i',source,...(audio?['-vn','-ar','16000','-ac','1']:['-map','0:v:0','-map','0:a:0?','-vf',"scale='min(640,iw)':-2",'-c:v','libx264','-c:a','aac']),file],60000,ctx.signal)
    if((await stat(file)).size>12*1024*1024)throw Error('输入片段过大')
    media={mime:audio?'audio/wav':'video/mp4',data:(await readFile(file)).toString('base64')}
   }finally{await rm(temp,{recursive:true,force:true})}
  }
  const res=await fetch(gateway(url,'run'),{method:'POST',redirect:'error',signal:AbortSignal.any([ctx.signal,AbortSignal.timeout(180000)]),headers:{'Content-Type':'application/json'},body:JSON.stringify({version:1,id:q.id,text:q.text,duration:q.duration,media})})
  const result=z.object({report:z.string().min(1).max(16000),media:z.object({mime:z.enum(['audio/wav','video/mp4','image/png','model/gltf-binary']),data:z.string().min(8).max(24*1024*1024)}).optional()}).parse(await jsonLimited(res,25*1024*1024))
  report=result.report
  if(result.media){
   const bytes=Buffer.from(result.media.data,'base64'),mime=result.media.mime
   if(mime==='model/gltf-binary'||mime==='image/png'){
    const glb=mime==='model/gltf-binary',format=glb?'glb':'png'
    if(glb){
      if(bytes.length<20||bytes.toString('ascii',0,4)!=='glTF'||bytes.readUInt32LE(4)!==2||bytes.readUInt32LE(8)!==bytes.length||bytes.toString('ascii',16,20)!=='JSON')throw Error('无效 GLB 2.0')
      const len=bytes.readUInt32LE(12);if(len>bytes.length-20)throw Error('无效 GLB 目录')
      const json=JSON.parse(bytes.toString('utf8',20,20+len));if(json.asset?.version!=='2.0')throw Error('无效 GLB 版本')
    }else if(bytes.length<32||!bytes.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'))||bytes.readUInt32BE(16)*bytes.readUInt32BE(20)>20000000)throw Error('无效 PNG 或尺寸过大')
    rawPath=base+'.'+format;await writeFile(rawPath,bytes,{flag:'wx'});artifact={id:artifactId,name:name+' · '+format.toUpperCase(),format}
    if(!glb){output=base+'.mp4';await mediaTool('ffmpeg',['-v','error','-nostdin','-loop','1','-protocol_whitelist','file','-i',rawPath,'-t',String(q.duration),'-vf',"scale='min(1920,iw)':-2,pad=ceil(iw/2)*2:ceil(ih/2)*2",'-c:v','libx264','-pix_fmt','yuv420p',output],60000,ctx.signal)}
   }else{output=base+(mime==='audio/wav'?'.wav':'.mp4');await writeFile(output,bytes,{flag:'wx'})}
  }
 }else if(scans[q.id]){
  if(!source)throw Error('请先选素材')
  const a=await inspectMedia(source);if(q.start>=a.duration)throw Error('起点超出素材范围')
  const result=await (scans[q.id]==='audio'?scanAudio:scanShots)(source,q.start,Math.min(q.duration,a.duration-q.start),ctx.signal)
  report=JSON.stringify(result)
 }else if(mode){
  if(!source)throw Error('请先选素材')
  output=base+'.mp4';await deriveMedia(source,output,z.enum(processModes).parse(mode),ctx.signal);report=name+'已生成新素材'
 }else{
  if(!local)throw Error('此项请使用编辑工具，或配置支持它的适配器')
  if(q.id==='cap13' && q.text.trim() && !await ctx.confirm('修改本机人物库：'+q.text+'。仅登记已同意的人物。是否继续？'))throw Error('用户取消修改')
  if((local[2]||(q.id==='cap13'&&q.text.trim()&&!q.text.startsWith('删除:')))&&!source)throw Error('请先在素材库选中素材')
  const path=ctx.script.replace(/app\.asar([\\/])/,'app.asar.unpacked$1')
  if(local[3]!=='report')output=base+'.'+local[3]
  const body=JSON.stringify({name:local[0],models:ctx.settings.modelsDir,gallery:join(ctx.directory,'people.sqlite'),source:(local[2]||q.id==='cap13')?source:undefined,output,start:q.start,duration:q.duration,text:q.text})
  const python=ctx.settings.pythonExe||'python'
  if(python!=='python' && (!isAbsolute(python)||basename(python).toLowerCase()!=='python.exe'))throw Error('请选择 python.exe 完整路径')
  report=await new Promise<string>((resolve,reject)=>{
   const child=execFile(python,['-I','-X','utf8',path],{windowsHide:true,signal:ctx.signal,timeout:180000,maxBuffer:256*1024},(err,stdout,stderr)=>{
    if(err){reject(Error('本地 worker 失败：'+(stderr.trim().slice(-500)||err.message)));return}
    try{resolve(JSON.stringify(JSON.parse(stdout)))}catch{reject(Error('worker 未返回 JSON'))}
   });child.stdin?.on('error',()=>{});child.stdin?.end(body)
  })
 }
 ctx.signal.throwIfAborted()
 if(q.id==='cap01'&&!q.external){
   const {transcript}=z.object({transcript:z.array(transcriptSchema).max(256)}).parse(JSON.parse(report))
   return {report:transcript.length?'已转录：'+transcript.map(t=>t.text).join(' '):'选区没有识别到台词',sourceId:q.assetId,transcript}
 }
 if(!output){keep=true;return {report,artifact}}
 const a=await inspectMedia(output);keep=true;return {report,artifact,asset:{...a,name:name+' · '+(q.text.slice(0,24)||'处理结果')}}
 }finally{if(!keep)await Promise.all([output,rawPath].filter(Boolean).map(p=>rm(p,{force:true})))}
}
