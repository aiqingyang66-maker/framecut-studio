import { execFile, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, rename, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, extname, isAbsolute, join } from 'node:path'
import { promisify } from 'node:util'
import { Resvg } from '@resvg/resvg-js'
import { overlaySvg } from '../shared/overlay'
import { zoomAt, looks, canvasSize, clipLayout, cueLength, fps, projectDuration, timelineTranscript, type Asset, type Project } from '../shared/project'

const runFile = promisify(execFile)
const videoExtensions = new Set(['.mp4', '.mov', '.mkv', '.webm', '.m4v', '.avi', '.mts'])
export const audioExt=['wav','mp3','m4a','aac','flac','ogg','opus']
let filterFileOption: Promise<string> | undefined
export const mediaTool = async (cmd: string, args: string[], timeout = 30_000, signal?: AbortSignal) => {
  try {
    return await runFile(cmd, args, { windowsHide: true, timeout, signal, maxBuffer: 8 * 1024 * 1024, encoding: 'buffer' })
  } catch (error) {
    const failure = error as { code?: string; stderr?: Buffer }
    if (failure.code === 'ENOENT') throw new Error(`找不到 ${cmd}。请确认处理程序路径或 PATH 设置。`)
    const diagnostic = failure.stderr?.toString().trim().split('\n').slice(-3).join('\n')
    if (diagnostic) throw new Error(diagnostic)
    throw error
  }
}

export async function checkVideoPath(path: string) {
  if (!isAbsolute(path) || !videoExtensions.has(extname(path).toLowerCase()) || !(await stat(path)).isFile()) {
    throw new Error('请选择有效的本地视频文件')
  }
}

export async function inspectMedia(path: string): Promise<Asset> {
  const audioFile=audioExt.includes(extname(path).slice(1).toLowerCase())
  if(audioFile){if(!isAbsolute(path)||!(await stat(path)).isFile())throw new Error('无效音频路径')}else await checkVideoPath(path)
  const { stdout } = await mediaTool('ffprobe', [
    '-v', 'error', '-protocol_whitelist', 'file', '-show_entries', 'stream=codec_type,duration:format=duration', '-of', 'json', path,
  ])
  const data = JSON.parse(stdout.toString()) as {
    streams?: { codec_type?: string; duration?: string }[]
    format?: { duration?: string }
  }
  const video = data.streams?.find((stream) => stream.codec_type === 'video')
  const duration = Number((!audioFile && video?.duration) || data.format?.duration)
  if ((audioFile?!data.streams?.some(s=>s.codec_type==='audio'):!video) || !Number.isFinite(duration) || duration < 1 / fps || duration > 86_400) {
    throw new Error('这个文件没有可用的视频流或时长')
  }
  return {
    ...(audioFile?{kind:'audio' as const}:{}), id: crypto.randomUUID(), name: basename(path), path, duration, hasAudio: data.streams!.some((s) => s.codec_type === 'audio'),
    transcript: [],
  }
}

export async function makeProxy(path: string, output: string) {
  await mediaTool('ffmpeg', ['-hide_banner', '-v', 'error', '-nostdin', '-y',
    '-protocol_whitelist', 'file', '-i', path, '-map', '0:v:0', '-map', '0:a:0?',
    '-vf', "scale='min(1280,iw)':-2", '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '22',
    '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-movflags', '+faststart', output,
  ], 20 * 60_000)
}

export async function grabFrame(path: string, time: number, signal: AbortSignal) {
  const { stdout } = await mediaTool('ffmpeg', ['-hide_banner', '-v', 'error', '-nostdin',
    '-ss', time.toFixed(4), '-protocol_whitelist', 'file', '-i', path,
    '-frames:v', '1', '-vf', 'scale=640:-2', '-f', 'image2pipe', '-vcodec', 'mjpeg', '-',
  ], 30_000, signal)
  if (!stdout.length) throw new Error('这个时间点没有可读取的画面')
  return `data:image/jpeg;base64,${stdout.toString('base64')}`
}

