const {app,BrowserWindow,dialog}=require('electron')
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict')
const dir=path.resolve(process.env.FC_TEST_OUT),project=path.join(dir,'Workstation.framecut.json')
app.setPath('userData',fs.mkdtempSync(path.join(os.tmpdir(),'fc-offline-desktop-')))
dialog.showSaveDialog=async()=>({canceled:false,filePath:project})
const wait=ms=>new Promise(r=>setTimeout(r,ms))
app.on('browser-window-created',(_,w)=>w.webContents.once('did-finish-load',async()=>{
 const js=s=>w.webContents.executeJavaScript(s)
 const until=async s=>{for(let i=0;i<180;i++){if(await js(s))return;await wait(150)}throw Error('timeout '+s+' '+await js("document.querySelector('.cap-lab pre')?.textContent"))}
 const el=t=>"Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()==="+JSON.stringify(t)+")"
 const click=async s=>{await js("(()=>{let b="+s+";if(!b||b.disabled)throw Error('Unavailable');b.click()})()");await wait(120)}
 const set=async(s,value,klass,event)=>{await js("(()=>{let b="+s+";Object.getOwnPropertyDescriptor("+klass+".prototype,'value').set.call(b,"+JSON.stringify(value)+");b.dispatchEvent(new Event('"+event+"',{bubbles:true}))})()");await wait(120)}
 try{
 await until("!!document.querySelector('.rail-tabs')")
 await click("document.querySelector('[title=设置]')");await click(el('账号'));await click(el('识别本机已安装模型路径'));await click(el('保存'))
 await click(el('能力'));await set("document.querySelector('.cap-lab select')",'cap23','HTMLSelectElement','change')
 await set("document.querySelector('.cap-lab textarea')",'This is a local audio test.','HTMLTextAreaElement','input');await click(el('本地执行'))
 await until("document.querySelector('.cap-lab pre')?.textContent.includes('已加入素材库')")
 const assetId=await js("document.querySelectorAll('.cap-lab select')[1].options[1].value")
 await set("document.querySelector('.cap-lab select')",'cap01','HTMLSelectElement','change');await set("document.querySelectorAll('.cap-lab select')[1]",assetId,'HTMLSelectElement','change');await click(el('本地执行'))
 await until("document.querySelector('.cap-lab pre')?.textContent.toLowerCase().includes('local audio test')")
 await click("document.querySelector('[title=工程菜单]')");await click(el('保存'));await until("document.querySelector('.statusbar').textContent.includes('Workstation.framecut.json')")
 const saved=JSON.parse(fs.readFileSync(project));assert.equal(saved.assets.length,1);assert.match(saved.assets[0].transcript[0].text,/local audio test/i)
 fs.copyFileSync(saved.assets[0].path,path.join(dir,'Offline-Voice.wav'))
 fs.writeFileSync(path.join(dir,'Offline-Workbench.png'),(await w.webContents.capturePage()).toPNG());console.log('PASS: desktop settings discovery -> offline TTS -> library -> SenseVoice -> saved transcript without main model or API key')
 app.exit(0)
 }catch(e){console.error(e);app.exit(1)}
}))
require(path.resolve('build/main/index.cjs'))
