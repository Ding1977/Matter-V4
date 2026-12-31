/**
 * Pure conversions between the serialized `document.blocks` tree and the
 * BlockNote document: schema whitelist checks, `matterItemView` prop encoding,
 * JSON cleanup, and the read-only Markdown fallback for trees the editor
 * cannot open. Zero React or DOM dependency.
 *
 * @module @matter/ui-matter/client/apply/views/document-editor-blocks
 */
import type {
  DocumentBlock,
  JsonObject,
  JsonValue,
  MatterItemViewBlock,
  MatterItemViewProps,
  MatterViewKind,
  OrderKey,
} from '../../contract/index.ts'
import { ITEM_VIEW_KINDS, toMatterItemViewBlock } from '../../domain/index.ts'

/** BlockNote block types the document editor accepts inside `document.blocks`. */
export const DOCUMENT_BLOCK_TYPES = [
  'paragraph',
  'heading',
  'bulletListItem',
  'numberedListItem',
  'checkListItem',
  'quote',
  'divider',
  'codeBlock',
  'image',
  'table',
  'matterItemView',
] as const

/** One accepted document block type. */
export type DocumentBlockType = (typeof DOCUMENT_BLOCK_TYPES)[number]

/** View kinds available inside an embedded Item view block, in display order. */
export const EMBEDDED_VIEW_KINDS: readonly MatterViewKind[] = ITEM_VIEW_KINDS

/** One block seed accepted as BlockNote initial content. */
export interface EditorBlockSeed {
  /** Editor-assigned block id, when the stored block carries one. */
  readonly id?: string
  /** Block type from the schema whitelist. */
  readonly type: string
  /** Flat BlockNote props; embedded views encode `sort` as JSON text. */
  readonly props?: JsonObject
  /** Inline content or table rows passed through after JSON cleanup. */
  readonly content?: JsonValue
  /** Nested child blocks. */
  readonly children?: EditorBlockSeed[]
}

/** Minimal BlockNote block shape read back from a live editor document. */
export interface EditorBlockLike {
  /** Editor-assigned block id. */
  readonly id?: string
  /** Block type. */
  readonly type: string
  /** Block props, including BlockNote defaults. */
  readonly props?: Readonly<Record<string, unknown>>
  /** Inline content or table rows. */
  readonly content?: unknown
  /** Nested child blocks. */
  readonly children?: readonly EditorBlockLike[]
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Whether a stored block type belongs to the document editor schema.
 * @param type - raw block type from `document.blocks`.
 * @returns true when the editor can render and edit the type.
 */
export function isSupportedDocumentBlock(type: string): type is DocumentBlockType {
  return (DOCUMENT_BLOCK_TYPES as readonly string[]).includes(type)
}

/**
 * Whether every block in a tree, including nested children, uses a supported
 * block type. Trees with unknown types fall back to the read-only projection.
 * @param blocks - parsed document blocks.
 * @returns true when no block type is outside the whitelist.
 */
export function hasOnlySupportedBlocks(blocks: readonly DocumentBlock[]): boolean {
  for (const block of blocks) {
    if (!isSupportedDocumentBlock(block.type)) return false
    if (block.children !== undefined && !hasOnlySupportedBlocks(block.children)) return false
  }
  return true
}

/**
 * Whether a string names one of the seven Item view projections.
 * @param value - raw view name.
 * @returns true for any supported view kind.
 */
export function isEmbeddedViewKind(value: string): value is MatterViewKind {
  return (ITEM_VIEW_KINDS as readonly string[]).includes(value)
}

/**
 * Default embedded view props for a newly inserted block: a read-only list of
 * child Items under the document, grouped by status.
 * @param parentId - document Item id used as the `parentId` filter when present.
 * @returns embedded view props.
 */
export function defaultEmbeddedItemViewProps(parentId?: string): MatterItemViewProps {
  return {
    view: 'list',
    ...(parentId === undefined || parentId === '' ? {} : { parentId }),
    groupBy: 'status',
    sort: { path: 'createdAt', dir: 'asc' },
    limit: 20,
  }
}

/**
 * Encode one `sort` key as JSON text because BlockNote props are flat strings.
 * @param sort - order key from embedded view props.
 * @returns JSON text.
 */
export function encodeEmbeddedSort(sort: OrderKey): string {
  return JSON.stringify({ path: sort.path, dir: sort.dir })
}

/**
 * Encode validated embedded props into the flat BlockNote prop bag.
 * @param props - validated embedded view props.
 * @returns flat props stored on the editor block.
 */
export function encodeEmbeddedItemViewProps(props: MatterItemViewProps): JsonObject {
  return {
    view: props.view,
    capability: props.capability ?? '',
    parentId: props.parentId ?? '',
    groupBy: props.groupBy,
    sort: encodeEmbeddedSort(props.sort),
    limit: props.limit,
  }
}

function decodeSort(raw: unknown, fallback: OrderKey): OrderKey {
  if (typeof raw === 'string') {
    try {
      return decodeSort(JSON.parse(raw), fallback)
    } catch (_error) {
      // Malformed stored sort text falls back to the default order.
      return fallback
    }
  }
  if (!isRecord(raw)) return fallback
  const path = raw.path
  const dir = raw.dir
  if (typeof path !== 'string' || path.length === 0) return fallback
  if (dir !== 'asc' && dir !== 'desc') return fallback
  return { path, dir }
}

function optionalText(raw: unknown, fallback: string | undefined): string | undefined {
  if (raw === undefined) return fallback
  if (typeof raw !== 'string') return fallback
  return raw === '' ? undefined : raw
}

/**
 * Decode one BlockNote `matterItemView` prop bag into validated embedded props.
 * Malformed sort JSON or invalid fields fall back to defaults so a damaged block
 * still renders instead of breaking the editor.
 * @param raw - raw BlockNote block props.
 * @param fallback - defaults used for missing or invalid fields.
 * @returns validated embedded view props.
 */
export function decodeEmbeddedItemViewProps(raw: unknown, fallback: MatterItemViewProps): MatterItemViewProps {
  if (!isRecord(raw)) return fallback
  const view = typeof raw.view === 'string' && isEmbeddedViewKind(raw.view) ? raw.view : fallback.view
  const groupBy = typeof raw.groupBy === 'string' && raw.groupBy !== '' ? raw.groupBy : fallback.groupBy
  const capability = optionalText(raw.capability, fallback.capability)
  const parentId = optionalText(raw.parentId, fallback.parentId)
  const limit = typeof raw.limit === 'number' && Number.isInteger(raw.limit) && raw.limit >= 1 && raw.limit <= 500
    ? raw.limit
    : fallback.limit
  const candidate: MatterItemViewProps = {
    view,
    ...(capability === undefined ? {} : { capability }),
    ...(parentId === undefined ? {} : { parentId }),
    groupBy: groupBy as MatterItemViewProps['groupBy'],
    sort: decodeSort(raw.sort, fallback.sort),
    limit,
  }
  const validated = toMatterItemViewBlock({ type: 'matterItemView', props: candidate })
  return validated === undefined ? fallback : validated.props
}

/**
 * Clean an arbitrary value into JSON-safe data, dropping `undefined`,
 * functions, and non-finite numbers. Returns undefined when nothing remains.
 * @param value - raw value from BlockNote.
 * @returns JSON-safe value or undefined.
 */
export function cleanJsonValue(value: unknown): JsonValue | undefined {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined
  if (Array.isArray(value)) {
    const items: JsonValue[] = []
    for (const entry of value) {
      const cleaned = cleanJsonValue(entry)
      if (cleaned !== undefined) items.push(cleaned)
    }
    return items
  }
  if (typeof value === 'object') {
    const object: Record<string, JsonValue> = {}
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      const cleaned = cleanJsonValue(entry)
      if (cleaned !== undefined) object[key] = cleaned
    }
    return object
  }
  return undefined
}

