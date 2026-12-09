import { clipLayout, fps, canvasSize, clamp, type Effect, type Project, type Transcript } from './project'

function escapeXml(text: string) {
  return text.replace(/[\u0000-\u001f\ufffe\uffff]/gu, ' ').replace(/[&<>"']/g, (char) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[char] ?? char,
  )
}

function lineWidth(text: string) {
  return [...text].reduce((width, char) => width + (/^[ -~]$/.test(char) ? 0.62 : 1), 0)
}

function wrap(text: string, maxWidth: number): string[] {
  const result: string[] = []
  let row = ''
  for (const char of text) {
    if (row && (char === '\n' || lineWidth(row + char) > maxWidth)) {
      result.push(row)
      row = ''
    }
    if (char !== '\n') row += char
  }
  if (row) result.push(row)
  return result
}

function motion(effect: Effect, age: number) {
  const inTime = Math.min(0.34, effect.duration / 2)
  const u = clamp(age / inTime, 0, 1)
  const fade = clamp((effect.duration - age) / Math.min(0.12, effect.duration / 3), 0, 1)
  if (effect.style === 'pop') {
    const v = u - 1
    return { scale: 1 + 2.7 * v ** 3 + 1.7 * v ** 2, dy: 0, opacity: Math.min(1, u * 4) * fade }
  }
  if (effect.style === 'slide') return { scale: 1, dy: 48 * (1 - u) ** 3, opacity: Math.min(1, u * 3) * fade }
  if (effect.style === 'pulse') return { scale: 1 + 0.09 * Math.sin(age * Math.PI * 5), dy: 0, opacity: fade }
  return { scale: 1, dy: 0, opacity: effect.style === 'fade' ? u * fade : 1 }
}

function font(size: number) {
  return `font-family="Microsoft YaHei, Noto Sans CJK SC, Arial, sans-serif" font-weight="700" font-size="${size}" text-anchor="middle"`
}

function renderEffect(effect: Effect, age: number, width: number, height: number) {
  const m = motion(effect, age)
  const rows = wrap(effect.text, Math.max(4, width * 0.78 / effect.size))
  const rowHeight = effect.size * 1.17
  const plateWidth = Math.min(width * 0.84, Math.max(...rows.map(lineWidth)) * effect.size + 46)
  const plateHeight = rows.length * rowHeight + 16
  const badge = effect.shape === 'badge'
    ? `<rect x="${-plateWidth / 2}" y="${-plateHeight / 2}" width="${plateWidth}" height="${plateHeight}" rx="18" fill="#171324" stroke="${effect.color}" stroke-width="3"/>`
    : ''
  const arrow = effect.shape === 'arrow'
    ? `<path d="M-18 21 L0 42 L18 21 M0 40 V1" transform="translate(0 ${plateHeight / 2})" fill="none" stroke="${effect.color}" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>`
    : ''
  const labels = rows.map((line, index) => {
    const y = (index - (rows.length - 1) / 2) * rowHeight + effect.size * 0.34
    const body = escapeXml(line)
    return `<text ${font(effect.size)} y="${y}" fill="#191024" stroke="#191024" stroke-width="${effect.size * 0.12}" stroke-linejoin="round">${body}</text><text ${font(effect.size)} y="${y}" fill="${effect.color}">${body}</text>`
  }).join('')
  return `<g opacity="${m.opacity}" transform="translate(${effect.x * width} ${effect.y * height + m.dy}) scale(${m.scale})">${badge}${labels}${arrow}</g>`
}

export function overlaySvg(project: Project, transcript: Transcript[], time: number): string {
  const { width, height } = canvasSize(project)
  const shapes = project.effects
    .filter((effect) => time >= effect.start && time < effect.start + effect.duration)
    .map((effect) => renderEffect(effect, time - effect.start, width, height))
  if(project.clips.some(c=>c.transition && c.transition!=='cut')){
    const clips=clipLayout(project), i=clips.findIndex(c=>time>=c.start && time<c.end)
    if(i>=0){
      const c=clips[i],next=clips[i+1], local=Math.floor((time-c.start)*fps+1e-6)
      const tint=(kind:string|undefined,alpha:number)=>{
        if(kind && kind!=='cut' && alpha>0) shapes.unshift(`<rect width="100%" height="100%" fill="${kind==='black'?'#000':'#fff'}" opacity="${Math.min(1,alpha)}"/>`)
      }
      const span=(seconds:number|undefined)=>Math.max(1,Math.min(Math.floor(c.frames/2),Math.round((seconds??.6)*fps/2)))
      tint(c.transition,1-local/span(c.transitionSeconds))
      if(next)tint(next.transition,1-(c.frames-local)/span(next.transitionSeconds))
    }
  }
  const caption = project.captions && transcript.find((line) => time >= line.start && time < line.end)
  if (caption) {
    const size = width < height ? 40 : 42
    const rows = wrap(caption.text.replace(/\s+/g, ' '), width * 0.88 / size).slice(0, 3)
    const y = height * 0.92 - (rows.length - 1) * size * 1.2
    shapes.push(...rows.map((line, index) => {
      const cy = y + index * size * 1.2
      const text = escapeXml(line)
      return `<text ${font(size)} x="${width / 2}" y="${cy}" fill="#11111b" stroke="#11111b" stroke-width="7" stroke-linejoin="round">${text}</text><text ${font(size)} x="${width / 2}" y="${cy}" fill="#ffffff">${text}</text>`
    }))
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${shapes.join('')}</svg>`
}
