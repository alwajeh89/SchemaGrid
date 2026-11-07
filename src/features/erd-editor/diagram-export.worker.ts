import { createDiagramSvg, lowerResolutionPlan, pngPlan, prepareDiagram } from './diagramScene'
import { drawCommand } from './rasterScene'
import type { DiagramExportJob, DiagramExportMessage } from './diagramExportProtocol'

const scope = self as unknown as { onmessage: ((event: MessageEvent<DiagramExportJob>) => void) | null; postMessage(data: DiagramExportMessage): void }
scope.onmessage = async ({ data }) => {
  let canvas: OffscreenCanvas | undefined
  try {
    const prepared = prepareDiagram(data.snapshot)
    const plan = data.format === 'png' ? pngPlan(prepared.bounds, data.scale ?? 2) : undefined
    if (plan && !plan.safe) { scope.postMessage({ oversized: { requested: plan, alternative: lowerResolutionPlan(prepared.bounds) } }); return }
    const scene = await createDiagramSvg(data.snapshot, { vector: data.format === 'svg', raster: data.format === 'png' }, prepared)
    let blob: Blob
    if (data.format === 'png' && plan) {
      scope.postMessage({ phase: 'rendering' })
      canvas = new OffscreenCanvas(plan.width, plan.height)
      const context = canvas.getContext('2d')
      if (!context) throw new Error('The browser could not allocate the PNG canvas. Try vector SVG.')
      const bounds = prepared.bounds
      context.setTransform(plan.width / bounds.width, 0, 0, plan.height / bounds.height, -bounds.x * plan.width / bounds.width, -bounds.y * plan.height / bounds.height)
      for (const command of scene.commands) drawCommand(context, command)
      scope.postMessage({ phase: 'encoding' })
      blob = await canvas.convertToBlob({ type: 'image/png' })
    } else {
      scope.postMessage({ phase: 'encoding' })
      blob = new Blob([scene.svg], { type: 'image/svg+xml;charset=utf-8' })
    }
    scope.postMessage({ result: { blob, width: plan?.width ?? scene.bounds.width, height: plan?.height ?? scene.bounds.height, scale: plan?.scale ?? 1 } })
  } catch (error) { scope.postMessage({ error: error instanceof Error ? error.message : 'The diagram could not be exported.' }) }
  finally { if (canvas) { canvas.width = 0; canvas.height = 0 } }
}
