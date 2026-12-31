/**
 * Remote surface for the Item kernel.
 *
 * Eleven `@Remote` methods delegate to `ItemService` and `CapabilityRegistry`.
 * Request DTOs never carry `actor`: every write resolves the caller from
 * `this.ctx.invocation` and maps kernel `ItemError` failures onto
 * `RemoteError`; other failures pass through for the Gateway.
 *
 * @module @matter/item-controller/remote
 */
import type { Context } from '@deepseek-ai/cordis'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type {
  Actor,
  Capability,
  CapabilityRegistry,
  EventPage as KernelEventPage,
  FieldDef as KernelFieldDef,
  Item as KernelItem,
  ItemService,
  ItemView as KernelItemView,
  QueryResult as KernelQueryResult,
  StoredEvent as KernelStoredEvent,
} from '@matter/item'
import { resolveCaller } from './actor.ts'
import { DECISION_CAPABILITY, planDecisionAnswer } from './decision.ts'
import type {
  AnswerRequest,
  AttachRequest,
  CapabilityDescriptor,
  CreateItemRequest,
  DetachRequest,
  EventPage,
  EventQuery,
  FieldDef,
  GetOptions,
  Item,
  ItemQuery,
  ItemView,
  JsonValue,
  QueryResult,
  SetFieldsRequest,
  StoredEvent,
  UpdateItemRequest,
} from './dto.ts'
import { itemRemoteErrorOf } from './errors.ts'

/** Resolves the kernel actor for one Remote invocation. */
export type ItemCallerResolver = (invocation: Context['invocation']) => Actor

/** Remote namespace for Items. */
export class ItemRemoteService extends TypertRemoteService {
  /**
   * @param ctx - owning context.
   * @param service - Item kernel service.
   * @param registry - capability registry backing `capabilities`.
   * @param resolveCaller - principal resolver supplied by the host.
   */
  constructor(
    ctx: Context,
    private readonly service: ItemService,
    private readonly registry: CapabilityRegistry,
    private readonly resolveCaller: ItemCallerResolver,
  ) {
    super(ctx, 'matterItems')
  }

  /**
   * Read one Item, optionally attaching derived values.
   * @param id - Item id.
   * @param options - optional derived-value selection.
   * @returns the Item view, or `null` when the Item does not exist.
   */
  @Remote('get')
  async get(id: string, options?: GetOptions): Promise<ItemView | null> {
    return translate(() => {
      const view = this.service.get(id, options)
      return view === undefined ? null : itemViewOf(view)
    })
  }

  /**
   * Query Items with optional derived values.
   * @param query - query expression.
   * @returns one page of items.
   */
  @Remote('list')
  async list(query?: ItemQuery): Promise<QueryResult> {
    return translate(() => queryResultOf(this.service.list(query)))
  }

  /**
   * Create an Item; `requestId` makes the call idempotent in the kernel.
   * @param request - Item fields without the caller actor.
   * @returns the created Item.
   */
  @Remote('create')
  async create(request: CreateItemRequest): Promise<Item> {
    return translate(() =>
      itemOf(this.service.create({ ...request, actor: this.resolveCaller(this.ctx.invocation) })),
    )
  }

  /**
   * Update an Item's title, status, or parent; `expectedRev` enforces optimistic locking.
   * @param id - Item id.
   * @param request - update patch without the caller actor.
   * @returns the updated Item.
   */
  @Remote('update')
  async update(id: string, request: UpdateItemRequest): Promise<Item> {
    return translate(() =>
      itemOf(this.service.update(id, { ...request, actor: this.resolveCaller(this.ctx.invocation) })),
    )
  }

  /**
   * Attach a capability with validated field values.
   * @param id - Item id.
   * @param capabilityId - capability to attach.
   * @param request - optional initial field values; omitted means `{}`.
   * @returns the updated Item.
   */
  @Remote('attach')
  async attach(id: string, capabilityId: string, request?: AttachRequest): Promise<Item> {
    return translate(() =>
      itemOf(this.service.attach(id, capabilityId, { ...request, actor: this.resolveCaller(this.ctx.invocation) })),
    )
  }

  /**
   * Detach a capability when nothing attached depends on it.
   * @param id - Item id.
   * @param capabilityId - capability to detach.
   * @param request - optional empty request.
   * @returns the updated Item.
   */
  @Remote('detach')
  async detach(id: string, capabilityId: string, request?: DetachRequest): Promise<Item> {
    return translate(() =>
      itemOf(this.service.detach(id, capabilityId, { ...request, actor: this.resolveCaller(this.ctx.invocation) })),
    )
  }

  /**
   * Merge and validate field values for one attached capability.
   * @param id - Item id.
   * @param capabilityId - attached capability.
   * @param request - field values to merge.
   * @returns the updated Item.
   */
  @Remote('setFields')
  async setFields(id: string, capabilityId: string, request: SetFieldsRequest): Promise<Item> {
    return translate(() =>
      itemOf(this.service.setFields(id, capabilityId, { ...request, actor: this.resolveCaller(this.ctx.invocation) })),
    )
  }

