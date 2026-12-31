/**
 * Item Remote contract adapter: wire DTOs, error mapping, caller derivation,
 * and the `matterItems` Remote service.
 *
 * @module @matter/item-controller
 */

export {
  type AnswerRequest,
  type AttachRequest,
  type CapabilityDescriptor,
  type CreateItemRequest,
  type DetachRequest,
  type EventPage,
  type EventQuery,
  type FieldDef,
  type FieldPredicate,
  type FieldsMap,
  type GetOptions,
  type Item,
  type ItemEventFrame,
  type ItemQuery,
  type ItemView,
  type JsonValue,
  type OrderKey,
  type QueryResult,
  type SetFieldsRequest,
  type StoredEvent,
  type StoredEventPayloadMap,
  type UpdateItemRequest,
} from './dto.ts'
export { DECISION_CAPABILITY, planDecisionAnswer, type DecisionAnswer } from './decision.ts'
export { itemFailureOf, itemRemoteErrorOf } from './errors.ts'
export {
  OWNER_ACTOR,
  UnknownPrincipalError,
  resolveCaller,
  type InvocationView,
  type PrincipalView,
} from './actor.ts'
export { ItemRemoteService, type ItemCallerResolver } from './remote.ts'
