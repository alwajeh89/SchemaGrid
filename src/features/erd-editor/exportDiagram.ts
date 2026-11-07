import { abortIfNeeded, createDiagramSvg, lowerResolutionPlan, OversizedPngError, pngPlan, prepareDiagram, yieldToBrowser, type DiagramExportFormat, type DiagramSnapshot, type ExportOptions } from './diagramScene'
import { drawCommand } from './rasterScene'
import type { DiagramExportMessage, DiagramExportResult } from './diagramExportProtocol'

export { createDiagramSvg, diagramBounds, lowerResolutionPlan, OversizedPngError, pngPlan, PNG_MAX_DIMENSION, PNG_MAX_PIXELS, PNG_MEMORY_BUDGET } from './diagramScene'
export type { DiagramExportFormat, DiagramSnapshot, DiagramBounds, PngPlan, ExportPhase, ExportOptions } from './diagramScene'
export const DIAGRAM_EXPORT_TIMEOUT_MS = 60000

function bounded<T>(task: Promise<T>, signal: AbortSignal, timeoutMs: number, message: string): Promise<T> {
  return new Promise((resolve, reject) => {
    let settled = false
    const finish = (callback: () => void) => { if (settled) return; settled = true; clearTimeout(timer); signal.removeEventListener('abort', cancel); callback() }
    const cancel = () => finish(() => reject(new DOMException('Export cancelled.', 'AbortError')))
    const timer = setTimeout(() => finish(() => reject(new Error(message))), timeoutMs)
    signal.addEventListener('abort', cancel, { once: true })
    if (signal.aborted) cancel()
    task.then(value => finish(() => resolve(value)), error => finish(() => reject(error)))
  })
}

let exportRunning = false
export async function exportFullDiagram(snapshot: DiagramSnapshot, format: DiagramExportFormat, projectName: string, options: ExportOptions = {}) {
  if (exportRunning) throw new Error('An ERD export is already running. Wait for it to finish or cancel it.')
  exportRunning = true
  const controller = new AbortController(), signal = controller.signal
  const cancel = () => controller.abort()
  options.signal?.addEventListener('abort', cancel, { once: true })
  if (options.signal?.aborted) cancel()
  let downloadUrl: string | undefined, canvas: HTMLCanvasElement | undefined, worker: Worker | undefined
  try {
    abortIfNeeded(signal); options.onProgress?.('preparing'); await yieldToBrowser(); abortIfNeeded(signal)
    let result: DiagramExportResult
    // Preparing a dense table used to block cancellation before the PNG drawing worker started.
    if (typeof Worker !== 'undefined' && (format === 'svg' || typeof OffscreenCanvas !== 'undefined')) {
      worker = new Worker(new URL('./diagram-export.worker.ts', import.meta.url), { type: 'module' })
      result = await bounded(new Promise<DiagramExportResult>((resolve, reject) => {
        worker!.onerror = () => reject(new Error('The diagram export task failed. Retry the export or use a smaller diagram.'))
        worker!.onmessageerror = () => reject(new Error('The browser could not receive the exported file. Try a smaller diagram.'))
        worker!.onmessage = ({ data }: MessageEvent<DiagramExportMessage>) => {
          if ('error' in data) reject(new Error(data.error))
          else if ('oversized' in data) reject(new OversizedPngError(data.oversized.requested, data.oversized.alternative))
          else if ('result' in data) resolve(data.result)
          else options.onProgress?.(data.phase)
        }
        worker!.postMessage({ snapshot, format, scale: options.scale })
      }), signal, DIAGRAM_EXPORT_TIMEOUT_MS, 'Diagram export exceeded its 60-second budget. Reduce the diagram size or PNG resolution and retry.')
    } else {
      const prepared = prepareDiagram(snapshot), bounds = prepared.bounds
      const plan = format === 'png' ? pngPlan(bounds, options.scale ?? 2) : undefined
      if (plan && !plan.safe) throw new OversizedPngError(plan, lowerResolutionPlan(bounds))
      const scene = await bounded(createDiagramSvg(snapshot, { signal, vector: format === 'svg', raster: format === 'png' }, prepared), signal, DIAGRAM_EXPORT_TIMEOUT_MS, 'Diagram preparation took too long. Reduce the diagram size and retry.')
      let blob: Blob
      if (format === 'png' && plan) {
        options.onProgress?.('rendering'); await yieldToBrowser(); abortIfNeeded(signal)
        canvas = document.createElement('canvas'); canvas.width = plan.width; canvas.height = plan.height
        const context = canvas.getContext('2d')
        if (!context) throw new Error('The browser could not allocate the PNG canvas. Try SVG.')
        context.setTransform(plan.width / bounds.width, 0, 0, plan.height / bounds.height, -bounds.x * plan.width / bounds.width, -bounds.y * plan.height / bounds.height)
        for (let index = 0; index < scene.commands.length; index++) { abortIfNeeded(signal); drawCommand(context, scene.commands[index]); if (index % 100 === 99) await yieldToBrowser() }
        options.onProgress?.('encoding'); await yieldToBrowser(); abortIfNeeded(signal)
        blob = await bounded(new Promise<Blob>((resolve, reject) => canvas!.toBlob(value => value ? resolve(value) : reject(new Error('The browser could not encode this PNG. Try vector SVG.')), 'image/png')), signal, 20000, 'PNG encoding took too long. Try a lower resolution or SVG.')
      } else { options.onProgress?.('encoding'); blob = new Blob([scene.svg], { type: 'image/svg+xml;charset=utf-8' }) }
      result = { blob, width: plan?.width ?? bounds.width, height: plan?.height ?? bounds.height, scale: plan?.scale ?? 1 }
    }
    abortIfNeeded(signal); options.onProgress?.('downloading')
    downloadUrl = URL.createObjectURL(result.blob)
    const link = document.createElement('a'); link.href = downloadUrl
    link.download = `${projectName.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'schemagrid'}-erd.${format}`
    link.click(); await yieldToBrowser()
    return { width: result.width, height: result.height, scale: result.scale, bytes: result.blob.size }
  } finally {
    controller.abort(); options.signal?.removeEventListener('abort', cancel)
    worker?.terminate()
    if (downloadUrl) URL.revokeObjectURL(downloadUrl)
    if (canvas) { canvas.width = 0; canvas.height = 0; canvas.remove() }
    exportRunning = false
  }
}
