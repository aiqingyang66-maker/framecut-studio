import { canvasSize, clamp, clipAt, clipCamera, type DrawPoint, type Effect, type Project, type Transcript } from './project'
import { titleFonts } from './typefaces'
import { sampleAnimation } from './animation'
import { trackingOffset } from './perception'

function escapeXml(text: string) {
  return text.replace(/[\u0000-\u001f\ufffe\uffff]/gu, ' ').replace(/[&<>"']/g, (char) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[char] ?? char,
  )
}

export function lineWidth(text: string) {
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

export function effectMotion(effect: Effect, age: number) {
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

function font(size: number, typeface?: Effect['typeface']) {
  const family = typeface && typeface !== 'default' ? titleFonts[typeface].family : undefined
  const fallback = 'Microsoft YaHei, Noto Sans CJK SC, Arial, sans-serif'
  return `font-family="${family ? `${family}, ${fallback}` : fallback}" font-weight="${family ? 400 : 700}" font-size="${size}" text-anchor="middle"`
}

export function effectLayout(effect: Effect, width: number) {
  const rows = wrap(effect.text, Math.max(4, width * 0.78 / effect.size))
  const rowHeight = effect.size * 1.17
  const plateWidth = Math.min(width * 0.84, Math.max(...rows.map(lineWidth)) * effect.size + 46)
  const plateHeight = rows.length * rowHeight + 16
  return { rows, rowHeight, plateWidth, plateHeight }
}

export function captionLayout(caption: Transcript, width: number, height: number) {
  const size = width < height ? 40 : 42
  const allRows = wrap(caption.text.replace(/\s+/g, ' '), width * 0.88 / size)
  const rows = allRows.slice(0, 3)
  return { size, rows, clipped: allRows.length > rows.length, y: height * 0.92 - (rows.length - 1) * size * 1.2 }
}

export function drawPath(points: DrawPoint[], width: number, height: number) {
  return points.map(({ x, y }) => `${x * width},${y * height}`).join(' ')
}

const stickers = {
  star: 'M0-46 14-15 48-14 22 9 30 43 0 26-30 43-22 9-48-14-14-15Z',
  heart: 'M0 44C-14 30-48 7-48-17c0-29 34-38 48-12 14-26 48-17 48 12C48 7 14 30 0 44Z',
  question: 'M-31-21c0-30 62-34 62 1C31 2 9 6 9 22H-8c-2-25 22-30 22-40 0-13-27-12-27-1v4h-18zm23 54H9v17H-8Z',
} as const

function renderEffect(effect: Effect, age: number, width: number, height: number) {
  const animation = effect.animation && sampleAnimation(effect.animation, age / effect.duration)
  let transform: string
  if (animation) {
    const { x, y, rotation, scale, opacity } = animation
    if (opacity === 0) return ''
    transform = `opacity="${opacity}" transform="translate(${(effect.x + x) * width} ${(effect.y + y) * height}) rotate(${rotation}) scale(${scale})"`
  } else {
    const m = effectMotion(effect, age)
    transform = `opacity="${m.opacity}" transform="translate(${effect.x * width} ${effect.y * height + m.dy}) scale(${m.scale})"`
  }
  if (effect.shape === 'drawing') {
    return `<g ${transform}><polyline points="${drawPath(effect.points ?? [], width, height)}" fill="none" stroke="${effect.color}" stroke-width="${effect.size * 0.12}" stroke-linecap="round" stroke-linejoin="round"/></g>`
  }
  if (effect.shape === 'sticker') {
    return `<g ${transform}><path d="${stickers[effect.sticker ?? 'question']}" fill="${effect.color}" stroke="#191024" stroke-width="5" stroke-linejoin="round" transform="scale(${effect.size / 100})"/></g>`
  }
  const { rows, rowHeight, plateWidth, plateHeight } = effectLayout(effect, width)
  const badge = effect.shape === 'badge'
    ? `<rect x="${-plateWidth / 2}" y="${-plateHeight / 2}" width="${plateWidth}" height="${plateHeight}" rx="18" fill="#171324" stroke="${effect.color}" stroke-width="3"/>`
    : ''
  const lowerThird = effect.shape === 'lower-third'
    ? `<rect x="${-plateWidth / 2}" y="${-plateHeight / 2}" width="${plateWidth}" height="${plateHeight}" rx="8" fill="#191024" fill-opacity="0.9"/><rect x="${-plateWidth / 2 + 8}" y="${-plateHeight / 2 + 6}" width="5" height="${plateHeight - 12}" rx="2" fill="${effect.color}"/>`
    : ''
  const arrow = effect.shape === 'arrow'
    ? `<path d="M-18 21 L0 42 L18 21 M0 40 V1" transform="translate(0 ${plateHeight / 2})" fill="none" stroke="${effect.color}" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>`
    : ''
  const labels = rows.map((line, index) => {
    const y = (index - (rows.length - 1) / 2) * rowHeight + effect.size * 0.34
    const body = escapeXml(line)
    const type = font(effect.size, effect.typeface)
    return `<text ${type} y="${y}" fill="#191024" stroke="#191024" stroke-width="${effect.size * 0.12}" stroke-linejoin="round">${body}</text><text ${type} y="${y}" fill="${effect.color}">${body}</text>`
  }).join('')
  return `<g ${transform}>${badge}${lowerThird}${labels}${arrow}</g>`
}

export function trackedEffect(project: Project, effect: Effect, time: number): Effect {
  const track = effect.faceTrack
  if (!track || track.aspect !== project.aspect) return effect
  const clip = clipAt(project, time)
  if (!clip || track.assetId !== clip.assetId) return effect
  const offset = trackingOffset(track, clip.from + (time - clip.start) * clip.speed)
  if (!offset) return effect
  if (!track.anchor) return { ...effect, x: clamp(effect.x + offset.dx, 0, 1), y: clamp(effect.y + offset.dy, 0, 1) }
  const camera = clipCamera(clip, (time - clip.start) / (clip.end - clip.start))
  const { anchor } = track
  return {
    ...effect,
    x: (anchor.x + offset.dx) * camera.zoom - camera.x * (camera.zoom - 1) + effect.x - anchor.screenX,
    y: (anchor.y + offset.dy) * camera.zoom - camera.y * (camera.zoom - 1) + effect.y - anchor.screenY,
  }
}

export function overlaySvg(project: Project, transcript: Transcript[], time: number): string {
  const { width, height } = canvasSize(project)
  const shapes = project.effects
    .filter((effect) => time >= effect.start && time < effect.start + effect.duration)
    .map((effect) => renderEffect(trackedEffect(project, effect, time), time - effect.start, width, height))
  const caption = project.captions && transcript.find((line) => time >= line.start && time < line.end)
  if (caption) {
    const { size, rows, y } = captionLayout(caption, width, height)
    shapes.push(...rows.map((line, index) => {
      const cy = y + index * size * 1.2
      const text = escapeXml(line)
      return `<text ${font(size)} x="${width / 2}" y="${cy}" fill="#11111b" stroke="#11111b" stroke-width="7" stroke-linejoin="round">${text}</text><text ${font(size)} x="${width / 2}" y="${cy}" fill="#ffffff">${text}</text>`
    }))
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${shapes.join('')}</svg>`
}
