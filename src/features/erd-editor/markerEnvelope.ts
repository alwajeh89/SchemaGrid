import type { EndpointNotation } from './relationshipNotation'

/** Includes the stroke envelope, not just the connector's centerline. */
export function markerEnvelope(notation: EndpointNotation, halfWidth = 5) {
  const near = notation.maximum === 'many' ? 8 : 12
  const far = notation.minimum === 'unknown' ? notation.maximum === 'many' ? 20 : 12 : notation.minimum === 'zero' ? 24 + Math.min(3, halfWidth) : 24
  return { near, far, width: far - near + 2, height: halfWidth * 2 + 2 }
}
