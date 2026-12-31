/**
 * Kernel error codes and JSON-safe error shapes.
 *
 * Callers route on `code` and read `details`; `message` is for humans only.
 */
import type { ItemStatus } from './types.ts'

/** All error codes the kernel returns. */
export const ITEM_ERROR_CODES = [
  'item/not-found',
  'item/invalid',
  'item/conflict',
  'item/transition-invalid',
  'item/cycle',
  'item/parent-not-found',
  'item/field-unknown',
  'item/field-invalid',
  'item/field-required',
  'capability/unknown',
  'capability/duplicate',
  'capability/invalid',
  'capability/dependency-missing',
  'capability/already-attached',
  'capability/not-attached',
  'capability/in-use',
  'capability/no-derive',
  'capability/derive-failed',
] as const

/** One kernel error code. */
export type ItemErrorCode = (typeof ITEM_ERROR_CODES)[number]

/** Structured details per error code; every shape is JSON-safe. */
export interface ItemErrorDetailMap {
  'item/not-found': { readonly itemId: string }
  'item/invalid': { readonly field?: string; readonly reason?: string }
  'item/conflict': { readonly itemId: string; readonly rev: number }
  'item/transition-invalid': { readonly itemId: string; readonly from: ItemStatus; readonly to: ItemStatus }
  'item/cycle': { readonly itemId: string; readonly parentId: string }
  'item/parent-not-found': { readonly parentId: string }
  'item/field-unknown': { readonly capabilityId: string; readonly field: string }
  'item/field-invalid': { readonly capabilityId: string; readonly field: string; readonly reason: string }
  'item/field-required': { readonly capabilityId: string; readonly field: string }
  'capability/unknown': { readonly capabilityId: string }
  'capability/duplicate': { readonly capabilityId: string }
  'capability/invalid': { readonly capabilityId?: string; readonly reason: string }
  'capability/dependency-missing': { readonly capabilityId: string; readonly missing: readonly string[] }
  'capability/already-attached': { readonly itemId: string; readonly capabilityId: string }
  'capability/not-attached': { readonly itemId: string; readonly capabilityId: string }
  'capability/in-use': { readonly capabilityId: string; readonly usedBy: readonly string[] }
  'capability/no-derive': { readonly capabilityId: string }
  'capability/derive-failed': { readonly itemId: string; readonly capabilityId: string; readonly reason: string }
}

/** JSON-safe error shape crossing the remote boundary. */
export interface ItemErrorShape<C extends ItemErrorCode = ItemErrorCode> {
  readonly code: C
  readonly message: string
  readonly details: ItemErrorDetailMap[C]
}

/** Error thrown by kernel operations; route by `code`, never parse `message`. */
export class ItemError<C extends ItemErrorCode = ItemErrorCode> extends Error {
  /** Kernel error code. */
  readonly code: C
  /** Structured details for this code. */
  readonly details: ItemErrorDetailMap[C]

  constructor(code: C, details: ItemErrorDetailMap[C], message?: string) {
    super(message ?? code)
    this.name = 'ItemError'
    this.code = code
    this.details = details
  }

  /** Serialize to the JSON-safe shape used by the remote layer. */
  toJSON(): ItemErrorShape<C> {
    return { code: this.code, message: this.message, details: this.details }
  }
}

/** Type guard for kernel errors. */
export function isItemError(value: unknown): value is ItemError {
  return value instanceof ItemError
}
