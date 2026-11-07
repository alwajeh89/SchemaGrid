// Camera framing for the ERD canvas. Pure and deterministic: the same diagram bounds and canvas
// size always give the same viewport, so repeated Reset View clicks never drift, and nothing
// here touches table positions or routes.
import type { RoutePoint } from './routing'

export interface FramingBounds { left: number; top: number; right: number; bottom: number }
export interface FramingViewport { x: number; y: number; zoom: number }
export interface FramingRect { x: number; y: number; width: number; height: number }

/** Bounds of every table rectangle and every route point (fans and detours can reach beyond tables). */
export function diagramBounds(rects: Iterable<FramingRect>, routes: Iterable<{ points: RoutePoint[] }> = []): FramingBounds | undefined {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity
  const include = (x: number, y: number) => { if (!Number.isFinite(x) || !Number.isFinite(y)) return; left = Math.min(left, x); top = Math.min(top, y); right = Math.max(right, x); bottom = Math.max(bottom, y) }
  for (const rect of rects) { include(rect.x, rect.y); include(rect.x + rect.width, rect.y + rect.height) }
  for (const route of routes) for (const point of route.points) include(point.x, point.y)
  return Number.isFinite(left) ? { left, top, right, bottom } : undefined
}

/** Places the center of `bounds` at the center of the canvas, zoomed to fit with `padding` on every
 * side, never beyond `maxZoom` (small diagrams stay at a readable 100%) or below `minZoom`.
 * React Flow's transform maps a graph point p to screen p * zoom + (x, y) inside the canvas.
 * An empty diagram gets a neutral view: graph origin at the canvas center, 100%. */
export function centeredViewport(bounds: FramingBounds | undefined, canvas: { width: number; height: number }, { padding = 48, minZoom = .12, maxZoom = 1 } = {}): FramingViewport {
  const width = Math.max(1, canvas.width), height = Math.max(1, canvas.height)
  if (!bounds) return { x: round(width / 2), y: round(height / 2), zoom: 1 }
  const contentWidth = Math.max(1, bounds.right - bounds.left), contentHeight = Math.max(1, bounds.bottom - bounds.top)
  const fit = Math.min(Math.max(1, width - padding * 2) / contentWidth, Math.max(1, height - padding * 2) / contentHeight)
  const zoom = round(Math.min(maxZoom, Math.max(minZoom, fit)), 4)
  const centerX = (bounds.left + bounds.right) / 2, centerY = (bounds.top + bounds.bottom) / 2
  return { x: round(width / 2 - centerX * zoom), y: round(height / 2 - centerY * zoom), zoom }
}

const round = (value: number, digits = 2) => { const factor = 10 ** digits; return Math.round(value * factor) / factor }
