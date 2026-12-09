import { z } from 'zod'

export const fps = 30
export const frame = (seconds: number) => Math.round(seconds * fps) / fps
export const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value))
const seconds = z.number().min(0).max(86400)
const id = z.string().uuid()
const wordSchema = z.object({start: seconds,end:seconds,text:z.string().min(1).max(6000)}).refine(w=>w.end>w.start)
export const transcriptSchema = z.object({
  words:z.array(wordSchema).max(6000).optional(),
  start: seconds, end: seconds, text: z.string().trim().min(1).max(6000),
}).refine((item) => item.end > item.start)
export const assetSchema = z.object({
  kind:z.enum(['video','audio']).optional(),
  id, path: z.string().min(1), name: z.string().min(1), duration: seconds, hasAudio: z.boolean(),
  transcript: z.array(transcriptSchema),
})
export const looks = { original: ['原色','none','null'], mono: ['黑白','grayscale(1)','hue=s=0'], vivid: ['鲜艳','saturate(1.5)','eq=saturation=1.5'], muted: ['低饱和','saturate(0.5)','eq=saturation=0.5'] } as const
export const transitions={cut:'直接切换',black:'淡至黑场',white:'淡至白场'} as const
const clipProps = {
  transition:z.enum(['cut','black','white']).optional(),
  transitionSeconds:z.number().min(.1).max(3).optional(),
  zoomStart:z.number().min(1).max(3).optional(),zoomEnd:z.number().min(1).max(3).optional(),
  look: z.enum(['original','mono','vivid','muted']).optional(),
  from: seconds, to: seconds, speed: z.number().min(0.5).max(2),
  volume: z.number().min(0).max(1),
}
export const clipSchema = z.object({ id, assetId: id, ...clipProps })
  .refine(({ from, to, speed }) => to - from >= speed / fps - 1e-8)
