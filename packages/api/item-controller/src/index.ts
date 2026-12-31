/**
 * Item Remote contract adapter: wire DTOs, error mapping, and caller derivation.
 *
 * @module @matter/item-controller
 */

export {
  type AttachRequest,
  type CapabilityDescriptor,
  type CreateItemRequest,
  type DetachRequest,
  type FieldDef,
  type FieldPredicate,
  type GetOptions,
  type Item,
  type ItemEventFrame,
  type ItemQuery,
  type ItemView,
  type OrderKey,
  type QueryResult,
  type SetFieldsRequest,
  type UpdateItemRequest,
} from './dto.ts'
export { itemFailureOf, itemRemoteErrorOf } from './errors.ts'
export {
  OWNER_ACTOR,
  UnknownPrincipalError,
  resolveCaller,
  type InvocationView,
  type PrincipalView,
} from './actor.ts'
