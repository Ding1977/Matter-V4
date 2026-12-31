/** Input types for kernel write operations, plus shared limits. */
import type { ItemStatus } from './types.ts'

/** Input to `create`. */
export interface CreateInput {
  readonly title: string
  readonly status?: ItemStatus
  readonly parentId?: string | null
  readonly capabilities?: readonly string[]
  readonly fields?: Readonly<Record<string, Readonly<Record<string, unknown>>>>
  readonly actor: string
  readonly requestId?: string
}

/** Patch accepted by `update`. */
export interface UpdatePatch {
  readonly title?: string
  readonly status?: ItemStatus
  readonly parentId?: string | null
  readonly expectedRev?: number
  readonly actor: string
}

/** Input to `attach`. */
export interface AttachInput {
  readonly values?: Readonly<Record<string, unknown>>
  readonly actor: string
}

/** Input to `setFields`. */
export interface SetFieldsInput {
  readonly values: Readonly<Record<string, unknown>>
  readonly actor: string
}

/** Input to `detach`. */
export interface DetachInput {
  readonly actor: string
}

/** Limits and defaults shared by the kernel. */
export const ITEM_LIMITS = {
  /** Maximum title length in characters. */
  titleMaxLength: 500,
  /** Default page size of `list`. */
  defaultLimit: 100,
  /** Maximum page size of `list`. */
  maxLimit: 500,
  /** Maximum remembered `requestId` entries in the memory provider. */
  requestIdCap: 1024,
} as const