export const styleSchema = z.enum(['pop', 'slide', 'pulse', 'fade', 'none'])
export const shapeSchema = z.enum(['text', 'badge', 'arrow'])
export const soundSchema = z.enum(['ding', 'whoosh', 'hit'])
const effectProps = {
  start: seconds, duration: z.number().min(1 / fps).max(300),
  text: z.string().trim().min(1).max(100), shape: shapeSchema, style: styleSchema,
  x: z.number().min(0.05).max(0.95), y: z.number().min(0.05).max(0.95),
  color: z.string().regex(/^#[0-9a-f]{6}$/i), size: z.number().min(14).max(190),
}
const soundProps = { start: seconds, preset: soundSchema, volume: z.number().min(0).max(1) }
export const effectSchema = z.object({ id, ...effectProps })
export const cueSchema = z.object({ id, ...soundProps })
export const layerTracks=['v2','v3','a1','a2'] as const
export type LayerTrack=typeof layerTracks[number]
export const isLayerTrack=(s:string):s is LayerTrack=>layerTracks.some(t=>t===s)
export const layerSchema=z.object({id,assetId:id,track:z.enum(layerTracks),start:seconds,from:seconds,to:seconds,
  x:z.number().min(0).max(1),y:z.number().min(0).max(1),scale:z.number().min(.05).max(1),volume:z.number().min(0).max(1)})
export type Layer=z.infer<typeof layerSchema>
export const deliverySchema=z.object({height:z.union([z.literal(720),z.literal(1080),z.literal(2160)]),rate:z.union([z.literal(24),z.literal(25),z.literal(30),z.literal(50),z.literal(60)])})
export const tracks = ['video', 'effects', 'sound', 'captions',...layerTracks] as const
export const trackSchema = z.enum(tracks)
export const projectSchema = z.object({
  artifacts:z.array(z.object({id:z.string().uuid(),name:z.string().max(160),format:z.enum(['glb','png'])})).max(500).optional(),
  layers:z.array(layerSchema).max(1000).optional(),delivery:deliverySchema.optional(),
  glossary:z.array(z.object({from:z.string().trim().min(1).max(60),to:z.string().trim().min(1).max(60)})).max(100).optional(),
  version: z.literal(1), title: z.string().trim().min(1).max(120),
  aspect: z.enum(['16:9', '9:16']),
  assets: z.array(assetSchema), clips: z.array(clipSchema), effects: z.array(effectSchema),
  sounds: z.array(cueSchema), captions: z.boolean(), locked: z.array(trackSchema),
})
export type Project = z.infer<typeof projectSchema>
export type Asset = z.infer<typeof assetSchema>
export type Effect = z.infer<typeof effectSchema>
export type Cue = z.infer<typeof cueSchema>
export type Transcript = z.infer<typeof transcriptSchema>
export type Track = z.infer<typeof trackSchema>

export const freshProject = (): Project => ({
  version: 1, title: '未命名工程', aspect: '16:9', assets: [], clips: [],
  effects: [], sounds: [], captions: false, locked: [],
})

export const canvasSize = (project: Project) =>
  project.aspect === '16:9' ? { width: 1280, height: 720 } : { width: 720, height: 1280 }

export function clipLayout(project: Project) {
  let cursor = 0
  return project.clips.map((clip) => {
    const startFrame = cursor
    cursor += Math.max(1, Math.round((clip.to - clip.from) / clip.speed * fps))
    return { ...clip, start: startFrame / fps, end: cursor / fps, frames: cursor - startFrame }
  })
}

export function projectDuration(project: Project) {
  return Math.max(clipLayout(project).at(-1)?.end ?? 0,...(project.layers??[]).map(l=>l.start+l.to-l.from))
}

export function timelineTranscript(project: Project): Transcript[] {
  return clipLayout(project).flatMap((clip) =>
    (project.assets.find((asset) => asset.id === clip.assetId)?.transcript ?? []).flatMap((line) => {
      const from = Math.max(line.start, clip.from)
      const to = Math.min(line.end, clip.to)
      if (to <= from) return []
      const start = clip.start + (from - clip.from) / clip.speed
      const end = Math.min(clip.end, clip.start + (to - clip.from) / clip.speed)
      const words=line.words?.flatMap(w=>{
        const a=Math.max(from,w.start), b=Math.min(to,w.end)
        if(b<=a) return []
        const ws=clip.start+(a-clip.from)/clip.speed,we=Math.min(end,clip.start+(b-clip.from)/clip.speed)
        return we>ws?[{text:w.text,start:ws,end:we}]:[]
      })
      return end > start ? [{ start, end, text: line.text, ...(words?.length?{words}:{}) }] : []
    }),
  )
}

export function zoomAt(clip:{zoomStart?:number;zoomEnd?:number;frames:number},index:number){
  const start=clip.zoomStart??1, end=clip.zoomEnd??1
  return start+(end-start)*clamp(index/Math.max(1,clip.frames-1),0,1)
}

export function clipAt(project: Project, seconds: number) {
  return clipLayout(project).find((clip) => seconds >= clip.start && seconds < clip.end)
}

export function readProject(value: unknown) {
  const project = projectSchema.parse(value)
  const assets = new Map(project.assets.map((asset) => [asset.id, asset]))
  for (const collection of [project.assets, project.clips, project.effects, project.sounds,project.layers??[]]) {
    if (new Set(collection.map((item) => item.id)).size !== collection.length) throw new Error('工程包含重复 ID')
  }
  for (const clip of project.clips) {
    const asset = assets.get(clip.assetId)
    if (!asset || asset.kind==='audio' || clip.to > asset.duration + 1e-6) throw new Error('视频片段超出素材范围')
  }
  for(const track of layerTracks){
    let end=0
    for(const l of (project.layers??[]).filter(l=>l.track===track).sort((a,b)=>a.start-b.start)){
      const a=assets.get(l.assetId)
      if(!a || l.to>a.duration+1e-6 || l.to-l.from<1/fps-1e-6 || l.start+l.to-l.from>86400)throw new Error('轨道片段超出素材范围')
      if(track.startsWith('v')?a.kind==='audio':!a.hasAudio)throw new Error('素材类型与轨道不匹配')
      if(l.start<end-1e-6)throw new Error('同轨片段不能重叠，请调整时间或选择另一轨')
      end=l.start+l.to-l.from
    }
  }
  return project
}

export const commands = {
  insert_layer:z.object({assetId:id,track:z.enum(layerTracks),start:seconds}),
  edit_layer:layerSchema.omit({assetId:true,id:true}).partial().extend({id}),
  delete_layer:z.object({id}), split_layer:z.object({id,time:seconds}),
  glossary_rule:z.object({from:z.string().trim().min(1).max(60),to:z.string().trim().max(60)}),
  apply_glossary:z.object({}),
  correct_caption: z.object({ assetId: id, line: z.number().int().min(0), expected: z.string(), text: z.string().trim().min(1).max(6000) }),
  insert_clip: z.object({ assetId: id }),
  split_clip: z.object({ id, time: seconds }),
  edit_clip: z.object({ id, ...z.object(clipProps).partial().shape }),
  delete_clip: z.object({ id }),
  move_clip: z.object({ id, direction: z.enum(['earlier', 'later']) }),
  add_effect: z.object(effectProps),
  edit_effect: z.object({ id, ...z.object(effectProps).partial().shape }),
  delete_effect: z.object({ id }),
  add_sound: z.object(soundProps),
  edit_sound: z.object({ id, ...z.object(soundProps).partial().shape }),
  delete_sound: z.object({ id }),
  set_captions: z.object({ enabled: z.boolean() }),
} as const
export type CommandName = keyof typeof commands

const editableTrack: Record<CommandName, Track> = {
  insert_layer:'v2',edit_layer:'v2',delete_layer:'v2',split_layer:'v2',glossary_rule:'captions',apply_glossary:'captions',correct_caption: 'captions', insert_clip: 'video', split_clip: 'video', edit_clip: 'video', delete_clip: 'video', move_clip: 'video',
  add_effect: 'effects', edit_effect: 'effects', delete_effect: 'effects',
  add_sound: 'sound', edit_sound: 'sound', delete_sound: 'sound', set_captions: 'captions',
}

function indexOf(items: { id: string }[], id: string) {
  const index = items.findIndex((item) => item.id === id)
  if (index < 0) throw new Error('找不到选中元素，请重新选择')
  return index
}

export function applyCommand(project: Project, name: CommandName, input: unknown): Project {
  const layerAction=name.endsWith('_layer')
  const existing=layerAction && name!=='insert_layer' ? (project.layers??[]).find(l=>l.id===commands.delete_layer.parse(input).id):undefined
  if(layerAction && name!=='insert_layer' && !existing)throw new Error('找不到轨道片段')
  const track=name==='insert_layer'?commands.insert_layer.parse(input).track:existing?.track??editableTrack[name]
  if(name==='edit_layer' && project.locked.includes(commands.edit_layer.parse(input).track??track))throw new Error('目标轨道已锁定')
  if (project.locked.includes(track)) throw new Error('该轨道已锁定')
  const next = structuredClone(project)
  switch (name) {
    case 'insert_layer':{
      const d=commands.insert_layer.parse(input),a=next.assets[indexOf(next.assets,d.assetId)]
      ;(next.layers??=[]).push({...d,id:crypto.randomUUID(),from:0,to:a.duration,x:.63,y:.06,scale:.32,volume:d.track.startsWith('v')?0:1})
      break
    }
    case 'edit_layer':{Object.assign(next.layers![indexOf(next.layers!,existing!.id)],commands.edit_layer.parse(input));break}
    case 'delete_layer':{next.layers!.splice(indexOf(next.layers!,existing!.id),1);break}
    case 'split_layer':{
      const l=next.layers![indexOf(next.layers!,existing!.id)],cut=frame(commands.split_layer.parse(input).time)
      const source=l.from+cut-l.start
      if(source-l.from<1/fps-1e-6||l.to-source<1/fps-1e-6)throw new Error('请在片段内切分')
      next.layers!.push({...l,id:crypto.randomUUID(),start:cut,from:source});l.to=source;break
    }
    case 'glossary_rule': {
      const rule=commands.glossary_rule.parse(input)
      next.glossary=(next.glossary??[]).filter(r=>r.from!==rule.from)
      if(rule.to) next.glossary.push(rule)
      break
    }
    case 'apply_glossary': {
      const rules=[...(next.glossary??[])].sort((a,b)=>b.from.length-a.from.length)
      if(!rules.length) throw new Error('请先添加专名规则')
      const map=new Map(rules.map(r=>[r.from,r.to]))
      const pattern=new RegExp(rules.map(r=>r.from.split('').map(ch=>'\\u'+ch.charCodeAt(0).toString(16).padStart(4,'0')).join('')).join('|'),'g')
      const fix=(v:string)=>v.replace(pattern,m=>map.get(m)!)
      for(const a of next.assets)for(const line of a.transcript){
        const text=fix(line.text)
        if(text===line.text) continue
        if(line.words){
          const words=line.words.map(w=>({...w,text:fix(w.text)}))
          if(words.map(w=>w.text).join('')===text) line.words=words
          else delete line.words
        }
        line.text=text
      }
      break
    }
    case 'correct_caption': {
      const data = commands.correct_caption.parse(input)
      const line = next.assets[indexOf(next.assets, data.assetId)].transcript[data.line]
      if (!line || line.text !== data.expected) throw new Error('台词已变更，请先重新搜索')
      if(line.text!==data.text) delete line.words // old token labels no longer necessarily align
      line.text = data.text
      break
    }
    case 'insert_clip': {
      const { assetId } = commands.insert_clip.parse(input)
      const asset = next.assets[indexOf(next.assets, assetId)]
      next.clips.push({ id: crypto.randomUUID(), assetId, from: 0, to: asset.duration, speed: 1, volume: 1 })
      break
    }
    case 'split_clip': {
      const { id, time } = commands.split_clip.parse(input)
      const index = indexOf(next.clips, id)
      const clip = clipLayout(next)[index]
      const cut = clip.from + (frame(time) - clip.start) * clip.speed
      if (cut - clip.from < clip.speed / fps - 1e-8 || clip.to - cut < clip.speed / fps - 1e-8) {
        throw new Error('请把播放头移到片段内部')
      }
      const original = next.clips[index]
      const splitFrame=Math.round((cut-clip.from)/clip.speed*fps)
      const moving=original.zoomStart!==undefined||original.zoomEnd!==undefined
      next.clips.splice(index,1,
        {...original,to:cut,...(moving?{zoomEnd:zoomAt(clip,splitFrame-1)}:{})},
        {...original,id:crypto.randomUUID(),from:cut,...(original.transition?{transition:'cut' as const}:{}),...(moving?{zoomStart:zoomAt(clip,splitFrame)}:{})})
      break
    }
    case 'edit_clip': {
      const data = commands.edit_clip.parse(input)
      const index = indexOf(next.clips, data.id)
      next.clips[index] = { ...next.clips[index], ...data }
      break
    }
    case 'delete_clip': {
      next.clips.splice(indexOf(next.clips, commands.delete_clip.parse(input).id), 1)
      break
    }
    case 'move_clip': {
      const { id, direction } = commands.move_clip.parse(input)
      const index = indexOf(next.clips, id)
      const target = index + (direction === 'earlier' ? -1 : 1)
      if (target >= 0 && target < next.clips.length) {
        const [clip] = next.clips.splice(index, 1)
        next.clips.splice(target, 0, clip)
      }
      break
    }
    case 'add_effect': {
      const data = commands.add_effect.parse(input)
      if (data.start >= projectDuration(next)) throw new Error('动效起点超出了时间线')
      next.effects.push({ id: crypto.randomUUID(), ...data, start: frame(data.start) })
      break
    }
    case 'edit_effect': {
      const data = commands.edit_effect.parse(input)
      if (data.start !== undefined && data.start >= projectDuration(next)) throw new Error('动效起点超出了时间线')
      const index = indexOf(next.effects, data.id)
      next.effects[index] = { ...next.effects[index], ...data }
      if (data.start !== undefined) next.effects[index].start = frame(data.start)
      break
    }
    case 'delete_effect': {
      next.effects.splice(indexOf(next.effects, commands.delete_effect.parse(input).id), 1)
      break
    }
    case 'add_sound': {
      const data = commands.add_sound.parse(input)
      if (data.start >= projectDuration(next)) throw new Error('音效起点超出了时间线')
      next.sounds.push({ id: crypto.randomUUID(), ...data, start: frame(data.start) })
      break
    }
    case 'edit_sound': {
      const data = commands.edit_sound.parse(input)
      if (data.start !== undefined && data.start >= projectDuration(next)) throw new Error('音效起点超出了时间线')
      const index = indexOf(next.sounds, data.id)
      next.sounds[index] = { ...next.sounds[index], ...data }
      if (data.start !== undefined) next.sounds[index].start = frame(data.start)
      break
    }
    case 'delete_sound': {
      next.sounds.splice(indexOf(next.sounds, commands.delete_sound.parse(input).id), 1)
      break
    }
    case 'set_captions': {
      next.captions = commands.set_captions.parse(input).enabled
      break
    }
  }
  return readProject(next)
}

export function parseSubtitles(contents: string): Transcript[] {
  const lines = contents.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n')
  const pattern = /^\s*((?:\d{1,3}:)?\d{2}:\d{2}[,.]\d{3})\s*-->\s*((?:\d{1,3}:)?\d{2}:\d{2}[,.]\d{3})/
  const toSeconds = (stamp: string) => stamp.replace(',', '.').split(':')
    .reduce((value, unit) => value * 60 + Number(unit), 0)
  const result: Transcript[] = []
  for (let index = 0; index < lines.length; index++) {
    const match = lines[index].match(pattern)
    if (!match) continue
    const text: string[] = []
    while (index + 1 < lines.length && lines[index + 1].trim() && !pattern.test(lines[index + 1])) {
      text.push(lines[++index].trim())
    }
    const raw=text.join(' '), start=toSeconds(match[1]), end=toSeconds(match[2])
    const marks=[...raw.matchAll(/<((?:\d{1,3}:)?\d{2}:\d{2}[.,]\d{3})>/g)]
    const pieces=[{at:start,pos:0},...marks.map(m=>({at:toSeconds(m[1]),pos:m.index!+m[0].length}))]
    const valid=marks.length && pieces.every((m,i)=>m.at>=start && m.at<=end && (!i || m.at>=pieces[i-1].at))
    const strip=(v:string)=>v.replace(/<[^>]+>/g,'').trim()
    const words=valid?pieces.flatMap((m,i)=>{
      const t=strip(raw.slice(m.pos,marks[i]?.index??raw.length)), to=pieces[i+1]?.at??end
      return t && to>m.at?[{start:m.at,end:to,text:t}]:[]
    }):[]
    const parsed = transcriptSchema.safeParse({
      start, end, text:strip(raw), ...(words.length?{words}:{}),
    })
    if (parsed.success) result.push(parsed.data)
  }
  if (!result.length) throw new Error('没有找到有效的 SRT 或 VTT 台词')
  return result.sort((a, b) => a.start - b.start)
}

export const cueLength = { ding: 0.36, whoosh: 0.46, hit: 0.24 }

export function attachCapabilityResult(project:Project,result:import('./bridge').CapResult):Project{
 if(result.asset||result.artifact)return readProject({...project,...(result.asset?{assets:[...project.assets,result.asset]}:{}),...(result.artifact?{artifacts:[...(project.artifacts??[]),result.artifact]}:{})})
 if(result.transcript?.length && result.sourceId){
   if(project.locked.includes('captions'))throw Error('字幕轨已锁定')
   const lines=result.transcript
   return readProject({...project,assets:project.assets.map(a=>a.id!==result.sourceId?a:{...a,transcript:[...a.transcript.filter(l=>!lines.some(r=>r.start<l.end&&r.end>l.start)),...lines].sort((x,y)=>x.start-y.start)})})
 }
 return project
}
