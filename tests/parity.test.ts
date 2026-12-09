import assert from 'node:assert/strict'
import {test} from 'node:test'
import {join} from 'node:path'
import {mkdtemp,rm,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {applyCommand,freshProject,timelineTranscript} from '../src/shared/project'
import {compositionFrame,inspectMedia,mediaTool,scanAudio,scanShots,exportMovie} from '../src/main/media'

test('扫描明暗切换、静音和重音；黑白调色进入合成预览与导出',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'fc-parity-')), sig=new AbortController().signal
 try{
 const path=join(dir,'fixture.mp4')
 await mediaTool('ffmpeg',['-v','error','-f','lavfi','-i','color=black:s=160x90:r=30:d=1','-f','lavfi','-i','color=yellow:s=160x90:r=30:d=1','-f','lavfi','-i','sine=frequency=800:duration=1','-filter_complex','[0:v][1:v]concat=n=2:v=1:a=0[v];[2:a]adelay=1000[a]','-map','[v]','-map','[a]','-c:v','libx264','-c:a','aac',path])
 const a=await inspectMedia(path),shots=await scanShots(path,0,2,sig),audio=await scanAudio(path,0,2,sig)
 assert(shots.cuts.some(t=>Math.abs(t-1)<=.25));assert(audio.silences.some(s=>s.to-s.from>.85));assert(audio.accents.some(t=>Math.abs(t-1)<.1))
 let p=applyCommand({...freshProject(),assets:[{...a,transcript:[{start:.5,end:1,text:'错字'}]}]},'insert_clip',{assetId:a.id})
 const edit={assetId:a.id,line:0,expected:'错字',text:'正字'}
 p=applyCommand(p,'correct_caption',edit)
 assert.deepEqual(timelineTranscript(p),[{start:.5,end:1,text:'正字'}])
 assert.throws(()=>applyCommand(p,'correct_caption',edit))
 assert.throws(()=>applyCommand({...p,locked:['captions']},'correct_caption',edit),/锁定/)
 p=applyCommand(p,'edit_clip',{id:p.clips[0].id,look:'mono'})
 p=applyCommand(p,'add_effect',{start:1,duration:1,text:'验证',shape:'text',style:'none',x:.5,y:.5,color:'#ff0000',size:90})
 const png=join(dir,'frame.png'),mp4=join(dir,'render.mp4')
 await writeFile(png,Buffer.from((await compositionFrame(p,1.5,sig)).split(',')[1],'base64'))
 await exportMovie(p,mp4,dir,sig,()=>{})
 for(const file of [png,mp4]){
 const {stdout:b}=await mediaTool('ffmpeg',['-v','error',...(file===mp4?['-ss','1.5']:[]),'-i',file,'-frames:v','1','-vf','scale=320:180','-pix_fmt','rgb24','-f','rawvideo','-'])
 const i=(90*320+32)*3
 assert(b[i]>150 && Math.abs(b[i]-b[i+2])<5,'bright neutral background')
 assert(b.some((v,i)=>i%3===0&&v>180&&b[i+1]<80),'red title')
 }
 }finally{await rm(dir,{recursive:true,force:true})}
})
import {deriveMedia} from '../src/main/media'
import {processModes} from '../src/shared/bridge'
test('五种本地处理均生成可读取的新视频，原片保持不变',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'fc-derive-')),sig=new AbortController().signal
 try{
 const source=join(dir,'source.mp4')
 await mediaTool('ffmpeg',['-v','error','-f','lavfi','-i','testsrc2=s=160x90:r=30:d=1','-f','lavfi','-i','sine=frequency=600:duration=1','-c:v','libx264','-c:a','aac',source])
 for(const mode of processModes){
   const out=join(dir,mode+'.mp4')
   await deriveMedia(source,out,mode,sig)
   const a=await inspectMedia(out);assert(a.hasAudio && a.duration>.8)
   const {stdout}=await mediaTool('ffprobe',['-v','error','-select_streams','v:0','-show_entries','stream=width,r_frame_rate','-of','json',out])
   const info=JSON.parse(stdout.toString()).streams[0]
   assert.equal(info.width,mode==='upscale'?320:160)
   if(mode==='interpolate')assert.equal(info.r_frame_rate,'60/1')
 }
 assert.equal((await inspectMedia(source)).duration,1)
 }finally{await rm(dir,{recursive:true,force:true})}
})
