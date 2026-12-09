const {app,BrowserWindow,dialog}=require('electron')
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const D=path.resolve(process.env.FC_DEMO),stage=process.env.FC_STAGE
app.setPath('userData',fs.mkdtempSync(path.join(require('node:os').tmpdir(),'framecut-e2e-')))
const project=path.join(D,'Daylight.framecut.json'),video=path.join(D,'Daylight-1080p50.mp4')
dialog.showOpenDialog=async()=>({canceled:false,filePaths:stage==='edit'?fs.readdirSync(path.join(D,'media')).sort().map(n=>path.join(D,'media',n)):[project]})
dialog.showSaveDialog=async()=>({canceled:false,filePath:stage==='edit'?project:video})
const wait=ms=>new Promise(r=>setTimeout(r,ms))
app.on('browser-window-created',(_,w)=>w.webContents.once('did-finish-load',async()=>{
 const js=s=>w.webContents.executeJavaScript(s)
 const click=async(ex)=>{await js("(()=>{const el="+ex+";if(!el||el.disabled)throw Error('unavailable '+ "+JSON.stringify(ex)+");el.click()})()");await wait(100)}
 const button=s=>"Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()==="+JSON.stringify(s)+")"
 const css=s=>"document.querySelector("+JSON.stringify(s)+")"
 const until=async(ex)=>{for(let i=0;i<350;i++){if(await js(ex))return;await wait(100)}throw Error('timeout '+ex+' / '+await js("document.querySelector('.toast')?.textContent"))}
 const choose=async n=>click("Array.from(document.querySelectorAll('.asset-select')).find(e=>e.title.startsWith("+JSON.stringify(n)+"))")
 async function numeric(label,val){await js("(()=>{const el=Array.from(document.querySelectorAll('.property-row')).find(e=>e.querySelector('span')?.textContent==="+JSON.stringify(label)+")?.querySelector('input');if(!el)throw Error('no field');el.focus();el.value="+JSON.stringify(String(val))+";el.blur()})()");await wait(100)}
 async function select(label,v){await js("(()=>{const el=document.querySelector('select[aria-label=\""+label+"\"]');el.value='"+v+"';el.dispatchEvent(new Event('change',{bubbles:true}))})()");await wait(100)}
 try{
 await until("!!document.querySelector('.rail-tabs')")
 if(stage==='edit'){
 await click(button('素材 0'));await click(css('.import-btn'));await until("document.querySelectorAll('.asset-select').length===6")
 for(const n of ['01','02']){
 await choose(n);await click(css('.asset.active button[title=添加到时间线]'))
 }
 for(const [n,t,start] of [['03','V2',1],['04','V3',2.5],['05','A1',.5],['06','A2',3]]){
 await choose(n);await click(button('＋'+t));await numeric('时间线起点',start)
 if(t==='V3'){await numeric('画面比例',.24);await numeric('横向位置',.05);await numeric('纵向位置',.1);await numeric('源出点',1.5)}
 if(t==='A2')await numeric('音量',.55)
 }
 await click(css('.export-btn'));await select('输出分辨率',1080);await select('输出帧率',50);await click(css('.quick-panel header button'))
 await click(css('[title=工程菜单]'));await click(button('保存'));await until("document.querySelector('.statusbar').textContent.includes('Daylight.framecut.json')")
 const saved=JSON.parse(fs.readFileSync(project));assert.equal(saved.clips.length,2);assert.deepEqual(saved.layers.map(x=>x.start),[1,2.5,.5,3]);assert.equal(saved.layers[1].to,1.5);assert.equal(saved.layers[1].x,.05);assert.deepEqual(saved.delivery,{height:1080,rate:50});console.log('PASS saved 2 main clips + V2/V3/A1/A2, positions, durations and delivery')
 }else{
 await click(css('[title=工程菜单]'));await click(button('打开'));await until("document.querySelectorAll('.timeline .clip-block').length===6")
 await click(css('.lane-v3 .clip-block'));await until("document.querySelector('.transport-time strong').textContent.includes('02.50')")
 await wait(700)
 fs.writeFileSync(path.join(D,'Reopened-Editor.png'),(await w.webContents.capturePage()).toPNG())
 await click(css('.export-btn'));assert.equal(await js("document.querySelector('[aria-label=输出分辨率]').value"),'1080');assert.equal(await js("document.querySelector('[aria-label=输出帧率]').value"),'50')
 await click(button('开始导出'));await until("document.querySelector('.toast')?.textContent.includes('已导出')")
 console.log('PASS fresh Electron process reopened the saved project and exported '+video)
 }
 app.exit(0)
 }catch(e){console.error(e);app.exit(1)}
}))
require(path.resolve('build/main/index.cjs'))