export async function makeSounds(directory: string) {
  await mkdir(directory, { recursive: true })
  for (const [name, length] of Object.entries(cueLength)) {
    const rate = 48000
    const samples = Math.round(rate * length)
    const wave = Buffer.alloc(44 + samples * 2)
    wave.write('RIFF', 0)
    wave.writeUInt32LE(wave.length - 8, 4)
    wave.write('WAVEfmt ', 8)
    wave.writeUInt32LE(16, 16)
    wave.writeUInt16LE(1, 20)
    wave.writeUInt16LE(1, 22)
    wave.writeUInt32LE(rate, 24)
    wave.writeUInt32LE(rate * 2, 28)
    wave.writeUInt16LE(2, 32)
    wave.writeUInt16LE(16, 34)
    wave.write('data', 36)
    wave.writeUInt32LE(samples * 2, 40)
    let rand = 1
    for (let index = 0; index < samples; index++) {
      const t = index / rate
      rand = (1664525 * rand + 1013904223) >>> 0
      const noise = rand / 0x80000000 - 1
      const signal = name === 'ding'
        ? Math.exp(-t * 13) * (Math.sin(t * 2 * Math.PI * 1046) + Math.sin(t * 2 * Math.PI * 1568) * 0.24)
        : name === 'hit'
          ? Math.exp(-t * 19) * (Math.sin(2 * Math.PI * (112 * t - 140 * t * t)) + 0.16 * noise)
          : Math.sin(t / length * Math.PI) ** 2 * (0.39 * noise + 0.45 * Math.sin(2 * Math.PI * (160 * t + t * t * 390)))
      wave.writeInt16LE(Math.round(signal * Math.min(1, t * 380) * 12500), 44 + index * 2)
    }
    await writeFile(join(directory, `${name}.wav`), wave)
  }
}

function cameraFilter(c:ReturnType<typeof clipLayout>[number],width:number,height:number,at?:number,rate=fps){
  const a=c.zoomStart??1,b=c.zoomEnd??1
  if(a===1&&b===1)return 'null'
  const z=at===undefined?`${a}+(${b}-${a})*on/${Math.max(1,c.frames-1)}`:String(zoomAt(c,at))
  return `zoompan=z='${z}':x='iw/2-iw/zoom/2':y='ih/2-ih/zoom/2':d=1:s=${width}x${height}:fps=${rate}`
}

