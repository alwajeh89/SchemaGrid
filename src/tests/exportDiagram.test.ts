import { afterEach, describe, expect, it, vi } from 'vitest'
import { createDiagramSvg, diagramBounds, exportFullDiagram, lowerResolutionPlan, pngPlan } from '../features/erd-editor/exportDiagram'
import { prepareSchemaRouting } from '../features/erd-editor/routing'
import { prepareRelationshipVisuals } from '../features/erd-editor/diagramVisuals'
import { stressProject } from '../../e2e/fixtures/stress'

const snapshot=()=>{const schema=stressProject(5).schema;return {schema,routing:prepareSchemaRouting(schema.tables,schema.relationships,'balanced',24),dark:true,relationshipLabels:true}}
afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals()})
describe('bounded vector and PNG export',()=>{
  it('writes every table, field and canonical route as genuine SVG without DOM cloning',async()=>{
    const source=snapshot();const before=structuredClone(source.schema);const {svg,bounds}=await createDiagramSvg(source)
    const doc=new DOMParser().parseFromString(svg,'image/svg+xml')
    expect(doc.querySelector('parsererror')).toBeNull();expect(doc.querySelectorAll('[data-table-id]')).toHaveLength(5);expect(doc.querySelectorAll('[data-column-id]')).toHaveLength(40)
    expect(doc.querySelectorAll('[data-route]')).toHaveLength(source.schema.relationships.length)
    const visuals=prepareRelationshipVisuals(source.schema,source.routing)
    for(const relationship of source.schema.relationships) {
      const visual=visuals.get(relationship.id)!
      expect(doc.querySelector(`[data-relationship-id="${relationship.id}"] [data-route]`)?.getAttribute('d')).toBe(visual.path)
      expect(doc.querySelector(`[data-relationship-id="${relationship.id}"] [data-marker]`)?.getAttribute('d')).toBe(visual.markerPath)
      expect(doc.querySelector(`[data-relationship-id="${relationship.id}"] [data-label]`) !== null).toBe(!!visual.label)
    }
    expect(doc.querySelector('foreignObject,image,script')).toBeNull();expect(svg).not.toMatch(/https?:\/\/(?!www.w3.org)/);expect(source.schema).toEqual(before)
    expect(doc.documentElement.getAttribute('width')).toBe(String(bounds.width))
  })
  it('escapes user-controlled labels and retains negative and offscreen geometry',async()=>{
    const source=snapshot();source.schema.tables[0].name='<script>& "example"';source.schema.tables[0].position={x:-800,y:-200}
    source.routing=prepareSchemaRouting(source.schema.tables,source.schema.relationships,'balanced',24)
    const {svg,bounds}=await createDiagramSvg(source);const doc=new DOMParser().parseFromString(svg,'image/svg+xml')
    expect(doc.querySelector('script,parsererror')).toBeNull();expect(doc.querySelector('[data-table-id="t0"]')?.getAttribute('data-table-name')).toBe('<script>& "example"');expect(bounds.x).toBeLessThan(-800);expect(bounds.y).toBeLessThan(-200)
  })
  it('refuses to omit blocked connections and invalid coordinates',()=>{
    const source=snapshot();source.routing={...source.routing,routes:new Map(source.routing.routes)};source.routing.routes.set('fk1',{points:[],label:{x:0,y:0},blocked:true});expect(()=>diagramBounds(source)).toThrow(/no valid route/)
    source.schema.tables[0].position.x=NaN;expect(()=>diagramBounds(source)).toThrow(/invalid coordinates/)
  })
  it('rejects astronomical coordinates before allocating export resources',()=>{
    const source=snapshot();source.schema.tables[0].position.x=1e30;expect(()=>diagramBounds(source)).toThrow(/too large/)
  })
  it('keeps Unicode text while replacing characters that cannot be represented in XML',async()=>{
    const source=snapshot();source.schema.tables[0].name='Unicode 💾 '+String.fromCharCode(0xffff)
    const {svg}=await createDiagramSvg(source);const doc=new DOMParser().parseFromString(svg,'image/svg+xml');expect(doc.querySelector('parsererror')).toBeNull();expect(doc.querySelector('[data-table-id="t0"] title')?.textContent).toBe('Unicode 💾 �')
  })
  it('preflights area, dimensions and working memory; reduction is explicit and safe',()=>{
    const bounds={x:0,y:0,width:18000,height:8000};expect(pngPlan(bounds).safe).toBe(false)
    const lower=lowerResolutionPlan(bounds);expect(lower.safe).toBe(true);expect(lower.width).toBeLessThanOrEqual(8192);expect(lower.width*lower.height).toBeLessThanOrEqual(16_000_000)
    expect(pngPlan({x:0,y:0,width:1000,height:1000})).toMatchObject({width:2000,height:2000,scale:2,safe:true,estimatedBytes:48_000_000});expect(()=>pngPlan(bounds,0)).toThrow()
  })
  it('rejects duplicate operations, supports cancellation and releases its lock and URLs',async()=>{
    const create=vi.fn(()=> 'blob:export-test');const revoke=vi.fn();vi.stubGlobal('URL',{createObjectURL:create,revokeObjectURL:revoke});vi.spyOn(HTMLAnchorElement.prototype,'click').mockImplementation(()=>{})
    const controller=new AbortController();const pending=exportFullDiagram(snapshot(),'svg','test',{signal:controller.signal})
    await expect(exportFullDiagram(snapshot(),'svg','duplicate')).rejects.toThrow(/already running/);controller.abort();await expect(pending).rejects.toMatchObject({name:'AbortError'})
    await expect(exportFullDiagram(snapshot(),'svg','test')).resolves.toMatchObject({scale:1});expect(create).toHaveBeenCalledTimes(1);expect(revoke).toHaveBeenCalledTimes(1)
  })
})
