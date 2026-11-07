import { useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { placeRelationshipTooltip, type ScreenRect } from './interactionGeometry'

export function RelationshipTooltip({ name, endpoints, description, anchor, viewport, appearance }: { name: string; endpoints: string; description: string; anchor: { x: number; y: number }; viewport?: object; appearance: string }) {
  const element = useRef<HTMLDivElement>(null)
  const [position, setPosition] = useState<ScreenRect>()
  useLayoutEffect(() => {
    const place = () => {
      if (!element.current) return
      const bounds = element.current.getBoundingClientRect()
      const tables = [...document.querySelectorAll('.react-flow__node')].map(node => { const box = node.getBoundingClientRect(); return { x: box.x, y: box.y, width: box.width, height: box.height } })
      setPosition(placeRelationshipTooltip(anchor, bounds, { width: innerWidth, height: innerHeight }, tables))
    }
    place()
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => { window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true) }
  }, [anchor, name, endpoints, description, viewport, appearance])
  return createPortal(<div ref={element} role="tooltip" className="relationship-tooltip" style={{ left: position?.x ?? 0, top: position?.y ?? 0, visibility: position ? 'visible' : 'hidden' }}><strong>{name}</strong><span>{endpoints}</span><small>{description}</small><small>Enter or click to inspect · Escape to dismiss</small></div>, document.body)
}
