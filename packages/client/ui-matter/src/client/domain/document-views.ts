/**
 * Pure document projections: block-tree serialization and tolerant parsing,
 * `matterItemView` embedded block validation and query construction, and the
 * document detail aside data (acceptance, evidence, decisions). Zero React or
 * DOM dependency; embedded blocks hold query references, never copied Items.
 */
import type {
  DocumentBlock,
  Item,
  ItemQuery,
  JsonObject,
  JsonValue,
  MatterItemViewBlock,
  MatterItemViewProps,
  MatterViewKind,
  OrderKey,
  ViewGroupBy,
} from '../contract/index.ts'
import {
  toDecisionQueueViewModel,
  toEvidenceViewModel,
  type DecisionCard,
  type DshSessionEventLike,
  type EvidenceViewModel,
} from './decision-views.ts'
import { ITEM_VIEW_KINDS } from './view-state.ts'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

interface BlockOutcome {
  readonly block?: DocumentBlock
  readonly ok: boolean
}

function normalizeBlock(value: unknown): BlockOutcome {
  if (!isRecord(value)) return { ok: false }
  const type = value.type
  if (typeof type !== 'string' || type.length === 0) return { ok: false }
  let ok = true
  let id: string | undefined
  if (value.id !== undefined) {
    if (typeof value.id === 'string') id = value.id
    else ok = false
  }
  let props: JsonObject | undefined
  if (value.props !== undefined) {
    if (isJsonObject(value.props)) props = value.props
    else ok = false
  }
  const content = value.content === undefined ? undefined : value.content as JsonValue
  let children: DocumentBlock[] | undefined
  if (value.children !== undefined) {
    if (Array.isArray(value.children)) {
      children = []
      for (const entry of value.children) {
        const child = normalizeBlock(entry)
        if (!child.ok) ok = false
        if (child.block !== undefined) children.push(child.block)
      }
    } else {
      ok = false
    }
  }
  const block: DocumentBlock = {
    ...(id === undefined ? {} : { id }),
    type,
    ...(props === undefined ? {} : { props }),
    ...(content === undefined ? {} : { content }),
    ...(children === undefined ? {} : { children }),
  }
  return { ok, block }
}

/** Result of decoding a document Item's `blocks` string. */
export interface ParsedDocumentBlocks {
  /** Valid top-level blocks in document order; empty when raw input is malformed. */
  readonly blocks: readonly DocumentBlock[]
  /** True when the JSON string or any block node was malformed. */
  readonly malformed: boolean
}

/**
 * Parse serialized BlockNote blocks from the `document.blocks` string.
 * Missing input yields an empty valid tree; invalid JSON or non-array roots
 * yield an empty malformed result; malformed block nodes are skipped while
 * valid siblings survive.
 */
export function parseDocumentBlocks(raw: string | undefined): ParsedDocumentBlocks {
  if (raw === undefined) return { blocks: [], malformed: false }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (_error) {
    // Invalid JSON is reported as malformed instead of throwing.
    return { blocks: [], malformed: true }
  }
  if (!Array.isArray(parsed)) return { blocks: [], malformed: true }
  const blocks: DocumentBlock[] = []
  let malformed = false
  for (const entry of parsed) {
    const outcome = normalizeBlock(entry)
    if (!outcome.ok) malformed = true
    if (outcome.block !== undefined) blocks.push(outcome.block)
  }
  return { blocks, malformed }
}

/** Decode the `document.blocks` field of an Item, treating missing input as an empty valid tree. */
export function toDocumentBlocks(item: Item): ParsedDocumentBlocks {
  const raw = item.fields.document?.blocks
  if (raw === undefined) return { blocks: [], malformed: false }
  if (typeof raw !== 'string') return { blocks: [], malformed: true }
  return parseDocumentBlocks(raw)
}

/** Serialize a block tree to the JSON text stored in `document.blocks`. */
export function serializeDocumentBlocks(blocks: readonly DocumentBlock[]): string {
  return JSON.stringify(blocks)
}

