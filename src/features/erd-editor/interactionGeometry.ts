export interface ScreenRect { x: number; y: number; width: number; height: number }
export function rectanglesOverlap(a: ScreenRect, b: ScreenRect, gap = 0) {
  return a.x < b.x + b.width + gap && a.x + a.width + gap > b.x && a.y < b.y + b.height + gap && a.y + a.height + gap > b.y
}

/** Screen-space placement is only for the transient tooltip, never persisted graph geometry. */
export function placeRelationshipTooltip(anchor: { x: number; y: number }, size: { width: number; height: number }, viewport: { width: number; height: number }, tables: ScreenRect[]): ScreenRect | undefined {
  const inset = 10
  if (size.width > viewport.width - inset * 2 || size.height > viewport.height - inset * 2) return undefined
  const positions = [
    { x: anchor.x + 18, y: anchor.y - size.height / 2 },
    { x: anchor.x - size.width - 18, y: anchor.y - size.height / 2 },
    { x: anchor.x - size.width / 2, y: anchor.y - size.height - 18 },
    { x: anchor.x - size.width / 2, y: anchor.y + 18 },
    { x: viewport.width - size.width - inset, y: viewport.height - size.height - inset },
    { x: inset, y: viewport.height - size.height - inset },
    { x: viewport.width - size.width - inset, y: inset },
    { x: inset, y: inset },
  ]
  for (const position of positions) {
    // DOMRect dimensions are prototype getters, not own enumerable properties.
    const candidate = { width: size.width, height: size.height, x: Math.max(inset, Math.min(viewport.width - size.width - inset, position.x)), y: Math.max(inset, Math.min(viewport.height - size.height - inset, position.y)) }
    if (!tables.some(table => rectanglesOverlap(candidate, table, 8))) return candidate
  }
  // Prefer the accessible edge name and inspector to a tooltip covering a field.
  return undefined
}
