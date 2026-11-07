import type { Relationship, Table } from '../../models/schema'
import type { RouteSide, prepareSchemaRouting } from './routing'

export interface NodePort { id:string; endpoint:'source'|'target'; side:RouteSide; x:number; y:number }
export function prepareNodePorts(tables:Table[],relationships:Relationship[],routing:ReturnType<typeof prepareSchemaRouting>,previous=new Map<string,NodePort[]>()) {
  const tableById=new Map(tables.map(table=>[table.id,table]));const result=new Map(tables.map(table=>[table.id,[] as NodePort[]]))
  for(const relationship of relationships) for(const endpoint of ['source','target'] as const) {
    const table=tableById.get(endpoint==='source'?relationship.sourceTableId:relationship.targetTableId);const port=routing.ports.get(relationship.id)?.[endpoint]
    if(!table||!port) continue
    const column=endpoint==='source'?relationship.sourceColumnId:relationship.targetColumnId
    result.get(table.id)!.push({id:`${column}:${endpoint}-${port.side}:${relationship.id}`,endpoint,side:port.side,x:port.point.x-table.position.x,y:port.point.y-table.position.y})
  }
  for(const [id,ports] of result){const old=previous.get(id);if(old&&old.length===ports.length&&ports.every((port,index)=>{const before=old[index];return port.id===before.id&&port.x===before.x&&port.y===before.y&&port.side===before.side}))result.set(id,old)}
  return result
}