function isViewKind(value: unknown): value is MatterViewKind {
  return typeof value === 'string' && (ITEM_VIEW_KINDS as readonly string[]).includes(value)
}

function isOrderKey(value: unknown): value is OrderKey {
  if (!isRecord(value)) return false
  const path = value.path
  return typeof path === 'string' && path.length > 0 && (value.dir === 'asc' || value.dir === 'desc')
}

function isEmbeddedGroupBy(value: unknown): value is ViewGroupBy {
  if (value === 'none' || value === 'status') return true
  if (typeof value !== 'string') return false
  const dot = value.indexOf('.')
  return dot > 0 && dot < value.length - 1
}

function matterItemViewPropsOf(props: unknown): MatterItemViewProps | undefined {
  if (!isRecord(props)) return undefined
  const view = props.view
  const groupBy = props.groupBy
  const sort = props.sort
  const limit = props.limit
  if (!isViewKind(view)) return undefined
  if (!isEmbeddedGroupBy(groupBy)) return undefined
  if (!isOrderKey(sort)) return undefined
  if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > 500) return undefined
  const capability = props.capability
  if (capability !== undefined && typeof capability !== 'string') return undefined
  const parentId = props.parentId
  if (parentId !== undefined && typeof parentId !== 'string') return undefined
  return {
    view,
    ...(capability === undefined ? {} : { capability }),
    ...(parentId === undefined ? {} : { parentId }),
    groupBy,
    sort,
    limit,
  }
}

/**
 * Validate and narrow one `matterItemView` block; returns undefined for other
 * block types or malformed embedded props.
 */
export function toMatterItemViewBlock(block: DocumentBlock): MatterItemViewBlock | undefined {
  if (block.type !== 'matterItemView') return undefined
  const props = matterItemViewPropsOf(block.props)
  if (props === undefined) return undefined
  return {
    ...(block.id === undefined ? {} : { id: block.id }),
    type: 'matterItemView',
    props,
    ...(block.content === undefined ? {} : { content: block.content }),
    ...(block.children === undefined ? {} : { children: block.children }),
  }
}

/** Collect valid `matterItemView` blocks from a tree in document order. */
export function toMatterItemViewBlocks(blocks: readonly DocumentBlock[]): MatterItemViewBlock[] {
  const found: MatterItemViewBlock[] = []
  for (const block of blocks) {
    const viewBlock = toMatterItemViewBlock(block)
    if (viewBlock !== undefined) found.push(viewBlock)
    if (block.children !== undefined) found.push(...toMatterItemViewBlocks(block.children))
  }
  return found
}

/** Options passed through to the embedded view's read-only `list` call. */
export interface MatterItemViewQueryOptions {
  /** Cursor from the previous page's `next`. */
  readonly cursor?: string
}

/**
 * Build the read-only `ItemQuery` for one embedded block from its props only;
 * Items are queried live rather than copied into the block.
 */
export function toMatterItemViewQuery(
  block: MatterItemViewBlock,
  options: MatterItemViewQueryOptions = {},
): ItemQuery {
  return {
    ...(block.props.capability === undefined ? {} : { capability: block.props.capability }),
    ...(block.props.parentId === undefined ? {} : { parentId: block.props.parentId }),
    orderBy: [block.props.sort],
    limit: block.props.limit,
    ...(options.cursor === undefined ? {} : { cursor: options.cursor }),
  }
}

/** One acceptance criterion with its local completion state. */
export interface AcceptanceCriterionViewModel {
  /** Criterion text from `fields.acceptance.criteria`. */
  readonly text: string
  /** True when the criterion text is marked complete locally. */
  readonly done: boolean
}

/** Acceptance criteria and counts for the detail aside. */
export interface AcceptanceViewModel {
  /** Criteria in declared order. */
  readonly criteria: readonly AcceptanceCriterionViewModel[]
  /** Number of criteria marked done. */
  readonly done: number
  /** Total criteria count. */
  readonly total: number
}

