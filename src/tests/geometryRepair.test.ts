import { describe, expect, it, vi } from 'vitest'
import { DatabaseSchema, Table, createEmptySchema, emptyProvenance } from '../models/schema'
import { affectedDragConflicts, collisionIds, finalizeManualMove, hasHardConflicts, inspectGeometry, layoutAndRepair, previewDragRouting, repairGeometry, safeDropPosition } from '../features/erd-editor/geometry'
import { prepareSchemaRouting, routeIntersectsObstacles } from '../features/erd-editor/routing'
import { useAppStore } from '../stores/useAppStore'

function table(id: string, x: number, y: number): Table {
  return { id, name: id, position: {x,y}, columns: ['id','parent_id','name'].map((name,index) => ({id:`${id}_${name}`,name,dataType:'integer',nullable:false,unique:index===0,primaryKey:index===0,provenance:emptyProvenance()})),indexes:[],provenance:emptyProvenance() }
}
const options = {direction:'balanced' as const,spacing:88,clearance:24}
function cageFixture(): DatabaseSchema {
  const schema = createEmptySchema('Drag cage')
  schema.tables = [table('source',1200,600),table('target',1550,400),table('left',64,400),table('right',736,400),table('above',400,232),table('below',400,568)]
  schema.relationships = [{id:'fk',name:'fk_source_target',sourceTableId:'source',sourceColumnId:'source_parent_id',targetTableId:'target',targetColumnId:'target_id',cardinality:'one-to-many',provenance:emptyProvenance()}]
  return schema
}
const semantics = (schema: DatabaseSchema) => ({tables:schema.tables.map(({position:_position,...table})=>table),relationships:schema.relationships,warnings:schema.warnings})

