import type { DiagramSnapshot, DiagramExportFormat, ExportPhase, PngPlan } from './diagramScene'

export interface DiagramExportJob { snapshot: DiagramSnapshot; format: DiagramExportFormat; scale?: number }
export interface DiagramExportResult { blob: Blob; width: number; height: number; scale: number }
export type DiagramExportMessage =
  | { phase: ExportPhase }
  | { result: DiagramExportResult }
  | { oversized: { requested: PngPlan; alternative: PngPlan } }
  | { error: string }
