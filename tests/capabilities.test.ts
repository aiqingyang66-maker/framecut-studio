import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {mkdtemp,readFile,rm} from 'node:fs/promises'
import {executeCapability,discover,gateway} from '../src/main/capability'
import {defaultSettings} from '../src/shared/bridge'
import {freshProject,attachCapabilityResult} from '../src/shared/project'
import {names} from '../src/shared/catalog'
import {readCapability} from '../src/shared/project-capabilities'
import {runAgent} from '../src/main/agent'
import {makeSounds} from '../src/main/media'

test('47 项映射稳定，工程检索不泄露路径，声时标不能假造',()=>{
 assert.equal(names.length,47);assert.equal(new Set(names).size,47)
 const a={id:crypto.randomUUID(),path:'C:/private/t.wav',name:'音乐.wav',duration:2,kind:'audio' as const,hasAudio:true,transcript:[]}
 const p={...freshProject(),assets:[a]}
 const r=readCapability(p,{id:'cap19',text:'音乐'});assert(r.report.includes('音乐.wav'));assert(!r.report.includes('private'));assert.equal(readCapability(p,{id:'cap02'}).report,'[]')
})

test('适配器仅允许回环，确认前不执行，音频真正导入；Agent 可以把它加入 A1',async(t)=>{
 const dir=await mkdtemp(join(tmpdir(),'cap-gateway-'));t.after(()=>rm(dir,{recursive:true,force:true}))
 await makeSounds(dir);const wav=await readFile(join(dir,'ding.wav'))
 let runs=0,turn=0;const seen:any[]=[]
 const call=(name:string,args:unknown)=>({id:'x'+turn,type:'function',function:{name,arguments:JSON.stringify(args)}})
 const server=createServer(async(req,res)=>{
  const chunks=[];for await(const c of req)chunks.push(c);const data=chunks.length?JSON.parse(Buffer.concat(chunks).toString()):null
  res.setHeader('content-type','application/json')
  if(req.url==='/capabilities')return res.end(JSON.stringify({version:1,ids:['cap25']}))
  if(req.url==='/run'){runs++;assert.equal(data.id,'cap25');assert(!data.media);return res.end(JSON.stringify({report:'音频生成完成',media:{mime:'audio/wav',data:wav.toString('base64')}}))}
  seen.push(data)
  const messages=data.messages.filter((m:any)=>m.role==='tool');let response
  if(turn===0)response={tool_calls:[call('run_capability',{id:'cap25',external:true,text:'叮'})]}
  else if(turn===1)response={tool_calls:[call('insert_layer',{assetId:JSON.parse(messages.at(-1).content).assetId,track:'a1',start:0})]}
  else response={content:'完成'};turn++;res.end(JSON.stringify({choices:[{message:response}]}))
 })
 server.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>{server.closeAllConnections();server.close()})
 const addr=server.address();assert(addr&&typeof addr!=='string');const base='http://127.0.0.1:'+addr.port
 assert.throws(()=>gateway('https://example.org','run'));assert.throws(()=>gateway('http://user:secret@127.0.0.1','run'))
 assert.deepEqual(await discover(base),['cap25'])
 const settings={...defaultSettings,apiBase:base,model:'mock',workerUrl:base},signal=new AbortController().signal
 const ctx={settings,signal,directory:dir,script:resolve('build/main/offline.py'),confirm:async()=>false}
 await assert.rejects(executeCapability({id:'cap25',external:true},ctx),/取消/)
 await assert.rejects(executeCapability({id:'cap27',external:true},ctx),/未声明/)
 assert.equal(runs,0)
 const res=await runAgent({project:freshProject(),context:{time:0,prompt:'生成提示音并加入 A1',selection:null,history:[]},settings,key:'',signal,frame:async()=>'',progress:()=>{},
 capabilities:{local:[],external:['cap25'],invoke:i=>executeCapability(i,{...ctx,confirm:async()=>true})}})
 assert.equal(runs,1);assert.equal(res.project.layers![0].track,'a1');assert(res.project.assets[0].duration>.2);assert.equal(res.edits,2);assert(!JSON.stringify(seen).includes('cap-gateway-'))
 assert.equal(attachCapabilityResult(res.project,{report:'ok'}),res.project)
})