describe('automatic diagram repair and drag geometry', () => {
  it('prepares generated e-commerce automatically with no hard geometry conflicts', async () => {
    useAppStore.getState().loadExample('commerce')
    const original = structuredClone(useAppStore.getState().schema)
    expect(useAppStore.getState().interactionOrigin).toBe('INITIAL_GENERATION')
    expect(useAppStore.getState().layoutPending).toBe(true)
    await vi.waitFor(() => expect(useAppStore.getState().layoutPending).toBe(false), {timeout:5000})
    const state = useAppStore.getState()
    expect(hasHardConflicts(state.layoutDiagnostics!)).toBe(false)
    expect(semantics(state.schema)).toEqual(semantics(original))
  })

  it('uses Auto Layout as a complete repair of an overlapping, obstructed graph', async () => {
    const schema = cageFixture(); schema.tables[0].position = {...schema.tables[1].position}
    const original = structuredClone(schema)
    const result = await layoutAndRepair(schema,options,'AUTO_LAYOUT')
    expect(hasHardConflicts(result.diagnostics)).toBe(false)
    expect(semantics(result.schema)).toEqual(semantics(original)); expect(schema).toEqual(original)
    for(const route of result.routing.routes.values()) expect(routeIntersectsObstacles(route.points,result.routing.obstacles,0)).toBe(false)
  })

  it('automatically prepares a generated 24-table hierarchy within a practical time budget', async () => {
    let records: unknown = [{id:23,value:'last'}]
    for(let index=22;index>=0;index-=1) records=[{id:index,value:`row ${index}`,[`entity_${index+1}`]:records}]
    const started=performance.now()
    useAppStore.getState().setJsonInput(JSON.stringify(records));useAppStore.getState().generate('entity_0')
    const original=structuredClone(useAppStore.getState().schema)
    expect(original.tables).toHaveLength(24);expect(original.relationships).toHaveLength(23)
    await vi.waitFor(()=>expect(useAppStore.getState().layoutPending).toBe(false),{timeout:5000})
    const state=useAppStore.getState()
    expect(hasHardConflicts(state.layoutDiagnostics!)).toBe(false)
    expect(semantics(state.schema)).toEqual(semantics(original))
    expect(performance.now()-started).toBeLessThan(5000)
  })

  it('snaps an overlapping drag to a nearby clear placement and leaves other tables unchanged', () => {
    const schema = cageFixture(); schema.tables = schema.tables.slice(0,2); schema.tables[0].position={x:0,y:0};schema.tables[1].position={x:500,y:0}
    const before = structuredClone(schema)
    const result = finalizeManualMove(schema,'source',{x:500,y:0},{x:0,y:0},options)
    expect(result.snapped).toBe(true); expect(collisionIds(result.schema.tables,'source')).toEqual([])
    expect(result.schema.tables[1]).toEqual(before.tables[1]);expect(semantics(result.schema)).toEqual(semantics(before))
    expect(hasHardConflicts(result.diagnostics)).toBe(false)
  })

  it('uses measured dimensions rather than assuming a constant table height for drops', () => {
    const tables = [table('moving',0,0),table('tall',500,0)]
    const dimensions = new Map([['moving',{width:304,height:140}],['tall',{width:304,height:700}]])
    const result = safeDropPosition(tables,'moving',{x:500,y:480},{x:0,y:0},dimensions)
    expect(result.snapped).toBe(true)
    expect(collisionIds(tables.map(table=>table.id==='moving'?{...table,position:result.position}:table),'moving',dimensions)).toEqual([])
  })

  it('restores the original position when the bounded local drop area has no safe placement', () => {
    const tables = [table('moving',3000,0)]
    for(let x=-3;x<=3;x+=1)for(let y=-5;y<=5;y+=1)tables.push(table(`cover_${x}_${y}`,x*310,y*145))
    const result = safeDropPosition(tables,'moving',{x:0,y:0},{x:3000,y:0})
    expect(result).toEqual({position:{x:3000,y:0},snapped:false,reverted:true})
  })

  it('distinguishes a successfully rerouted move from an unresolved manual conflict', () => {
    const schema = cageFixture();const baseline=prepareSchemaRouting(schema.tables,schema.relationships,'balanced',24)
    const before=inspectGeometry(schema,baseline,'AUTO_LAYOUT',24)
    const clearMove=finalizeManualMove(schema,'source',{x:1200,y:650},{x:1200,y:600},options)
    expect(affectedDragConflicts(before,clearMove.diagnostics)).toBe(false)
    const blocked=finalizeManualMove(schema,'source',{x:400,y:400},{x:1200,y:600},options)
    expect(blocked.snapped).toBe(false);expect(blocked.diagnostics.overlappingTableIds).toEqual([])
    expect(affectedDragConflicts(before,blocked.diagnostics)).toBe(true)
    // The relationship stays drawn through the narrow gap (never hidden); the conflict is still
    // reported, as insufficient clearance rather than as a blocked, invisible route.
    expect(blocked.diagnostics.blockedRelationshipIds).toEqual([])
    expect(blocked.diagnostics.insufficientClearanceIds).toEqual(['fk'])
    expect(blocked.routing.routes.get('fk')!.blocked).toBe(false)
  })

  it('repairs an eligible manual conflict by moving only the dragged table', () => {
    const schema=cageFixture();schema.tables[0].position={x:400,y:400};const otherPositions=schema.tables.slice(1).map(table=>table.position)
    const result=repairGeometry(schema,options,'USER_NODE_DRAG',new Set(['source']))
    expect(hasHardConflicts(result.diagnostics)).toBe(false)
    expect(result.schema.tables.slice(1).map(table=>table.position)).toEqual(otherPositions)
    expect(semantics(result.schema)).toEqual(semantics(schema))
    expect(result.diagnostics.elapsedMs).toBeLessThan(750)
  })

  it('restores valid saved positions and repairs only invalid saved overlaps', () => {
    const schema=cageFixture();const intact=repairGeometry(schema,options,'PROJECT_RESTORE')
    expect(intact.schema.tables.map(table=>table.position)).toEqual(schema.tables.map(table=>table.position))
    schema.tables[0].position={...schema.tables[1].position}
    const repaired=repairGeometry(schema,options,'PROJECT_RESTORE')
    expect(repaired.diagnostics.overlappingTableIds).toEqual([])
    expect(repaired.schema.tables.slice(2)).toEqual(schema.tables.slice(2))
    expect(semantics(repaired.schema)).toEqual(semantics(schema))
  })

  it('reuses unaffected routes during a drag preview and keeps preview movement out of the model', () => {
    const schema=cageFixture();schema.tables.push(table('a',1400,1000),table('b',1800,1000))
    schema.relationships.push({...schema.relationships[0],id:'other',sourceTableId:'a',sourceColumnId:'a_parent_id',targetTableId:'b',targetColumnId:'b_id'})
    const baseline=prepareSchemaRouting(schema.tables,schema.relationships,'balanced',24);const original=structuredClone(schema)
    const preview=previewDragRouting(schema,baseline,'source',{x:1200,y:650},options)
    expect(preview.routes.get('other')).toBe(baseline.routes.get('other'))
    expect(preview.routes.get('fk')).not.toBe(baseline.routes.get('fk'));expect(schema).toEqual(original)
  })
})
