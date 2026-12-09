import assert from 'node:assert/strict'
import {test} from 'node:test'
import {mkdtemp,writeFile,rm,copyFile} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {applyCommand,freshProject,readProject} from '../src/shared/project'
import {compositionFrame,inspectMedia,mediaTool,exportMovie} from '../src/main/media'

test('专名规则精确、最长优先、无级联；保留词时标记并遵守锁轨',()=>{
 const a={id:crypto.randomUUID(),name:'test',path:'local.mp4',duration:2,hasAudio:true,transcript:[
 {start:0,end:2,text:'小橙子A+B🐱',words:[{start:0,end:1,text:'小橙子'},{start:1,end:2,text:'A+B🐱'}]}]}
 let p=readProject({...freshProject(),assets:[a]})
 for(const [from,to] of [['小橙','小程'],['小橙子','阿橙'],['阿橙','错误级联'],['A+B🐱','节目']]){
   p=applyCommand(p,'glossary_rule',{from,to})
 }
 p=readProject(JSON.parse(JSON.stringify(p)))
 assert.throws(()=>applyCommand({...p,locked:['captions']},'apply_glossary',{}),/锁定/)
 const result=applyCommand(p,'apply_glossary',{})
 assert.deepEqual(result.assets[0].transcript[0],{start:0,end:2,text:'阿橙节目',words:[{start:0,end:1,text:'阿橙'},{start:1,end:2,text:'节目'}]})
 assert.equal(p.assets[0].transcript[0].text,'小橙子A+B🐱')
})

test('成片与合成截图：镜头推近、经过白场再恢复，导出时长不变',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'fc-transition-')), sig=new AbortController().signal
 try{
 const file=join(dir,'original.mp4'),out=join(dir,'edited.mp4')
 await mediaTool('ffmpeg',['-v','error','-f','lavfi','-i','color=blue:s=320x180:r=30:d=2,drawbox=x=140:y=70:w=40:h=40:color=red:t=fill','-c:v','libx264',file])
 const a=await inspectMedia(file)
 let p=applyCommand({...freshProject(),assets:[a]},'insert_clip',{assetId:a.id})
 p=applyCommand(p,'split_clip',{id:p.clips[0].id,time:1})
 p=applyCommand(p,'edit_clip',{id:p.clips[0].id,zoomEnd:2})
 p=applyCommand(p,'edit_clip',{id:p.clips[1].id,transition:'white',transitionSeconds:.4})
 await exportMovie(p,out,dir,sig,()=>{})
 assert(Math.abs((await inspectMedia(out)).duration-2)<.034)
 async function samples(snapshot:boolean){
  const result=[]
  for(const t of [0,.7,1,1.5]){
    const png=join(dir,'preview.png')
    if(snapshot)await writeFile(png,Buffer.from((await compositionFrame(p,t,sig)).split(',')[1],'base64'))
    const {stdout:b}=await mediaTool('ffmpeg',['-v','error',...(snapshot?[]:['-ss',String(t)]),'-i',snapshot?png:out,'-frames:v','1','-vf','scale=160:90','-pix_fmt','rgb24','-f','rawvideo','-'])
    assert.equal(b.length,160*90*3)
    let red=0
    for(let i=0;i<b.length;i+=3) if(b[i]>170 && b[i+2]<80)red++
    result.push({red,white:b[30]>240 && b[31]>240 && b[32]>240})
  }
  assert(result[1].red>result[0].red*2)
  assert(result[2].white);assert(!result[3].white)
  return result
 }
 const movie=await samples(false),frame=await samples(true)
 assert(Math.abs(movie[1].red-frame[1].red)<120)
 if(process.env.FRAMECUT_DEMO_OUT) await copyFile(out,process.env.FRAMECUT_DEMO_OUT)
 }finally{await rm(dir,{recursive:true,force:true})}
})
