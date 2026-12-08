export function timecode(time: number, precision = true) {
  const rounded = Math.round(Math.max(0, time) * 100)
  const minutes = String(Math.floor(rounded / 6000)).padStart(2, '0')
  const seconds = String(Math.floor(rounded / 100) % 60).padStart(2, '0')
  return `${minutes}:${seconds}${precision ? '.' + String(rounded % 100).padStart(2, '0') : ''}`
}
