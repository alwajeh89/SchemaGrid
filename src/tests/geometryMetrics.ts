import { isSharedFieldThroat, routeMetrics, routeSegments, type prepareSchemaRouting } from '../features/erd-editor/routing'

type Routing = ReturnType<typeof prepareSchemaRouting>

/** Parallel overlaps between different relationships, excluding explicitly allocated shared
 * fan throats of the same field (the short leader every fanned endpoint leaves its row through). */
export function unintendedOverlaps(routing: Routing) {
  let count = 0
  const previous: Array<{ id: string; segment: ReturnType<typeof routeSegments>[number] }> = []
  for (const [id, route] of routing.routes) {
    for (const segment of routeSegments(route.points)) for (const other of previous) {
      if (!routeMetrics([segment.a, segment.b], [], 0, [other.segment]).overlaps) continue
      const a = routing.ports.get(id)!, b = routing.ports.get(other.id)!
      if (![a.source, a.target].some(left => [b.source, b.target].some(right => isSharedFieldThroat(segment, other.segment, left, right)))) count++
    }
    previous.push(...routeSegments(route.points).map(segment => ({ id, segment })))
  }
  return count
}
