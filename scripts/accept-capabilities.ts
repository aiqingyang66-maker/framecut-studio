import {executeCapability} from '../src/main/capability'
import {native,deriveCaps,scans} from '../src/shared/catalog'
import {defaultSettings} from '../src/shared/bridge'
import {resolve,join} from 'node:path'
import {mkdir,writeFile} from 'node:fs/promises'

async function main(){
 const directory=resolve(process.env.FC_TEST_OUT!),demo=resolve('../../outputs/FrameCut-1080p-Review'),pythonExe=process.env.FC_PYTHON!,modelsDir=process.env.FC_MODELS!
 await mkdir(directory,{recursive:true})
 const records=[];let speech=''
 const ids=['cap23',...Object.keys(native).filter(k=>k!=='cap23'),...Object.keys(deriveCaps),...Object.keys(scans)]
 for(const id of ids){
 try{
 const audio=scans[id]==='audio'||id==='cap01'||id==='cap09'||id==='cap10'||id==='cap34'
 const path=audio?(speech||join(demo,'media','05-score.wav')):deriveCaps[id]?join(demo,'Daylight-1080p50.mp4'):join(demo,'media','01-dawn.mp4')
 const r=await executeCapability({id,text:id==='cap37'||id==='cap46'?'0.3,0.2,0.5,0.4':id==='cap38'?'水平翻转':id==='cap10'?'music | speech':id==='cap13'?'':id==='cap23'?'This is a local audio test.':'FrameCut',assetId:'12345678-1234-4234-8234-123456789012',duration:id==='cap01'?3:1},{
 settings:{...defaultSettings,modelsDir,pythonExe},source:()=>path,script:resolve('build/main/offline.py'),directory,signal:new AbortController().signal,confirm:async()=>false})
 if(id==='cap23')speech=r.asset!.path
 records.push({id,status:'ok',report:id==='cap09'?'embedding dimensions: '+JSON.parse(r.report).embedding.length:r.report.slice(0,150),file:r.asset?.path,duration:r.asset?.duration});console.log(records.at(-1))
 }catch(e){console.log(id,String(e));records.push({id,status:'error',error:String(e)})}
 }
 await writeFile(join(directory,'local-results.json'),JSON.stringify(records,null,2));if(records.some(x=>x.status==='error'))process.exitCode=1
}
main()