export async function exportMovie(
  project: Project, output: string, soundsDirectory: string, signal: AbortSignal, progress: (fraction: number) => void,
) {
  const clips = clipLayout(project)
  const duration = projectDuration(project)
  if (!duration) throw new Error('时间线为空')
  const {height:h,rate}=project.delivery??{height:720,rate:30}
  const width=project.aspect==='16:9'?h*16/9:h,height=project.aspect==='16:9'?h:h*16/9
  const transcript = timelineTranscript(project)
  const baseRate=Math.max(fps,rate)
  const total = Math.max(1,Math.round(duration*rate))
  const overlays = clips.some(c=>c.transition && c.transition!=='cut') || project.effects.some((effect) => effect.start < duration) || (project.captions && transcript.length > 0)
  const assets = new Map(project.assets.map((asset) => [asset.id, asset]))
  const cues = project.sounds.filter((cue) => cue.volume > 0 && cue.start < duration)
  const workspace = await mkdtemp(join(tmpdir(), 'framecut-render-'))
  const partial = join(dirname(output), `.framecut-${crypto.randomUUID()}.mp4`)
  try {
    const args = ['-hide_banner', '-v', 'warning', '-nostdin', '-y', '-progress', 'pipe:1', '-filter_complex_threads', '1']
    const filters: string[] = []
    const firstClip = overlays ? 1 : 0
    if (overlays) args.push('-f', 'image2pipe', '-framerate', String(rate), '-c:v', 'png', '-i', 'pipe:0')
    for (const [index, clip] of clips.entries()) {
      const asset = assets.get(clip.assetId)!
      await checkVideoPath(asset.path)
      const input = index + firstClip
      const count=Math.max(1,Math.round(clip.end*baseRate)-Math.round(clip.start*baseRate)), clipTime=count/baseRate
      args.push('-ss', clip.from.toFixed(6), '-t', (clip.to - clip.from).toFixed(6), '-protocol_whitelist', 'file', '-i', asset.path)
      filters.push(
        `[${input}:v:0]setpts=(PTS-STARTPTS)/${clip.speed},fps=${baseRate},scale=${width}:${height}:force_original_aspect_ratio=decrease:force_divisible_by=2:reset_sar=1,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,setsar=1,tpad=stop_mode=clone:stop_duration=1,trim=end_frame=${count},${looks[clip.look ?? 'original'][2]},${cameraFilter({...clip,frames:count},width,height,undefined,baseRate)},format=yuv420p[v${index}]`,
      )
      filters.push(asset.hasAudio
        ? `[${input}:a:0]asetpts=PTS-STARTPTS,atempo=${clip.speed},aresample=48000,aformat=channel_layouts=stereo,volume=${clip.volume},apad,atrim=duration=${clipTime}[a${index}]`
        : `anullsrc=r=48000:cl=stereo,atrim=duration=${clipTime}[a${index}]`)
    }
    const end=clips.at(-1)?.end??0
    let segments=clips.map((_,i)=>`[v${i}][a${i}]`)
    const extraFrames=Math.round(duration*baseRate)-Math.round(end*baseRate)
    if(extraFrames>0 || !segments.length){
      const d=Math.max(1,extraFrames)/baseRate
      filters.push(`color=black:s=${width}x${height}:r=${baseRate},trim=end_frame=${Math.max(1,extraFrames)}[tailv]`,`anullsrc=r=48000:cl=stereo,atrim=duration=${d}[taila]`)
      segments.push('[tailv][taila]')
    }
    filters.push(`${segments.join('')}concat=n=${segments.length}:v=1:a=1[basev][basea]`)
    filters.push(`[basev]fps=${rate}[cadence]`)
    let base='cadence',input=firstClip+clips.length
    const mix:string[]=[]
    const layers=[...(project.layers??[])].sort((a,b)=>a.track.localeCompare(b.track))
    for(const [i,l] of layers.entries()){
      const a=assets.get(l.assetId)!,len=l.to-l.from
      args.push('-ss',String(l.from),'-t',String(len),'-protocol_whitelist','file','-i',a.path)
      if(l.track.startsWith('v')){
        const w=Math.max(2,Math.round(width*l.scale/2)*2),h=Math.max(2,Math.round(height*l.scale/2)*2)
        const x=Math.round(Math.min(l.x,1-l.scale)*width),y=Math.round(Math.min(l.y,1-l.scale)*height)
        filters.push(`[${input}:v:0]fps=${rate},scale=${w}:${h}:force_original_aspect_ratio=decrease:force_divisible_by=2:reset_sar=1,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2,setsar=1,setpts=PTS-STARTPTS+${l.start}/TB[pip${i}]`,
          `[${base}][pip${i}]overlay=${x}:${y}:eof_action=pass:repeatlast=0:enable='gte(t,${l.start})*lt(t,${l.start+len})'[layer${i}]`)
        base='layer'+i
      }
      if(l.volume>0 && a.hasAudio){
        filters.push(`[${input}:a:0]asetpts=PTS-STARTPTS,aresample=48000,aformat=channel_layouts=stereo,volume=${l.volume},adelay=${Math.round(l.start*48000)}S:all=1[la${i}]`);mix.push(`[la${i}]`)
      }
      input++
    }
    if(overlays){filters.push(`[0:v]scale=${width}:${height},format=rgba[decoration]`,`[${base}][decoration]overlay=shortest=1[outv]`);base='outv'}
    for(const [i,cue] of cues.entries()){
      args.push('-i',join(soundsDirectory,`${cue.preset}.wav`))
      filters.push(`[${input++}:a]aformat=sample_rates=48000:channel_layouts=stereo,volume=${cue.volume},adelay=${Math.round(cue.start*48000)}S:all=1[s${i}]`)
      mix.push(`[s${i}]`)
    }
    if(mix.length)filters.push(`[basea]${mix.join('')}amix=inputs=${mix.length+1}:duration=first:normalize=0,alimiter=limit=0.96:level=0:latency=1[outa]`)
    const graph = join(workspace, 'compose.txt')
    await writeFile(graph, filters.join(';\n'), 'utf8')
    filterFileOption ??= mediaTool('ffmpeg', ['-version']).then(({ stdout }) => {
      const major = Number(/ffmpeg version (?:n)?(\d+)/.exec(stdout.toString())?.[1])
      return major < 7 ? '-filter_complex_script' : '-/filter_complex'
    }).catch((error) => {
      filterFileOption = undefined
      throw error
    })
    args.push(await filterFileOption, graph, '-map', `[${base}]`,
      '-map', mix.length ? '[outa]' : '[basea]', '-frames:v', String(total), '-t', String(total/rate), '-r',String(rate), '-c:v',
      'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k',
      '-movflags', '+faststart', partial)
    signal.throwIfAborted()
    const child = spawn('ffmpeg', args, { windowsHide: true, signal, stdio: ['pipe', 'pipe', 'pipe'] })
    let errors = ''
    let pending = ''
    let reported = 0
    child.stderr.setEncoding('utf8').on('data', (text: string) => { errors = (errors + text).slice(-4000) })
    child.stdout.setEncoding('utf8').on('data', (text: string) => {
      const lines = (pending + text).split(/\r?\n/g)
      pending = lines.pop() ?? ''
      for (const line of lines) {
        if (!line.startsWith('frame=')) continue
        const completed = Number(line.slice(6).trim())
        if (Number.isFinite(completed) && completed > reported) {
          reported = completed
          progress(Math.min(0.99, completed / total))
        }
      }
    })
    child.stdin.on('error', () => {})
    const exit = once(child, 'close')
    const writeLayers = async () => {
      if (overlays) {
        let lastSvg = ''
        let png: Uint8Array = new Uint8Array(0)
        for (let index = 0; index < total; index++) {
          signal.throwIfAborted()
          if (child.exitCode !== null || child.stdin.destroyed) return
          const svg = overlaySvg(project, transcript, index / rate)
          if (svg !== lastSvg) {
            png = new Resvg(svg, { font: { defaultFontFamily: 'Microsoft YaHei' } }).render().asPng()
            lastSvg = svg
          }
          if (!child.stdin.write(png)) {
            await new Promise<void>((resolve, reject) => {
              const finish = () => { cleanup(); resolve() }
              const fail = (error: Error) => { cleanup(); reject(error) }
              const cleanup = () => {
                child.stdin.off('drain', finish).off('close', finish).off('error', fail)
              }
              child.stdin.once('drain', finish).once('close', finish).once('error', fail)
            }).catch((error: NodeJS.ErrnoException) => {
              if (error.code !== 'EPIPE') throw error
            })
          }
        }
      }
      child.stdin.end()
    }
    try {
      const [[code]] = await Promise.all([exit, writeLayers()])
      if (code !== 0) throw new Error(errors.trim() || 'FFmpeg 导出失败')
    } catch (error) {
      child.kill()
      await exit.catch(() => {})
      if ((error as { code?: string }).code === 'ENOENT') throw new Error('找不到 FFmpeg，请检查 PATH')
      throw error
    }
    signal.throwIfAborted()
    await rename(partial, output)
    progress(1)
  } finally {
    await Promise.all([
      rm(workspace, { recursive: true, force: true }),
      rm(partial, { force: true }),
    ])
  }
}

