import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {createHash} from 'node:crypto'
import {writeFile} from 'node:fs/promises'
import {defaultSettings} from '../src/shared/bridge'
import {applyCommand,freshProject} from '../src/shared/project'
import {assemblePrompts,guideNames,guidePage} from '../src/main/prompt-runtime'
import pack from '../src/main/prompts/edigent.json'
import {runAgent} from '../src/main/agent'

test('14 本原文逐页无损；普通轮次不串入英文/复刻/子助手指令',()=>{
 for(const name of guideNames){
  let got='',offset:number|null=0
  while(offset!==null){const p=guidePage(name,offset);got+=p.text;offset=p.next}
  assert.equal(got,pack.guides[name])
 }
 const opts={summary:{},title:'演示',allowFrames:false,tools:['read_timeline'],baseline:'adapter',context:{time:0,prompt:'你好',history:[],selection:null}}
 const normal=assemblePrompts(opts)
 assert.deepEqual(normal.guides,[]);assert(!normal.system.includes(pack.reference));assert(!normal.system.includes(pack.main['189538']));assert(!normal.system.includes(pack.subagent));assert(normal.turn.endsWith('## 用户现在说\n\n你好'))
 const special=assemblePrompts({...opts,context:{...opts.context,prompt:'分析参考视频的风格，用英语回复'}})
 assert(special.guides.includes('remake'));assert(special.system.includes(pack.reference));assert(special.system.includes(pack.main['189538']))
})

test('实际 HTTP 请求携带主提示词、口播/花字/音效手册；旧工具名与新命令协同完成卡点',async t=>{
 const requests:any[]=[];let turn=0
 const a={id:crypto.randomUUID(),name:'demo.mp4',path:'C:/private/sample.mp4',duration:4,hasAudio:true,transcript:[{start:1.25,end:2,text:'今天开箱'}]}
 const p=applyCommand({...freshProject(),assets:[a]},'insert_clip',{assetId:a.id})
 const call=(name:string,args:unknown)=>({id:'c'+requests.length+name,type:'function',function:{name,arguments:JSON.stringify(args)}})
 const server=createServer(async(req,res)=>{
  const chunks=[];for await(const b of req)chunks.push(b)
  const data=JSON.parse(Buffer.concat(chunks).toString());requests.push(data)
  const results=data.messages.filter((m:any)=>m.role==='tool').map((m:any)=>JSON.parse(m.content))
  let message:unknown
  switch(turn++){
  case 0:message={tool_calls:[call('read_editorial_guide',{name:'packaging',offset:3200}),call('get_layers',{ids:[p.clips[0].id]}),call('get_transcript',{contains:'开箱'})]};break
  case 1:{const at=results.at(-1).matches[0].start;message={tool_calls:[call('add_effect',{text:'开箱',start:at,duration:1,shape:'text',style:'pop',x:.5,y:.4,size:50,color:'#ffdc58'}),call('add_sound',{start:at,preset:'ding',volume:.5})]};break}
  case 2:{const id=results.at(-1).timeline.effects[0].id;message={tool_calls:[call('set_props',{id,props:{text:'开箱啦'}})]};break}
  default:message={content:'已添加。'}
  }
  res.setHeader('Content-Type','application/json');res.end(JSON.stringify({choices:[{message}]}))
 })
 server.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>{server.closeAllConnections();server.close()})
 const addr=server.address();assert(addr&&typeof addr!=='string')
 const r=await runAgent({project:p,context:{time:0,selection:null,history:[],prompt:'口播说到开箱时加花字和音效'},settings:{...defaultSettings,apiBase:'http://127.0.0.1:'+addr.port,model:'test-double'},signal:new AbortController().signal,key:'',frame:async()=>assert.fail(),progress:()=>{}})
 const sys=requests[0].messages[0];assert.equal(sys.role,'system');assert(sys.content.includes(pack.main['189396']));assert(!sys.content.includes('C:/private'))
 for(const name of ['koubo_pack','packaging','sound'] as const)assert(sys.content.includes(guidePage(name).text))
 assert.equal(JSON.parse(requests[1].messages.find((m:any)=>m.role==='tool').content).text,guidePage('packaging',3200).text)
 assert(requests.every(r=>r.messages[0].content===sys.content));assert(!requests[0].tools.some((x:any)=>x.function.name==='look_at_result'))
 assert.equal(r.edits,3);assert.equal(r.project.effects[0].text,'开箱啦');assert.equal(r.project.effects[0].start,r.project.sounds[0].start);assert.equal(p.effects.length,0)
 if(process.env.FC_PROMPT_PROOF)await writeFile(process.env.FC_PROMPT_PROOF,JSON.stringify({provider:'loopback scripted HTTP test (not an LLM)',turns:requests.length,systemLength:sys.content.length,systemSHA256:createHash('sha256').update(sys.content).digest('hex'),systemMatchedOriginalOpening:true,guides:['koubo_pack','packaging','sound'],tools:requests.at(-1).messages.filter((m:any)=>m.role==='assistant').flatMap((m:any)=>m.tool_calls?.map((c:any)=>c.function.name)??[]),final:{text:r.project.effects[0].text,effectStart:r.project.effects[0].start,soundStart:r.project.sounds[0].start}},null,2))
})
