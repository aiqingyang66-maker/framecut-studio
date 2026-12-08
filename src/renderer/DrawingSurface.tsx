import { useRef, useState, type PointerEvent } from 'react'
import { clamp, type DrawPoint } from '../shared/project'
import { drawPath } from '../shared/overlay'

export function DrawingSurface({ width, height, onDraw }: {
  width: number
  height: number
  onDraw: (points: DrawPoint[]) => void
}) {
  const stroke = useRef<{ pointerId: number; points: DrawPoint[] } | null>(null)
  const [points, setPoints] = useState<DrawPoint[]>([])
  function location(event: PointerEvent<SVGSVGElement>) {
    const rect = event.currentTarget.getBoundingClientRect()
    return {
      x: clamp((event.clientX - rect.left) / rect.width - .5, -.5, .5),
      y: clamp((event.clientY - rect.top) / rect.height - .5, -.5, .5),
    }
  }
  function start(event: PointerEvent<SVGSVGElement>) {
    if (stroke.current || event.button !== 0) return
    event.currentTarget.setPointerCapture(event.pointerId)
    const next = [location(event)]
    stroke.current = { pointerId: event.pointerId, points: next }
    setPoints(next)
  }
  function move(event: PointerEvent<SVGSVGElement>) {
    const current = stroke.current
    if (!current || current.pointerId !== event.pointerId) return
    const next = location(event)
    const previous = current.points.at(-1)!
    if (Math.hypot(next.x - previous.x, next.y - previous.y) < .002) return
    const samples = current.points.length === 256 ? current.points.filter((_, index) => index % 2 === 0) : current.points
    current.points = [...samples, next]
    setPoints(current.points)
  }
  function end(event: PointerEvent<SVGSVGElement>) {
    if (stroke.current?.pointerId !== event.pointerId) return
    move(event)
    const { points } = stroke.current
    stroke.current = null
    setPoints([])
    if (points.length > 1) onDraw(points)
  }
  function cancel(event: PointerEvent<SVGSVGElement>) {
    if (stroke.current?.pointerId === event.pointerId) {
      stroke.current = null
      setPoints([])
    }
  }
  return <svg className="drawing-surface" viewBox={`${-width / 2} ${-height / 2} ${width} ${height}`}
    aria-label="在预览上拖动画线" onPointerDown={start} onPointerMove={move} onPointerUp={end}
    onPointerCancel={cancel} onLostPointerCapture={cancel}>
    <polyline points={drawPath(points, width, height)} fill="none" stroke="#ffdc58"
      strokeWidth="6" strokeLinecap="round" strokeLinejoin="round"/>
  </svg>
}
