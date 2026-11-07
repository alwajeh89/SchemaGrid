import { describe, expect, it } from 'vitest'
import { placeRelationshipTooltip, rectanglesOverlap } from '../features/erd-editor/interactionGeometry'

describe('relationship tooltip screen geometry', () => {
  it('avoids table fields and respects viewport boundaries', () => {
    const tables = [{ x: 150, y: 100, width: 304, height: 300 }, { x: 540, y: 80, width: 304, height: 420 }]
    const tooltip = placeRelationshipTooltip({ x: 480, y: 220 }, { width: 280, height: 110 }, { width: 1000, height: 700 }, tables)!
    expect(tooltip).toBeDefined()
    expect(tables.some(table => rectanglesOverlap(tooltip, table, 8))).toBe(false)
    expect(tooltip.x).toBeGreaterThanOrEqual(10); expect(tooltip.y).toBeGreaterThanOrEqual(10)
    expect(tooltip.x + tooltip.width).toBeLessThanOrEqual(990); expect(tooltip.y + tooltip.height).toBeLessThanOrEqual(690)
  })
  it('hides rather than obscuring content when no safe space exists', () => {
    expect(placeRelationshipTooltip({ x: 150, y: 150 }, { width: 280, height: 100 }, { width: 390, height: 500 }, [{ x: 0, y: 0, width: 390, height: 500 }])).toBeUndefined()
    expect(placeRelationshipTooltip({ x: 0, y: 0 }, { width: 500, height: 100 }, { width: 390, height: 500 }, [])).toBeUndefined()
  })
  it('retains dimensions measured by DOMRect prototype getters', () => {
    const measured = new DOMRect(0, 0, 288, 130)
    const table = { x: 1028, y: 714.9, width: 288.8, height: 254.6 }
    const tooltip = placeRelationshipTooltip({ x: 978, y: 694 }, measured, { width: 1600, height: 1000 }, [table])!
    expect(tooltip.width).toBe(288); expect(tooltip.height).toBe(130)
    expect(rectanglesOverlap(tooltip, table, 8)).toBe(false)
  })
  it('is deterministic without changing its input geometry', () => {
    const anchor = { x: 380, y: 480 }, size = { width: 200, height: 80 }, viewport = { width: 390, height: 500 }
    const original = structuredClone({ anchor, size, viewport })
    const first = placeRelationshipTooltip(anchor, size, viewport, [])
    expect(placeRelationshipTooltip(anchor, size, viewport, [])).toEqual(first)
    expect({ anchor, size, viewport }).toEqual(original)
  })
})
