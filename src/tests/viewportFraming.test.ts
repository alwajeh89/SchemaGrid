import { describe, expect, it } from 'vitest'
import { centeredViewport, diagramBounds } from '../features/erd-editor/viewportFraming'

// Screen position of a graph point under a React Flow viewport.
const project = (viewport: { x: number; y: number; zoom: number }, point: { x: number; y: number }) => ({ x: point.x * viewport.zoom + viewport.x, y: point.y * viewport.zoom + viewport.y })

describe('Reset View framing', () => {
  it('places the center of the diagram bounds at the center of the canvas', () => {
    const bounds = { left: -1800, top: 900, right: 600, bottom: 2100 }, canvas = { width: 1134, height: 746 }
    const viewport = centeredViewport(bounds, canvas)
    const center = project(viewport, { x: (bounds.left + bounds.right) / 2, y: (bounds.top + bounds.bottom) / 2 })
    expect(center.x).toBeCloseTo(canvas.width / 2, 0); expect(center.y).toBeCloseTo(canvas.height / 2, 0)
    // The whole diagram fits inside the canvas with the padding on its tighter axis.
    const topLeft = project(viewport, { x: bounds.left, y: bounds.top }), bottomRight = project(viewport, { x: bounds.right, y: bounds.bottom })
    expect(topLeft.x).toBeGreaterThanOrEqual(47.9); expect(bottomRight.x).toBeLessThanOrEqual(canvas.width - 47.9)
    expect(topLeft.y).toBeGreaterThanOrEqual(0); expect(bottomRight.y).toBeLessThanOrEqual(canvas.height)
  })

  it('does not magnify a small diagram beyond 100%', () => {
    const viewport = centeredViewport({ left: 0, top: 0, right: 260, bottom: 120 }, { width: 1200, height: 800 })
    expect(viewport.zoom).toBe(1)
    expect(project(viewport, { x: 130, y: 60 })).toEqual({ x: 600, y: 400 })
  })

  it('keeps a huge diagram centered at the minimum zoom instead of drifting', () => {
    const viewport = centeredViewport({ left: 0, top: 0, right: 40000, bottom: 30000 }, { width: 900, height: 700 })
    expect(viewport.zoom).toBe(.12)
    const center = project(viewport, { x: 20000, y: 15000 })
    expect(center.x).toBeCloseTo(450, 0); expect(center.y).toBeCloseTo(350, 0)
  })

  it('is deterministic: the same bounds and canvas always give the same viewport', () => {
    const bounds = { left: 13.37, top: -42.5, right: 980.25, bottom: 611 }, canvas = { width: 846.5, height: 702 }
    const first = centeredViewport(bounds, canvas)
    for (let index = 0; index < 5; index++) expect(centeredViewport(bounds, canvas)).toEqual(first)
  })

  it('gives an empty diagram a neutral view: graph origin at the canvas center, 100%', () => {
    expect(centeredViewport(undefined, { width: 800, height: 600 })).toEqual({ x: 400, y: 300, zoom: 1 })
    expect(centeredViewport(undefined, { width: 0, height: 0 })).toEqual({ x: .5, y: .5, zoom: 1 })
  })

  it('frames tables and every route point, so detours outside the tables are not clipped', () => {
    const tables = [{ x: 0, y: 0, width: 260, height: 100 }, { x: 400, y: 0, width: 260, height: 100 }]
    expect(diagramBounds(tables)).toEqual({ left: 0, top: 0, right: 660, bottom: 100 })
    expect(diagramBounds(tables, [{ points: [{ x: 260, y: 50 }, { x: 330, y: 50 }, { x: 330, y: 340 }, { x: 400, y: 340 }] }])).toEqual({ left: 0, top: 0, right: 660, bottom: 340 })
    expect(diagramBounds([])).toBeUndefined()
    expect(diagramBounds([{ x: Number.NaN, y: 0, width: 1, height: 1 }])).toBeUndefined()
  })
})