function cleanProps(value: unknown): JsonObject | undefined {
  if (value === undefined) return undefined
  const cleaned = cleanJsonValue(value)
  if (cleaned === undefined || cleaned === null || typeof cleaned !== 'object' || Array.isArray(cleaned)) return undefined
  return cleaned as JsonObject
}

/**
 * Convert stored document blocks into BlockNote initial content, omitting
 * unsupported blocks (callers check {@link hasOnlySupportedBlocks} first).
 * @param blocks - parsed document blocks.
 * @returns BlockNote seeds in document order.
 */
export function toEditorBlocks(blocks: readonly DocumentBlock[]): EditorBlockSeed[] {
  const seeds: EditorBlockSeed[] = []
  for (const block of blocks) {
    if (!isSupportedDocumentBlock(block.type)) continue
    const children = block.children === undefined ? undefined : toEditorBlocks(block.children)
    const idPart = block.id === undefined ? {} : { id: block.id }
    if (block.type === 'matterItemView') {
      const viewProps = toMatterItemViewBlock(block)?.props ?? defaultEmbeddedItemViewProps()
      seeds.push({
        ...idPart,
        type: 'matterItemView',
        props: encodeEmbeddedItemViewProps(viewProps),
        ...(children === undefined || children.length === 0 ? {} : { children }),
      })
      continue
    }
    const props = cleanProps(block.props)
    const content = block.content === undefined || block.content === null ? undefined : cleanJsonValue(block.content)
    seeds.push({
      ...idPart,
      type: block.type,
      ...(props === undefined ? {} : { props }),
      ...(content === undefined ? {} : { content }),
      ...(children === undefined || children.length === 0 ? {} : { children }),
    })
  }
  return seeds
}

/**
 * Convert a live BlockNote document back to stored document blocks.
 * @param blocks - editor blocks read from `editor.document`.
 * @param fallback - defaults used when an embedded block lost its props.
 * @returns serializable document blocks.
 */