// Bounded local sampler: original asset timestamps, not edited timeline timestamps.
export async function scanShots(path:string, from:number, duration:number, signal:AbortSignal) {
  if(!Number.isFinite(from)||from<0||!Number.isFinite(duration)||duration<=0||duration>60) throw new Error('抽样范围无效')
  const {stdout}=await mediaTool('ffmpeg',['-v','error','-nostdin','-ss',String(from),'-t',String(duration),
    '-protocol_whitelist','file','-i',path,'-map','0:v:0','-vf','fps=4,scale=64:36,format=gray','-f','rawvideo','-'],30000,signal)
  const size=64*36, cuts:number[]=[], samples:{time:number;brightness:number;edge:number}[]=[]
  for(let i=0;i+size<=stdout.length;i+=size){
    let light=0,edge=0,diff=0
    for(let j=0;j<size;j++){
      const v=stdout[i+j]; light+=v
      if(j%64) edge+=Math.abs(v-stdout[i+j-1])
      if(i) diff+=Math.abs(v-stdout[i-size+j])
    }
    const time=from+i/size/4
    if(i && diff/size>36) cuts.push(time)
    samples.push({time,brightness:Math.round(light/size),edge:Math.round(edge/(63*36))})
  }
  if(!samples.length) throw new Error('此区间未采到画面')
  return {sampleHz:4,cuts,samples,note:'像素变化为候选切镜；闪光、快速运动也可能触发；低边缘强度不等于失焦。'}
}
export async function scanAudio(path:string,from:number,duration:number,signal:AbortSignal){
  if(!Number.isFinite(from)||from<0||!Number.isFinite(duration)||duration<=0||duration>60) throw new Error('音频扫描范围无效')
  const {stdout}=await mediaTool('ffmpeg',['-v','error','-nostdin','-ss',String(from),'-t',String(duration),'-protocol_whitelist','file','-i',path,
    '-map','0:a:0','-ac','1','-ar','8000','-f','s16le','-'],30000,signal)
  const silences:{from:number;to:number}[]=[], accents:number[]=[]
  let quiet:number|null=null, previous=-90
  const close=(end:number)=>{if(quiet!==null && end-quiet>=.25) silences.push({from:quiet,to:end});quiet=null}
  for(let i=0;i+1<stdout.length;i+=800){
    const count=Math.min(400,Math.floor((stdout.length-i)/2))
    let sum=0
    for(let k=0;k<count;k++) sum+=(stdout.readInt16LE(i+k*2)/32768)**2
    const db=10*Math.log10(Math.max(1e-9,sum/count)),t=from+i/16000
    if(db < -42){quiet??=t}else close(t)
    if(db>-35 && db-previous>7 && t-(accents.at(-1)??-1)>.15) accents.push(t)
    previous=db
  }
  close(from+stdout.length/16000)
  return {silences,accents,note:'原片秒数，50ms能量窗；重音是瞬态候选，不等于乐理节拍。'}
}

