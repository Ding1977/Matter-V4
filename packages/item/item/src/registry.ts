/** In-memory capability registry: shape validation, dependency checks, and unregister guards. */
import { ItemError } from './errors.ts'
import type { Capability, FieldDef, FieldType } from './types.ts'

const FIELD_TYPES: readonly FieldType[] = ['string', 'number', 'boolean', 'date', 'enum', 'string[]', 'ref', 'object']
const ID_SEGMENT = /^[a-z][a-z0-9-]*$/

/** Dependencies injected into the registry. */
export interface RegistryDeps {
  /** Item ids that currently have one capability attached; used by `unregister`. */
  readonly attachedItemIds?: (capabilityId: string) => Iterable<string>
}

/** Registry of capability definitions; validates shape and declared dependencies on register. */
export class CapabilityRegistry {
  private readonly capabilities = new Map<string, Capability>()
  private readonly deps: RegistryDeps

  constructor(deps: RegistryDeps = {}) {
    this.deps = deps
  }

  /** Register one capability; validates its shape and declared dependencies. */
  register(def: Capability): void {
    validateCapability(def)
    if (this.capabilities.has(def.id)) throw new ItemError('capability/duplicate', { capabilityId: def.id })
    for (const dependency of def.dependsOn ?? []) {
      if (dependency === def.id) throw new ItemError('capability/invalid', { capabilityId: def.id, reason: 'capability cannot depend on itself' })
      if (!this.capabilities.has(dependency)) throw new ItemError('capability/invalid', { capabilityId: def.id, reason: `dependency ${dependency} is not registered` })
    }
    this.capabilities.set(def.id, def)
  }

  /** Remove one capability when no Item has it attached and nothing depends on it. */
  unregister(id: string): void {
    if (!this.capabilities.has(id)) throw new ItemError('capability/unknown', { capabilityId: id })
    const usedBy: string[] = []
    for (const capability of this.capabilities.values()) {
      if (capability.id !== id && (capability.dependsOn ?? []).includes(id)) usedBy.push(capability.id)
    }
    for (const itemId of this.deps.attachedItemIds?.(id) ?? []) usedBy.push(itemId)
    if (usedBy.length > 0) throw new ItemError('capability/in-use', { capabilityId: id, usedBy })
    this.capabilities.delete(id)
  }

  /** Look up one capability by id. */
  get(id: string): Capability | undefined {
    return this.capabilities.get(id)
  }

  /** List registered capabilities in registration order. */
  list(): Capability[] {
    return [...this.capabilities.values()]
  }
}

/** Whether `id` is a built-in bare id or a `<plugin>:<name>` id. */
export function isCapabilityId(id: string): boolean {
  const parts = id.split(':')
  return parts.length <= 2 && parts.every(part => ID_SEGMENT.test(part))
}

function invalid(reason: string, capabilityId?: string): ItemError<'capability/invalid'> {
  return new ItemError('capability/invalid', capabilityId === undefined ? { reason } : { capabilityId, reason })
}

function validateCapability(def: Capability): void {
  if (typeof def !== 'object' || def === null) throw invalid('capability must be an object')
  const capabilityId = typeof def.id === 'string' && def.id.length > 0 ? def.id : undefined
  if (typeof def.id !== 'string' || !isCapabilityId(def.id)) throw invalid('capability id must be a bare id or <plugin>:<name>', capabilityId)
  if (typeof def.label !== 'string' || def.label.trim().length === 0) throw invalid('capability label must be a non-empty string', capabilityId)
  if (!Number.isInteger(def.version) || def.version < 1) throw invalid('capability version must be a positive integer', capabilityId)
  if (typeof def.fields !== 'object' || def.fields === null || Array.isArray(def.fields)) throw invalid('capability fields must be an object', capabilityId)
  for (const [name, field] of Object.entries(def.fields)) {
    validateField(capabilityId, name, field)
  }
  if (def.dependsOn !== undefined) {
    if (!Array.isArray(def.dependsOn)) throw invalid('dependsOn must be an array', capabilityId)
    for (const dependency of def.dependsOn) {
      if (typeof dependency !== 'string' || dependency.trim().length === 0) throw invalid('dependsOn entries must be non-empty strings', capabilityId)
    }
  }
}

function validateField(capabilityId: string | undefined, name: string, field: FieldDef): void {
  if (name.trim().length === 0) throw invalid('field name must be non-empty', capabilityId)
  if (typeof field !== 'object' || field === null || Array.isArray(field)) throw invalid(`field ${name} must be an object`, capabilityId)
  if (!FIELD_TYPES.includes(field.type)) throw invalid(`field ${name} has unknown type`, capabilityId)
  if (field.required !== undefined && typeof field.required !== 'boolean') throw invalid(`field ${name} required must be boolean`, capabilityId)
  if (field.enum !== undefined) {
    if (field.type !== 'enum') throw invalid(`field ${name} enum is only valid on enum fields`, capabilityId)
    if (!Array.isArray(field.enum) || field.enum.length === 0) throw invalid(`field ${name} enum must be a non-empty array`, capabilityId)
    if (!field.enum.every(entry => typeof entry === 'string')) throw invalid(`field ${name} enum entries must be strings`, capabilityId)
  }
  if (field.ref !== undefined) {
    if (field.type !== 'ref') throw invalid(`field ${name} ref is only valid on ref fields`, capabilityId)
    if (field.ref !== 'item' && field.ref !== 'member') throw invalid(`field ${name} ref must be item or member`, capabilityId)
  }
  if (field.min !== undefined) {
    if (field.type !== 'number') throw invalid(`field ${name} min is only valid on number fields`, capabilityId)
    if (typeof field.min !== 'number' || !Number.isFinite(field.min)) throw invalid(`field ${name} min must be a finite number`, capabilityId)
  }
  if (field.max !== undefined) {
    if (field.type !== 'number') throw invalid(`field ${name} max is only valid on number fields`, capabilityId)
    if (typeof field.max !== 'number' || !Number.isFinite(field.max)) throw invalid(`field ${name} max must be a finite number`, capabilityId)
  }
  if (field.min !== undefined && field.max !== undefined && field.min > field.max) {
    throw invalid(`field ${name} min must be less than or equal to max`, capabilityId)
  }
}