export function fromEditorBlocks(
  blocks: readonly EditorBlockLike[],
  fallback: MatterItemViewProps = defaultEmbeddedItemViewProps(),
): DocumentBlock[] {
  const result: DocumentBlock[] = []
  for (const block of blocks) {
    if (!isSupportedDocumentBlock(block.type)) continue
    const children = block.children === undefined ? undefined : fromEditorBlocks(block.children, fallback)
    const idPart = block.id === undefined ? {} : { id: block.id }
    const childrenPart = children === undefined || children.length === 0 ? {} : { children }
    if (block.type === 'matterItemView') {
      result.push({
        ...idPart,
        type: 'matterItemView',
        props: decodeEmbeddedItemViewProps(block.props, fallback),
        ...childrenPart,
      })
      continue
    }
    const props = cleanProps(block.props)
    const content = block.content === undefined || block.content === null ? undefined : cleanJsonValue(block.content)
    result.push({
      ...idPart,
      type: block.type,
      ...(props === undefined ? {} : { props }),
      ...(content === undefined ? {} : { content }),
      ...childrenPart,
    })
  }
  return result
}

function inlineText(content: JsonValue | undefined): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  const parts: string[] = []
  for (const entry of content) {
    if (typeof entry === 'string') {
      parts.push(entry)
      continue
    }
    if (!isRecord(entry)) continue
    if (typeof entry.text === 'string') parts.push(entry.text)
  }
  return parts.join('')
}

function propString(props: unknown, key: string): string | undefined {
  if (!isRecord(props)) return undefined
  const value = props[key]
  return typeof value === 'string' ? value : undefined
}

function headingLevel(props: unknown): number {
  if (!isRecord(props)) return 1
  const raw = props.level
  const level = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number.parseInt(raw, 10) : Number.NaN
  if (!Number.isFinite(level)) return 1
  return Math.min(6, Math.max(1, Math.floor(level)))
}

function tableMarkdown(content: JsonValue | undefined): string {
  if (!isRecord(content)) return ''
  const rows = content.rows
  if (!Array.isArray(rows)) return ''
  const lines: string[] = []
  for (const row of rows) {
    if (!isRecord(row) || !Array.isArray(row.cells)) continue
    const cells: string[] = []
    for (const cell of row.cells) {
      if (Array.isArray(cell)) {
        cells.push(inlineText(cell))
        continue
      }
      if (isRecord(cell) && Array.isArray(cell.content)) cells.push(inlineText(cell.content))
      else cells.push('')
    }
    lines.push(`| ${cells.join(' | ')} |`)
  }
  return lines.join('\n')
}

function blockMarkdown(block: DocumentBlock): string {
  const text = inlineText(block.content)
  if (block.type === 'heading') return `${'#'.repeat(headingLevel(block.props))} ${text}`
  if (block.type === 'paragraph' || block.type === 'quote') return block.type === 'quote' ? `> ${text}` : text
  if (block.type === 'bulletListItem') return `- ${text}`
  if (block.type === 'numberedListItem') return `1. ${text}`
  if (block.type === 'checkListItem') {
    const checked = propString(block.props, 'checked') === 'true' || (isRecord(block.props) && block.props.checked === true)
    return `- [${checked ? 'x' : ' '}] ${text}`
  }
  if (block.type === 'divider') return '---'
  if (block.type === 'codeBlock') return `\`\`\`\n${text}\n\`\`\``
  if (block.type === 'image') {
    const url = propString(block.props, 'url') ?? ''
    const caption = propString(block.props, 'caption') ?? ''
    return `![${caption}](${url})`
  }
  if (block.type === 'table') return tableMarkdown(block.content)
  return ''
}

/**
 * Render a stored block tree as read-only Markdown for the fallback surface
 * when the editor cannot open the tree. Embedded views are omitted because
 * they require the live client projection.
 * @param blocks - parsed document blocks.
 * @returns Markdown text with blank lines between blocks.
 */
export function blocksToMarkdown(blocks: readonly DocumentBlock[]): string {
  const parts: string[] = []
  for (const block of blocks) {
    const line = blockMarkdown(block)
    if (line !== '') parts.push(line)
    if (block.children !== undefined && block.children.length > 0) {
      const nested = blocksToMarkdown(block.children)
      if (nested !== '') parts.push(nested)
    }
  }
  return parts.join('\n\n')
}

/**
 * Describe the read-only query behind an embedded Item view block for its
 * source caption.
 * @param block - validated embedded view block.
 * @returns query text such as `list({ parentId: ITM-20 })`.
 */
export function describeEmbeddedQuery(block: MatterItemViewBlock): string {
  const parts: string[] = []
  if (block.props.parentId !== undefined) parts.push(`parentId: ${block.props.parentId}`)
  if (block.props.capability !== undefined) parts.push(`capability: ${block.props.capability}`)
  if (parts.length === 0) return 'list({})'
  return `list({ ${parts.join(', ')} })`
}
