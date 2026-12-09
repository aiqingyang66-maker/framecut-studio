import assert from 'node:assert/strict'
import {test} from 'node:test'
import {applyCommand,freshProject,projectDuration,readProject} from '../src/shared/project'
test('多轨：空主轨、同轨重叠、锁轨、切分、跨轨叠加及保存兼容',()=>{
 const v={id:crypto.randomUUID(),name:'v',path:'v.mp4',duration:4,hasAudio:true,transcript:[]}
 const a={...v,id:crypto.randomUUID(),kind:'audio' as const}
 let p=readProject({...freshProject(),assets:[v,a]})
 assert.throws(()=>applyCommand(p,'insert_clip',{assetId:a.id}))
 p=applyCommand(p,'insert_layer',{assetId:a.id,track:'a1',start:1})
 assert.equal(projectDuration(p),5)
 assert.throws(()=>applyCommand(p,'insert_layer',{assetId:a.id,track:'a1',start:2}),/重叠/)
 assert.throws(()=>applyCommand(p,'insert_layer',{assetId:a.id,track:'v2',start:0}),/不匹配/)
 p=applyCommand(p,'insert_layer',{assetId:v.id,track:'v2',start:0})
 const id=p.layers![0].id
 assert.throws(()=>applyCommand({...p,locked:['a1']},'delete_layer',{id}),/锁定/)
 p=applyCommand(p,'split_layer',{id,time:2})
 assert.equal(projectDuration(p),5);assert.deepEqual(p.layers!.map(l=>[l.start,l.from,l.to]),[[1,0,1],[0,0,4],[2,1,4]])
 assert.deepEqual(readProject(JSON.parse(JSON.stringify(p))),p)
})
