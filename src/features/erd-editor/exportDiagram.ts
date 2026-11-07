import type { DatabaseSchema } from '../../models/schema'
import { TABLE_HEADER_HEIGHT, TABLE_NODE_WIDTH, TABLE_ROW_HEIGHT, tableNodeHeight } from './layout'
import { prepareRelationshipVisuals } from './diagramVisuals'
import type { prepareSchemaRouting } from './routing'
import { drawCommand, type DrawCommand, type RasterTask } from './rasterScene'
import { THEMES, type ThemeId } from '../../lib/themes'

export type DiagramExportFormat = 'png' | 'svg'
export interface DiagramSnapshot { schema: DatabaseSchema; routing: ReturnType<typeof prepareSchemaRouting>; dark: boolean; theme?:ThemeId; relationshipLabels: boolean }
export interface DiagramBounds { x: number; y: number; width: number; height: number }
export interface PngPlan { width: number; height: number; scale: number; estimatedBytes: number; safe: boolean }
export type ExportPhase = 'preparing' | 'rendering' | 'encoding' | 'downloading'
export interface ExportOptions { scale?: number; signal?: AbortSignal; onProgress?: (phase: ExportPhase) => void }
export const PNG_MAX_DIMENSION = 8192
export const PNG_MAX_PIXELS = 16_000_000
export const PNG_MEMORY_BUDGET = 192 * 1024 * 1024
export class OversizedPngError extends Error {
  constructor(public requested: PngPlan, public alternative: PngPlan) {
    super(`PNG at ${requested.scale}× would be ${requested.width} × ${requested.height} pixels (about ${Math.ceil(requested.estimatedBytes/1024/1024)} MiB working memory). Choose the labeled lower-resolution PNG or vector SVG.`)
    this.name='OversizedPngError'
  }
}
const abortIfNeeded = (signal?: AbortSignal) => { if(signal?.aborted) throw new DOMException('Export cancelled.','AbortError') }
const yieldToBrowser = () => new Promise<void>(resolve=>setTimeout(resolve,0))
const escapeXml = (value: string) => Array.from(value).map(char=>{const code=char.codePointAt(0)!;return code===9||code===10||code===13||(code>=32&&code<=0xd7ff)||(code>=0xe000&&code<=0xfffd)||(code>=0x10000&&code<=0x10ffff)?char:'\ufffd'}).join('').replace(/[&<>"']/g,character=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[character]!))
const number = (value: number) => { if(!Number.isFinite(value)) throw new Error('Diagram contains invalid coordinates. Apply Auto layout before exporting.');if(Math.abs(value)>10_000_000)throw new Error('Diagram coordinates are too large to export reliably. Apply Auto layout before exporting.');return Math.round(value*1000)/1000 }

export function diagramBounds(snapshot: DiagramSnapshot): DiagramBounds {
  if(!snapshot.schema.tables.length) throw new Error('There is no diagram to export.')
  let left=Infinity;let top=Infinity;let right=-Infinity;let bottom=-Infinity
  const include=(x:number,y:number)=>{number(x);number(y);left=Math.min(left,x);top=Math.min(top,y);right=Math.max(right,x);bottom=Math.max(bottom,y)}
  for(const table of snapshot.schema.tables) {include(table.position.x,table.position.y);include(table.position.x+TABLE_NODE_WIDTH,table.position.y+tableNodeHeight(table.columns.length))}
  for(const relationship of snapshot.schema.relationships) {
    const route=snapshot.routing.routes.get(relationship.id)
    if(!route||route.blocked||route.points.length<2) throw new Error(`Connection “${relationship.name}” has no valid route. Apply Auto layout or fix its Routing diagnostics before exporting the complete ERD.`)
    for(const point of route.points) include(point.x,point.y)
  }
  for(const visual of prepareRelationshipVisuals(snapshot.schema,snapshot.routing).values()) {
    for(const marker of [visual.sourceMarker,visual.targetMarker]) if(!marker.suppressed) {include(marker.bounds.x,marker.bounds.y);include(marker.bounds.x+marker.bounds.width,marker.bounds.y+marker.bounds.height)}
    if(snapshot.relationshipLabels&&visual.labelBounds) {include(visual.labelBounds.x,visual.labelBounds.y);include(visual.labelBounds.x+visual.labelBounds.width,visual.labelBounds.y+visual.labelBounds.height)}
  }
  const bounds={x:left-48,y:top-48,width:Math.ceil(right-left+96),height:Math.ceil(bottom-top+96)}
  if(bounds.width>1_000_000||bounds.height>1_000_000) throw new Error('Diagram bounds are excessively large. Move distant tables closer or apply Auto layout before exporting.')
  return bounds
}
export function pngPlan(bounds: DiagramBounds, scale=2): PngPlan {
  if(!Number.isFinite(scale)||scale<=0||scale>2) throw new Error('PNG resolution must be greater than zero and no more than 2×.')
  const width=Math.ceil(bounds.width*scale);const height=Math.ceil(bounds.height*scale);const estimatedBytes=width*height*4*3
  return {width,height,scale,estimatedBytes,safe:width<=PNG_MAX_DIMENSION&&height<=PNG_MAX_DIMENSION&&width*height<=PNG_MAX_PIXELS&&estimatedBytes<=PNG_MEMORY_BUDGET}
}
export function lowerResolutionPlan(bounds: DiagramBounds): PngPlan {
  const scale=Math.min(1,PNG_MAX_DIMENSION/bounds.width,PNG_MAX_DIMENSION/bounds.height,Math.sqrt(PNG_MAX_PIXELS/(bounds.width*bounds.height)))
  return pngPlan(bounds,Math.floor(scale*999)/1000)
}

export async function createDiagramSvg(snapshot: DiagramSnapshot, options: ExportOptions={}): Promise<{svg:string;bounds:DiagramBounds;commands:DrawCommand[]}> {
  const bounds=diagramBounds(snapshot)
  const p=THEMES[snapshot.theme??(snapshot.dark?'graphite-pro':'light-studio')].palette
  const palette={bg:p.bg,body:p.surface,header:p.header,border:p.border,text:p.text,muted:p.muted,edge:p.edge,primary:p.amber,foreign:p.accent}
  const chunks=[`<svg xmlns="http://www.w3.org/2000/svg" width="${bounds.width}" height="${bounds.height}" viewBox="${number(bounds.x)} ${number(bounds.y)} ${bounds.width} ${bounds.height}" role="img"><title>${escapeXml(snapshot.schema.name)} — entity relationship diagram</title><rect x="${number(bounds.x)}" y="${number(bounds.y)}" width="${bounds.width}" height="${bounds.height}" fill="${palette.bg}"/>`]
  const commands:DrawCommand[]=[{kind:'rect',...bounds,fill:palette.bg}]
  chunks[0] = chunks[0].replace('role="img"', `role="img" data-relationship-count="${snapshot.schema.relationships.length}"`)
  chunks.push(`<desc>Every relationship is drawn individually: its own path, its own field endpoints and its own Crow's Foot symbols. Nothing is grouped or summarized.</desc>`)
  const visuals=prepareRelationshipVisuals(snapshot.schema,snapshot.routing)
  const foreignKeys=new Set(snapshot.schema.relationships.map(relationship=>relationship.sourceColumnId));let processed=0
  for(const relationship of snapshot.schema.relationships) {
    abortIfNeeded(options.signal)
    const visual=visuals.get(relationship.id)!
    commands.push({kind:'path',d:visual.path,color:palette.edge,lineCap:'round',lineJoin:'round'},{kind:'path',d:visual.markerPath,color:palette.edge,lineCap:'round',lineJoin:'round'})
    chunks.push(`<g data-relationship-id="${escapeXml(relationship.id)}"><title>${escapeXml(visual.notation.description)}</title><path data-route="true" d="${visual.path}" fill="none" stroke="${palette.edge}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/><path data-marker="true" d="${visual.markerPath}" fill="none" stroke="${palette.edge}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>`)
    if(snapshot.relationshipLabels&&visual.label&&visual.labelBounds) {
      const label=visual.label;const box=visual.labelBounds
      chunks.push(`<g data-label="true"><rect x="${number(box.x)}" y="${number(box.y)}" width="${box.width}" height="${box.height}" rx="3" fill="${palette.body}" stroke="${palette.border}"/><text x="${number(label.x)}" y="${number(label.y+4)}" text-anchor="middle" fill="${palette.muted}" font-family="Consolas,monospace" font-size="10">${visual.notation.label}</text></g>`)
      commands.push({kind:'rect',...box,radius:3,fill:palette.body,stroke:palette.border},{kind:'text',x:label.x,y:label.y+4,text:visual.notation.label,align:'center',font:'10px Consolas,monospace',color:palette.muted})
    }
    chunks.push('</g>');if(++processed%24===0) await yieldToBrowser()
  }
  for(const [index,table] of snapshot.schema.tables.entries()) {
    abortIfNeeded(options.signal)
    const {x,y}=table.position;const height=tableNodeHeight(table.columns.length);const clip=`table-clip-${index}`
    const tableClip={x:x+1,y:y+1,width:302,height:height-2,radius:5}
    commands.push({kind:'rect',x,y,width:304,height,radius:6,fill:palette.body,stroke:palette.border},{kind:'rect',x,y,width:304,height:44,fill:palette.header,clip:tableClip},{kind:'path',d:`M${x+13} ${y+17}H${x+23}V${y+27}H${x+13}ZM${x+13} ${y+20}H${x+23}M${x+16} ${y+17}V${y+27}`,color:palette.muted,width:1},{kind:'text',x:x+34,y:y+28,text:table.name,font:'600 13px Segoe UI,Arial,sans-serif',color:palette.text,clip:tableClip})
    chunks.push(`<g data-table-id="${escapeXml(table.id)}" data-table-name="${escapeXml(table.name)}"><title>${escapeXml(table.name)}</title><defs><clipPath id="${clip}"><rect x="${number(x+1)}" y="${number(y+1)}" width="302" height="${height-2}" rx="5"/></clipPath></defs><rect x="${number(x)}" y="${number(y)}" width="304" height="${height}" rx="6" fill="${palette.body}" stroke="${palette.border}"/><g clip-path="url(#${clip})"><rect x="${number(x)}" y="${number(y)}" width="304" height="44" fill="${palette.header}"/><svg x="${number(x+12)}" y="${number(y+16)}" width="12" height="12" viewBox="0 0 12 12"><path d="M1 1H11V11H1ZM1 4H11M4 1V11" fill="none" stroke="${palette.muted}"/></svg><text x="${number(x+34)}" y="${number(y+28)}" fill="${palette.text}" font-family="Segoe UI,Arial,sans-serif" font-size="13" font-weight="600">${escapeXml(table.name)}</text>`)
    for(const [columnIndex,column] of table.columns.entries()) {
      const rowY=y+TABLE_HEADER_HEIGHT+columnIndex*TABLE_ROW_HEIGHT;const foreground=column.primaryKey?palette.primary:foreignKeys.has(column.id)?palette.foreign:palette.muted
      commands.push({kind:'path',d:`M${x} ${rowY}H${x+304}`,color:palette.border,width:1},{kind:'text',x:x+9,y:rowY+20,text:column.primaryKey?'PK':foreignKeys.has(column.id)?'FK':'',font:'9px Arial,sans-serif',color:foreground},{kind:'text',x:x+28,y:rowY+20,text:column.name,font:'12px Segoe UI,Arial,sans-serif',color:palette.text,clip:{x:x+28,y:rowY,width:157,height:32}},{kind:'text',x:x+272,y:rowY+20,text:column.dataType,align:'end',font:'10px Consolas,monospace',color:palette.muted},{kind:'text',x:x+298,y:rowY+20,text:column.nullable?'NULL':'NN',align:'end',font:'8px Consolas,monospace',color:palette.muted})
      chunks.push(`<g data-column-id="${escapeXml(column.id)}"><title>${escapeXml(`${column.name}: ${column.dataType}${column.primaryKey?' PRIMARY KEY':''}${column.nullable?' NULL':' NOT NULL'}`)}</title><path d="M${number(x)} ${number(rowY)}H${number(x+304)}" stroke="${palette.border}"/><text x="${number(x+9)}" y="${number(rowY+20)}" fill="${foreground}" font-family="Arial,sans-serif" font-size="9">${column.primaryKey?'PK':foreignKeys.has(column.id)?'FK':''}</text><svg x="${number(x+28)}" y="${number(rowY)}" width="157" height="32"><text x="0" y="20" fill="${palette.text}" font-family="Segoe UI,Arial,sans-serif" font-size="12">${escapeXml(column.name)}</text></svg><text x="${number(x+272)}" y="${number(rowY+20)}" text-anchor="end" fill="${palette.muted}" font-family="Consolas,monospace" font-size="10">${escapeXml(column.dataType)}</text><text x="${number(x+298)}" y="${number(rowY+20)}" text-anchor="end" fill="${palette.muted}" font-family="Consolas,monospace" font-size="8">${column.nullable?'NULL':'NN'}</text></g>`)
    }
    chunks.push('</g></g>');if(index%8===7) await yieldToBrowser()
  }
  abortIfNeeded(options.signal);chunks.push('</svg>')
  return {svg:chunks.join(''),bounds,commands}
}
function bounded<T>(task: Promise<T>, signal: AbortSignal|undefined, timeoutMs: number, message: string): Promise<T> {
  return new Promise((resolve,reject)=>{
    const finish=(callback:()=>void)=>{clearTimeout(timer);signal?.removeEventListener('abort',cancel);callback()}
    const cancel=()=>finish(()=>reject(new DOMException('Export cancelled.','AbortError')))
    const timer=setTimeout(()=>finish(()=>reject(new Error(message))),timeoutMs)
    signal?.addEventListener('abort',cancel,{once:true});if(signal?.aborted) cancel()
    task.then(value=>finish(()=>resolve(value)),error=>finish(()=>reject(error)))
  })
}
let exportRunning=false
export async function exportFullDiagram(snapshot: DiagramSnapshot, format: DiagramExportFormat, projectName: string, options: ExportOptions={}) {
  if(exportRunning) throw new Error('An ERD export is already running. Wait for it to finish or cancel it.')
  exportRunning=true
  let downloadUrl:string|undefined;let canvas:HTMLCanvasElement|undefined;let worker:Worker|undefined
  try {
    abortIfNeeded(options.signal);options.onProgress?.('preparing');await yieldToBrowser()
    const bounds=diagramBounds(snapshot);const plan=format==='png'?pngPlan(bounds,options.scale??2):undefined
    if(plan&&!plan.safe) throw new OversizedPngError(plan,lowerResolutionPlan(bounds))
    const {svg,commands}=await createDiagramSvg(snapshot,options)
    let blob=new Blob([svg],{type:'image/svg+xml;charset=utf-8'})
    if(format==='png'&&plan) {
      options.onProgress?.('rendering');await yieldToBrowser();abortIfNeeded(options.signal)
      if(typeof Worker!=='undefined'&&typeof OffscreenCanvas!=='undefined') {
        worker=new Worker(new URL('./png.worker.ts',import.meta.url),{type:'module'})
        const task:RasterTask={commands,width:plan.width,height:plan.height,bounds}
        blob=await bounded(new Promise<Blob>((resolve,reject)=>{
          worker!.onerror=()=>reject(new Error('PNG worker could not render the diagram. Try vector SVG.'))
          worker!.onmessage=({data}:{data:{blob?:Blob;phase?:ExportPhase;error?:string}})=>{if(data.error)reject(new Error(data.error));else if(data.blob)resolve(data.blob);else if(data.phase)options.onProgress?.(data.phase)}
          worker!.postMessage(task)
        }),options.signal,30_000,'PNG rendering exceeded its 30-second budget. Try a lower resolution or SVG.')
      } else {
        canvas=document.createElement('canvas');canvas.width=plan.width;canvas.height=plan.height
        const context=canvas.getContext('2d');if(!context)throw new Error('The browser could not allocate the PNG canvas. Try SVG.')
        context.setTransform(plan.width/bounds.width,0,0,plan.height/bounds.height,-bounds.x*plan.width/bounds.width,-bounds.y*plan.height/bounds.height)
        for(let index=0;index<commands.length;index++){abortIfNeeded(options.signal);drawCommand(context,commands[index]);if(index%100===99)await yieldToBrowser()}
        options.onProgress?.('encoding');await yieldToBrowser()
        blob=await bounded(new Promise<Blob>((resolve,reject)=>canvas!.toBlob(value=>value?resolve(value):reject(new Error('The browser could not encode this PNG. Try vector SVG.')),'image/png')),options.signal,20_000,'PNG encoding took too long. Try a lower resolution or SVG.')
      }
    }
    abortIfNeeded(options.signal);options.onProgress?.('downloading');downloadUrl=URL.createObjectURL(blob)
    const link=document.createElement('a');link.href=downloadUrl;link.download=`${projectName.trim().toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'')||'schemagrid'}-erd.${format}`;link.click()
    await yieldToBrowser()
    return {width:plan?.width??bounds.width,height:plan?.height??bounds.height,scale:plan?.scale??1,bytes:blob.size}
  } finally {
    worker?.terminate()
    if(downloadUrl) URL.revokeObjectURL(downloadUrl)
    if(canvas) {canvas.width=0;canvas.height=0;canvas.remove()}
    exportRunning=false
  }
}