/**
 * Project `fields.acceptance.criteria` for the detail aside. Completion is
 * local display state keyed by criterion text; no extra field is stored.
 */
export function toAcceptanceViewModel(
  item: Item,
  completedCriteria: readonly string[] = [],
): AcceptanceViewModel {
  const doneSet = new Set(completedCriteria)
  const raw = item.fields.acceptance?.criteria
  const texts = Array.isArray(raw) ? raw.filter((entry): entry is string => typeof entry === 'string') : []
  const criteria: AcceptanceCriterionViewModel[] = texts.map(text => ({ text, done: doneSet.has(text) }))
  const done = criteria.filter(criterion => criterion.done).length
  return { criteria, done, total: criteria.length }
}

/** Association keys linking decision Items to the current document. */
export interface DocumentDecisionAssociation {
  /** Document Item id; matches decisions whose `parentId` equals it. */
  readonly itemId?: string
  /** Session id; matches decisions whose `fields.decision.sessionId` equals it. */
  readonly sessionId?: string
}

function matchesAssociation(item: Item, association: DocumentDecisionAssociation): boolean {
  if (association.itemId !== undefined && item.parentId === association.itemId) return true
  if (association.sessionId !== undefined) {
    const sessionId = item.fields.decision?.sessionId
    return typeof sessionId === 'string' && sessionId === association.sessionId
  }
  return false
}

/**
 * Project decision Items associated with the current document into cards via
 * `toDecisionQueueViewModel`. Items match when `parentId` equals
 * `association.itemId` or their `decision.sessionId` equals
 * `association.sessionId`; when no association is supplied or nothing matches,
 * all supplied decisions are returned so the panel can show the open queue.
 */
export function toDocumentDecisionsViewModel(
  decisionItems: readonly Item[],
  association: DocumentDecisionAssociation = {},
): { cards: DecisionCard[] } {
  const matched = decisionItems.filter(item => matchesAssociation(item, association))
  const selected = matched.length > 0 ? matched : decisionItems
  return toDecisionQueueViewModel(selected)
}

/** Project evidence for the detail aside from the document's session events. */
export function toDocumentEvidenceViewModel(sessionEvents: readonly DshSessionEventLike[]): EvidenceViewModel {
  return toEvidenceViewModel(sessionEvents)
}

/** Inputs for projecting the document detail aside tabs. */
export interface DocumentAsideOptions {
  /** DSH session events for the evidence tab; defaults to none. */
  readonly sessionEvents?: readonly DshSessionEventLike[]
  /** Decision Items fetched from the decision queue; defaults to none. */
  readonly decisionItems?: readonly Item[]
  /** Criterion texts checked in local display state. */
  readonly completedCriteria?: readonly string[]
  /** Session id linking decisions to this document. */
  readonly sessionId?: string
}

/** Projected data for the document detail aside tabs. */
export interface DocumentAsideViewModel {
  /** Acceptance tab criteria and counts. */
  readonly acceptance: AcceptanceViewModel
  /** Evidence tab deliverables and workspace changes. */
  readonly evidence: EvidenceViewModel
  /** Decision tab cards. */
  readonly decisions: { readonly cards: readonly DecisionCard[] }
}

/**
 * Project all three document detail aside tabs for one document Item.
 * Evidence reuses `toEvidenceViewModel`; decisions reuse
 * `toDecisionQueueViewModel` with `parentId` and `sessionId` association.
 */
export function toDocumentAsideViewModel(
  item: Item,
  options: DocumentAsideOptions = {},
): DocumentAsideViewModel {
  return {
    acceptance: toAcceptanceViewModel(item, options.completedCriteria),
    evidence: toEvidenceViewModel(options.sessionEvents ?? []),
    decisions: toDocumentDecisionsViewModel(
      options.decisionItems ?? [],
      { itemId: item.id, ...(options.sessionId === undefined ? {} : { sessionId: options.sessionId }) },
    ),
  }
}
