import type { SearchEntry } from './searchIndex'

/** DOM-only presentation. Exports are built from the existing schema scene, not these attributes. */
export function highlightSearchTarget(root: HTMLElement, target: SearchEntry): () => void {
  const table = [...root.querySelectorAll<HTMLElement>('[data-table-id]')].find(element => element.dataset.tableId === target.tableId)
  const column = target.columnId ? [...(table?.querySelectorAll<HTMLElement>('[data-column-id]') ?? [])].find(element => element.dataset.columnId === target.columnId) : undefined
  table?.setAttribute('data-search-target', 'true')
  column?.setAttribute('data-search-target', 'true')
  return () => { table?.removeAttribute('data-search-target'); column?.removeAttribute('data-search-target') }
}