  /**
   * Answer an open decision Item; the caller actor comes from the invocation principal.
   * @param itemId - Item id carrying the `decision` capability.
   * @param request - answer text, validated against the decision kind and options.
   * @returns the updated Item with `state = 'answered'` and `rev + 1`.
   */
  @Remote('answer')
  async answer(itemId: string, request: AnswerRequest): Promise<Item> {
    return translate(() => {
      const plan = planDecisionAnswer(this.service.get(itemId), itemId, request.answer)
      return itemOf(
        this.service.setFields(itemId, DECISION_CAPABILITY, {
          values: { answer: plan.answer, state: plan.state },
          actor: this.resolveCaller(this.ctx.invocation),
        }),
      )
    })
  }

  /**
   * Read Item events in ascending `seq` order, optionally filtered by Item.
   * @param request - `itemId`, `since`, and `limit` selection.
   * @returns one page of stored events.
   */
  @Remote('events')
  async events(request: EventQuery): Promise<EventPage> {
    return translate(() => eventPageOf(this.service.readEvents(request)))
  }

  /**
   * Compute one capability's derived value without writing to the store.
   * @param id - Item id.
   * @param capabilityId - attached capability with a derive function.
   * @returns the JSON-safe derived value.
   */
  @Remote('derive')
  async derive(id: string, capabilityId: string): Promise<JsonValue> {
    return translate(() => this.service.derive(id, capabilityId) as JsonValue)
  }

  /**
   * List registered capability descriptors in registration order.
   * @returns descriptors without server-side derive functions.
   */
  @Remote('capabilities')
  async capabilities(): Promise<readonly CapabilityDescriptor[]> {
    return this.registry.list().map(descriptorOf)
  }
}

/**
 * Run one kernel call and map a kernel failure onto a Remote failure.
 * @param run - kernel call.
 * @returns its result.
 */
async function translate<T>(run: () => T | Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (error) {
    throw itemRemoteErrorOf(error)
  }
}

/**
 * Project a kernel Item onto the wire shape.
 * @param item - kernel Item.
 * @returns the same item typed as the wire shape.
 */
function itemOf(item: KernelItem): Item {
  return item as unknown as Item
}

/**
 * Project a kernel Item view onto the wire shape.
 * @param view - kernel Item view.
 * @returns the same view typed as the wire shape.
 */
function itemViewOf(view: KernelItemView): ItemView {
  return view as unknown as ItemView
}

/**
 * Project a kernel query result onto the wire shape.
 * @param result - kernel query result.
 * @returns the same result typed as the wire shape.
 */
function queryResultOf(result: KernelQueryResult): QueryResult {
  return result as unknown as QueryResult
}

/**
 * Project one stored kernel event onto the wire shape.
 * @param event - stored kernel event.
 * @returns the same event typed with JSON-safe field values.
 */
function storedEventOf(event: KernelStoredEvent): StoredEvent {
  return event as unknown as StoredEvent
}

/**
 * Project a kernel event page onto the wire shape, omitting an absent `next`.
 * @param page - kernel event page.
 * @returns the same page typed as the wire shape.
 */
function eventPageOf(page: KernelEventPage): EventPage {
  return {
    events: page.events.map(storedEventOf),
    ...(page.next === undefined ? {} : { next: page.next }),
  }
}

/**
 * Project a registered capability onto its wire descriptor without `derive`.
 * @param capability - registered capability.
 * @returns the JSON-safe descriptor.
 */
function descriptorOf(capability: Capability): CapabilityDescriptor {
  const fields: Record<string, FieldDef> = {}
  for (const [name, field] of Object.entries(capability.fields)) fields[name] = fieldOf(field)
  return {
    id: capability.id,
    label: capability.label,
    ...(capability.description === undefined ? {} : { description: capability.description }),
    fields,
    ...(capability.dependsOn === undefined ? {} : { dependsOn: capability.dependsOn }),
    version: capability.version,
  }
}

/**
 * Project one kernel field definition onto the wire shape, omitting absent optional fields.
 * @param field - kernel field definition.
 * @returns the JSON-safe field definition.
 */
function fieldOf(field: KernelFieldDef): FieldDef {
  return {
    type: field.type,
    ...(field.required === undefined ? {} : { required: field.required }),
    ...(field.enum === undefined ? {} : { enum: field.enum }),
    ...(field.ref === undefined ? {} : { ref: field.ref }),
    ...(field.min === undefined ? {} : { min: field.min }),
    ...(field.max === undefined ? {} : { max: field.max }),
    ...(field.default === undefined ? {} : { default: field.default as JsonValue }),
  }
}
