/** External executor creation and lookup with record validation and id allocation. */
import { ExternalError } from './errors.ts'
import type { ExternalStore } from './stores.ts'
import type { CreateExecutorInput, ExternalExecutor, ExecutorType } from './types.ts'
import {
  EXECUTOR_TYPES,
  EXTERNAL_ID_PATTERN,
  EXTERNAL_LIMITS,
  EXTERNAL_OWNER,
  isExecutorType,
} from './types.ts'

/** Dependencies for `ExecutorService`. */
export interface ExecutorServiceOptions {
  /** Executor store that persists records. */
  readonly store: ExternalStore
  /** Clock used for `createdAt` / `updatedAt`. */
  readonly now?: () => number
}

const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/

function compareExecutors(left: ExternalExecutor, right: ExternalExecutor): number {
  if (left.createdAt !== right.createdAt) return left.createdAt - right.createdAt
  return left.id.localeCompare(right.id)
}

/** Creates and reads external executor records; `owner` is fixed to `user:owner` server-side. */
export class ExecutorService {
  private readonly store: ExternalStore
  private readonly now: () => number

  constructor(options: ExecutorServiceOptions) {
    this.store = options.store
    this.now = options.now ?? Date.now
  }

  /** Validate and create an external executor; assigns `EXT-<n>` and writes `owner`. */
  createExecutor(input: CreateExecutorInput): ExternalExecutor {
    const name = this.validateName(input.name)
    const type = this.validateType(input.type)
    const description = this.validateOptionalText(input.description, 'description', EXTERNAL_LIMITS.descriptionMaxLength)
    const endpoint = this.validateOptionalText(input.endpoint, 'endpoint', EXTERNAL_LIMITS.endpointMaxLength)
    const at = this.now()
    const id = this.nextExecutorId()
    const executor: ExternalExecutor = {
      id,
      name,
      type,
      ...(description !== undefined ? { description } : {}),
      ...(endpoint !== undefined ? { endpoint } : {}),
      owner: EXTERNAL_OWNER,
      createdAt: at,
      updatedAt: at,
    }
    this.store.insertExecutor(executor)
    return executor
  }

  /** Read one external executor; malformed ids and missing records return `null`. */
  getExecutor(executorId: string): ExternalExecutor | null {
    if (!EXTERNAL_ID_PATTERN.test(executorId)) return null
    return this.store.getExecutor(executorId) ?? null
  }

  /** List executors sorted by `createdAt` then `id` ascending. */
  listExecutors(): readonly ExternalExecutor[] {
    return [...this.store.listExecutors()].sort(compareExecutors)
  }

  private validateName(value: unknown): string {
    if (typeof value !== 'string') {
      throw new ExternalError('external/invalid', { field: 'name', reason: 'name must be a string' })
    }
    if (CONTROL_CHARACTERS.test(value)) {
      throw new ExternalError('external/invalid', {
        field: 'name',
        reason: 'name must not contain control characters',
      })
    }
    const trimmed = value.trim()
    if (trimmed.length === 0) {
      throw new ExternalError('external/invalid', { field: 'name', reason: 'name must be a non-empty string' })
    }
    if (trimmed.length > EXTERNAL_LIMITS.nameMaxLength) {
      throw new ExternalError('external/invalid', {
        field: 'name',
        reason: `name must be at most ${EXTERNAL_LIMITS.nameMaxLength} characters`,
      })
    }
    return trimmed
  }

  private validateType(value: unknown): ExecutorType {
    if (!isExecutorType(value)) {
      throw new ExternalError('external/invalid', {
        field: 'type',
        reason: `type must be one of ${EXECUTOR_TYPES.join(', ')}`,
      })
    }
    return value
  }

  private validateOptionalText(value: unknown, field: string, maxLength: number): string | undefined {
    if (value === undefined) return undefined
    if (typeof value !== 'string') {
      throw new ExternalError('external/invalid', { field, reason: `${field} must be a string` })
    }
    if (value.length > maxLength) {
      throw new ExternalError('external/invalid', {
        field,
        reason: `${field} must be at most ${maxLength} characters`,
      })
    }
    return value
  }

  private nextExecutorId(): string {
    let max = 0
    for (const executor of this.store.listExecutors()) {
      const match = /^EXT-(\d+)$/.exec(executor.id)
      if (match === null) continue
      const value = Number(match[1])
      if (value > max) max = value
    }
    return `EXT-${max + 1}`
  }
}