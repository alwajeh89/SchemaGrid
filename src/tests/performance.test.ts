import { describe, expect, it } from 'vitest'
import { stressProject } from '../../e2e/fixtures/stress'
import { prepareSchemaRouting } from '../features/erd-editor/routing'
import { prepareNodePorts } from '../features/erd-editor/nodePorts'
import { layoutSchema } from '../features/erd-editor/layout'
import { finalizeManualMove } from '../features/erd-editor/geometry'
import { updatePosition, updateColumn } from '../features/schema-inspector/operations'
import { useAppStore } from '../stores/useAppStore'

describe('geometry and immutable history reuse',()=>{
  it('ignores redundant viewport updates instead of scheduling another render and autosave',()=>{
    useAppStore.getState().setDiagram({viewport:{x:12,y:30,zoom:1}});const before=useAppStore.getState()
    before.setDiagram({viewport:{x:12,y:30,zoom:1}});expect(useAppStore.getState()).toBe(before)
    before.setDiagram({viewport:{x:13,y:30,zoom:1}});expect(useAppStore.getState()).not.toBe(before)
  })
  it('reuses equivalent routing but invalidates in-place coordinate, field and endpoint changes',()=>{
    const schema=stressProject(10).schema;const first=prepareSchemaRouting(schema.tables,schema.relationships,'balanced',24)
    expect(prepareSchemaRouting(structuredClone(schema.tables),structuredClone(schema.relationships),'balanced',24)).toBe(first)
    schema.tables[0].position.x+=20;const moved=prepareSchemaRouting(schema.tables,schema.relationships,'balanced',24);expect(moved).not.toBe(first)
    schema.tables[0].columns.reverse();expect(prepareSchemaRouting(schema.tables,schema.relationships,'balanced',24)).not.toBe(moved)
    expect(prepareSchemaRouting(schema.tables,schema.relationships,'balanced',28)).not.toBe(moved)
  })
  it('reuses layout coordinates without reusing mutable model objects or dropping schema edits',async()=>{
    const schema=stressProject(25).schema;const first=await layoutSchema(schema,'balanced',88);const changed=updateColumn(first,'t1','t1_name',{name:'changed_name'})
    const second=await layoutSchema(changed,'balanced',88);expect(second.tables.map(table=>table.position)).toEqual(first.tables.map(table=>table.position));expect(second.tables[1].columns[3].name).toBe('changed_name');expect(second).not.toBe(first)
    second.tables[0].position.x+=20;expect((await layoutSchema(schema,'balanced',88)).tables[0].position).toEqual(first.tables[0].position)
    second.tables[0].columns[0].name='local_copy';expect(schema.tables[0].columns[0].name).toBe('id')
  })
  it('shares unchanged node ports and canonical tables during movement',()=>{
    const schema=stressProject(10).schema;const routing=prepareSchemaRouting(schema.tables,schema.relationships,'balanced',24);const ports=prepareNodePorts(schema.tables,schema.relationships,routing)
    const result=finalizeManualMove(schema,'t9',{x:schema.tables[9].position.x+10,y:schema.tables[9].position.y+10},schema.tables[9].position,{direction:'balanced',spacing:88,clearance:24})
    expect(result.schema.tables[0]).toBe(schema.tables[0]);expect(result.schema.tables[9].columns).toBe(schema.tables[9].columns);expect(result.schema.relationships).toBe(schema.relationships)
    const nextPorts=prepareNodePorts(schema.tables,schema.relationships,routing,ports);expect(nextPorts.get('t0')).toBe(ports.get('t0'))
  })
  it('preserves historical versions while sharing immutable unchanged columns through undo/redo',()=>{
    const schema=stressProject(10).schema;useAppStore.getState().replaceSchema(schema,false);useAppStore.setState({past:[],future:[]});const before=structuredClone(schema)
    const moved=updatePosition(schema,'t9',{x:1800,y:800});useAppStore.getState().replaceSchema(moved)
    expect(useAppStore.getState().past[0]).toBe(schema);expect(moved.tables[0]).toBe(schema.tables[0]);expect(schema).toEqual(before)
    const edited=updateColumn(moved,'t0','t0_name',{name:'edited'});useAppStore.getState().replaceSchema(edited)
    useAppStore.getState().undo();expect(useAppStore.getState().schema).toBe(moved);useAppStore.getState().undo();expect(useAppStore.getState().schema).toEqual(before)
    useAppStore.getState().redo();expect(useAppStore.getState().schema).toBe(moved);useAppStore.getState().redo();expect(useAppStore.getState().schema.tables[0].columns[3].name).toBe('edited')
  })
})
