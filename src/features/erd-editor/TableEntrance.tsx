import { useNodesInitialized } from '@xyflow/react'
import { animate, useReducedMotion } from 'motion/react'
import { useLayoutEffect, type RefObject } from 'react'

let lastRevealedGeneration: number | undefined

/** The generation counter belongs to one workspace store and also survives view changes. */
export function TableEntrance({ canvas, generation, ready }: {
  canvas: RefObject<HTMLDivElement>
  generation: number
  ready: boolean
}) {
  const initialized = useNodesInitialized({ includeHiddenNodes: true })
  const reduced = useReducedMotion()

  useLayoutEffect(() => {
    const root = canvas.current
    if (!root || !initialized || !ready || lastRevealedGeneration === generation) return
    lastRevealedGeneration = generation
    if (reduced) return

    const cue = root.querySelector<HTMLElement>('.diagram-entrance-cue')!
    const animations = [animate(cue, { opacity: [0, .48, 0] }, { duration: .52 })]
    const layers = root.querySelectorAll<HTMLElement>('.table-entrance-layer')
    if (layers.length < 50) {
      const stagger = layers.length < 10 ? .036 : .014
      layers.forEach((layer, index) => {
        layer.style.opacity = '.65'
        animations.push(animate(layer, { opacity: [.65, 0] }, {
          delay: Math.min(index * stagger, .32),
          duration: .34,
          ease: [.2, .7, .2, 1],
        }))
      })
    }
    return () => {
      animations.forEach(animation => animation.stop())
      cue.style.removeProperty('opacity')
      layers.forEach(layer => layer.style.removeProperty('opacity'))
    }
  }, [canvas, generation, initialized, ready, reduced])

  return <div className="diagram-entrance-cue" aria-hidden="true"/>
}