export async function compositionFrame(project:Project,time:number,signal:AbortSignal){
  time=Math.floor(time*fps+1e-6)/fps
  const clip=clipLayout(project).find(c=>time>=c.start && time<c.end)
  if(time<0||time>=projectDuration(project))throw new Error('此时点超出时间线')
  const {width,height}=canvasSize(project)
  let images='<rect width="100%" height="100%" fill="black"/>'
  async function image(path:string,sec:number,w:number,h:number,x:number,y:number,filters='null'){
    const {stdout}=await mediaTool('ffmpeg',['-v','error','-nostdin','-ss',String(Math.max(0,sec)),'-protocol_whitelist','file','-i',path,'-map','0:v:0','-frames:v','1','-vf',
      `scale=${w}:${h}:force_original_aspect_ratio=decrease:force_divisible_by=2:reset_sar=1,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2,${filters}`,'-f','image2pipe','-vcodec','mjpeg','-'],30000,signal)
    if(!stdout.length)throw new Error('未提取到画面')
    images+=`<image href="data:image/jpeg;base64,${stdout.toString('base64')}" x="${x}" y="${y}" width="${w}" height="${h}"/>`
  }
  if(clip){
    const a=project.assets.find(a=>a.id===clip.assetId)!
    await image(a.path,Math.min(clip.to-.001,clip.from+(time-clip.start)*clip.speed),width,height,0,0,
      looks[clip.look??'original'][2]+','+cameraFilter(clip,width,height,Math.round((time-clip.start)*fps)))
  }
  for(const l of (project.layers??[]).filter(l=>l.track.startsWith('v')&&time>=l.start&&time<l.start+l.to-l.from).sort((a,b)=>a.track.localeCompare(b.track))){
    await image(project.assets.find(a=>a.id===l.assetId)!.path,l.from+time-l.start,Math.max(2,Math.round(width*l.scale/2)*2),Math.max(2,Math.round(height*l.scale/2)*2),Math.round(width*Math.min(l.x,1-l.scale)),Math.round(height*Math.min(l.y,1-l.scale)))
  }
  const svg=overlaySvg(project,timelineTranscript(project),time).replace(/(<svg[^>]*>)/,(_,open)=>open+images)
  return 'data:image/png;base64,'+new Resvg(svg,{fitTo:{mode:'width',value:Math.min(640,width)},font:{defaultFontFamily:'Microsoft YaHei'}}).render().asPng().toString('base64')
}

export async function deriveMedia(input:string,output:string,mode:import('../shared/bridge').ProcessMode,signal:AbortSignal){
  await checkVideoPath(input)
  const audio={normalize:'loudnorm=I=-16:TP=-1.5:LRA=11',denoise:'afftdn=nf=-25',voice:'highpass=f=80,afftdn=nf=-30,acompressor=threshold=0.125:ratio=3,loudnorm=I=-16:TP=-1.5:LRA=11'}
  const args=mode==='upscale'||mode==='interpolate'
    ? ['-vf',mode==='upscale'?"scale=w='min(iw*2,3840)':h='min(ih*2,3840)':force_original_aspect_ratio=decrease:force_divisible_by=2:flags=lanczos":"minterpolate=fps=60:mi_mode=mci",'-c:v','libx264','-preset','veryfast','-pix_fmt','yuv420p','-map','0:a:0?','-c:a','aac']
    : ['-map','0:a:0','-af',audio[mode],'-c:v','libx264','-preset','veryfast','-c:a','aac','-ar','48000']
  await mediaTool('ffmpeg',['-v','error','-nostdin','-n','-protocol_whitelist','file','-i',input,'-map','0:v:0',...args,'-movflags','+faststart',output],90*60_000,signal)
}
