import { useMemo, useRef } from 'react'
import type { DatabaseSchema } from '../../models/schema'
import { buildSearchIndex } from './searchIndex'

export function useSearchIndex(schema: DatabaseSchema) {
  const cache = useRef<{ tables: DatabaseSchema['tables']; relationships: DatabaseSchema['relationships']; index: ReturnType<typeof buildSearchIndex> }>()
  return useMemo(() => {
    const previous = cache.current
    // Dragging and layout replace positions. They do not invalidate searchable names/columns.
    if (previous && previous.relationships === schema.relationships && previous.tables.length === schema.tables.length &&
      schema.tables.every((table, i) => table.id === previous.tables[i].id && table.name === previous.tables[i].name && table.columns === previous.tables[i].columns)) return previous.index
    const index = buildSearchIndex(schema)
    cache.current = { tables: schema.tables, relationships: schema.relationships, index }
    return index
  }, [schema])
}
