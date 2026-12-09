import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {mkdtemp,readFile,rm} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {Resvg} from '@resvg/resvg-js'
import {executeCapability} from '../src/main/capability'
import {defaultSettings} from '../src/shared/bridge'
import {attachCapabilityResult,freshProject,readProject} from '../src/shared/project'
test('适配器 PNG 生成可剪片段；GLB 仅存为项目产物；拒绝损坏的 GLB',async t=>{
 const d=await mkdtemp(join(tmpdir(),'fc-gateway-formats-'));t.after(()=>rm(d,{recursive:true,force:true}))
 const png=new Resvg('<svg xmlns="http://www.w3.org/2000/svg" width="24" height="32"><rect width="24" height="32" fill="blue"/></svg>').render().asPng()
 const doc=Buffer.from(JSON.stringify({asset:{version:'2.0'}}).padEnd(32,' ')),glb=Buffer.alloc(20+doc.length)
 glb.write('glTF');glb.writeUInt32LE(2,4);glb.writeUInt32LE(glb.length,8);glb.writeUInt32LE(doc.length,12);glb.write('JSON',16);doc.copy(glb,20)
 let invalid=false
 const server=createServer(async(req,res)=>{
  if(req.url==='/capabilities')return res.end(JSON.stringify({version:1,ids:['cap22','cap27']}))
  const chunks=[];for await(const chunk of req)chunks.push(chunk)
  const {id}=JSON.parse(Buffer.concat(chunks).toString())
  res.end(JSON.stringify({report:'protocol fixture',media:{mime:id==='cap22'?'image/png':'model/gltf-binary',data:(id==='cap22'?png:invalid?Buffer.alloc(32):glb).toString('base64')}}))
 })
 server.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>{server.closeAllConnections();server.close()})
 const addr=server.address();assert(addr&&typeof addr!=='string')
 const ctx={settings:{...defaultSettings,workerUrl:'http://127.0.0.1:'+addr.port},signal:new AbortController().signal,script:'',directory:d,confirm:async()=>true}
 const img=await executeCapability({id:'cap22',external:true,duration:1},ctx)
 assert.equal(img.artifact?.format,'png');assert.equal(img.asset?.duration,1)
 const obj=await executeCapability({id:'cap27',external:true},ctx);assert.equal(obj.artifact?.format,'glb')
 assert((await readFile(join(d,obj.artifact!.id+'.glb'))).equals(glb))
 const p=attachCapabilityResult(attachCapabilityResult(freshProject(),img),obj)
 assert.equal(readProject(JSON.parse(JSON.stringify(p))).artifacts?.length,2)
 invalid=true;await assert.rejects(executeCapability({id:'cap27',external:true},ctx),/GLB/)
})
