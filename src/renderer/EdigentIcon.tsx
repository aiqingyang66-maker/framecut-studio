// SVG paths from Edigent 2.0.7 public/index.html.
const paths = {
  previous: 'M7 5v14M18 6l-8 6 8 6z',
  next: 'M17 5v14M6 6l8 6-8 6z',
  split: 'M12 3v18M8.5 7H5.5v10h3M15.5 7h3v10h-3',
  delete: 'M4.5 7h15M9.5 7V4.2h5V7M7 7l.9 12.8h8.2L17 7M10 10.8v5.6M14 10.8v5.6',
  undo: 'M4.5 9.5h9.5a5 5 0 0 1 0 10H9.5M8.5 5.5l-4 4 4 4',
  redo: 'M19.5 9.5H10a5 5 0 0 0 0 10h4.5M15.5 5.5l4 4-4 4',
}

export function EdigentIcon({ name, size = 16 }: { name: keyof typeof paths; size?: number }) {
  return <svg className="edigent-icon" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true"><path d={paths[name]}/></svg>
}
