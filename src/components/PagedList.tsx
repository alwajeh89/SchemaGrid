import { useMemo, useState, type ReactNode } from 'react'
import { Button, Input } from './ui'

// Bounded rendering rather than recycling editable/focusable rows off screen.
// Small lists retain their existing DOM; large lists remain searchable in full.
export function PagedList<T>({items,label,searchText,renderItem,pageSize=40}:{items:readonly T[];label:string;searchText(item:T):string;renderItem(item:T):ReactNode;pageSize?:number}) {
  const [query,setQuery]=useState('');const [page,setPage]=useState(0)
  const filtered=useMemo(()=>query.trim()?items.filter(item=>searchText(item).toLowerCase().includes(query.trim().toLowerCase())):items,[items,query,searchText])
  if(items.length<=80)return <>{items.map(renderItem)}</>
  const pages=Math.max(1,Math.ceil(filtered.length/pageSize));const current=Math.min(page,pages-1)
  return <div className="paged-list" data-list={label}><div className="list-window-controls"><Input aria-label={`Search ${label}`} placeholder={`Search ${label}…`} value={query} onChange={event=>{setQuery(event.target.value);setPage(0)}}/><div><Button aria-label={`Previous ${label} page`} disabled={current===0} onClick={()=>setPage(current-1)}>Previous</Button><span role="status">Page {current+1} of {pages} · {filtered.length} results</span><Button aria-label={`Next ${label} page`} disabled={current===pages-1} onClick={()=>setPage(current+1)}>Next</Button></div></div><div className="paged-list-items">{filtered.slice(current*pageSize,(current+1)*pageSize).map(renderItem)}</div>{!filtered.length&&<p className="muted">No matching results.</p>}</div>
}
