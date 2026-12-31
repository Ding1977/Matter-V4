/**
 * Pure view-model projections for the list, table, and board views. These
 * helpers contain no React or DOM dependency so they can run in tests and
 * later feed slot components.
 */
import type { CapabilityDescriptor, Item, ItemStatus } from '../contract/index.ts'

const BOARD_STATUSES: readonly ItemStatus[] = ['open', 'in_progress', 'done', 'canceled']

function stringifyCell(value: unknown): string {
  if (value === undefined || value === null) return ''
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (Array.isArray(value)) return value.map(stringifyCell).join(', ')
  return JSON.stringify(value)
}

function readField(item: Item, path: string): unknown {
  const dot = path.indexOf('.')
  const capabilityId = path.slice(0, dot)
  const field = path.slice(dot + 1)
  return item.fields[capabilityId]?.[field]
}

/** Project Items to the list view rows. */
export function toListViewModel(items: readonly Item[]): {
  rows: { id: string; title: string; status: ItemStatus }[]
} {
  return {
    rows: items.map(item => ({ id: item.id, title: item.title, status: item.status })),
  }
}

/** Project Items and capability descriptors to table columns and cells. */
export function toTableViewModel(
  items: readonly Item[],
  descriptors: readonly CapabilityDescriptor[],
): {
  columns: { path: string; label: string }[]
  rows: { id: string; cells: Record<string, string> }[]
} {
  const attached = new Set<string>()
  for (const item of items) {
    for (const capabilityId of item.capabilities) attached.add(capabilityId)
  }

  const columns: { path: string; label: string }[] = [
    { path: 'title', label: 'title' },
    { path: 'status', label: 'status' },
  ]
  for (const descriptor of descriptors) {
    if (!attached.has(descriptor.id)) continue
    for (const field of Object.keys(descriptor.fields)) {
      columns.push({
        path: `${descriptor.id}.${field}`,
        label: `${descriptor.label} · ${field}`,
      })
    }
  }

  const rows = items.map(item => {
    const cells: Record<string, string> = {
      title: item.title,
      status: item.status,
    }
    for (const column of columns) {
      if (column.path === 'title' || column.path === 'status') continue
      cells[column.path] = stringifyCell(readField(item, column.path))
    }
    return { id: item.id, cells }
  })
  return { columns, rows }
}

/** Group Items into the four fixed status columns, keeping empty columns. */
export function toBoardViewModel(items: readonly Item[]): {
  status: ItemStatus
  title: string
  items: Item[]
}[] {
  return BOARD_STATUSES.map(status => ({
    status,
    title: status,
    items: items.filter(item => item.status === status),
  }))
}
