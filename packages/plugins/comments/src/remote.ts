/**
 * Remote surface for comments and caller principal derivation.
 *
 * Three `@Remote` methods expose comment creation, listing, and event replay
 * over the `matterComments` namespace. Request DTOs never carry the caller
 * author or timestamps: `add` resolves the author from `ctx.invocation`, and
 * comment failures map onto `RemoteError`; other failures pass through for
 * the Gateway.
 *
 * @module @matter/plugin-comments/remote
 */
import type { Context } from '@deepseek-ai/cordis'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { commentRemoteErrorOf } from './errors.ts'
import type { CommentService } from './service.ts'
import type {
  AddCommentRequest,
  Comment,
  CommentEventPage,
  CommentEventsRequest,
  ListCommentsRequest,
  ListCommentsResult,
} from './types.ts'

/** Owner actor used for the deployment owner and for in-process calls. */
export const OWNER_ACTOR = 'user:owner'

/** Minimal principal fields read by the caller resolver. */
export interface PrincipalView {
  /** Principal kind fixed by the Host; the built-in kind is `owner`. */
  readonly kind: string
  /** Account or bot identifier carried by reserved non-owner kinds. */
  readonly id?: string
}

/** Minimal invocation view read by the caller resolver; `ctx.invocation` satisfies it. */
export interface InvocationView {
  /** Peer that speaks for the call. */
  readonly peer: {
    /** Caller identity fixed when the Host created the Peer. */
    readonly principal: PrincipalView
  }
}

/** Error raised when a principal cannot be mapped to a comment actor. */
export class UnknownPrincipalError extends Error {
  /** Stable failure code for diagnostics. */
  readonly code = 'identity/unknown-principal'
  /** Principal kind that could not be mapped. */
  readonly principalKind: string

  /**
   * @param principalKind - principal kind that could not be mapped.
   * @param message - human-readable reason; never parsed.
   */
  constructor(principalKind: string, message: string) {
    super(message)
    this.name = 'UnknownPrincipalError'
    this.principalKind = principalKind
  }
}

/**
 * Resolve the actor for one Remote invocation.
 *
 * - No invocation (in-process call or tests) and the `owner` principal map to
 *   `user:owner`.
 * - Reserved `member` and `bot` principals map to `user:<id>` and `bot:<id>`
 *   when they carry a non-empty `id`.
 * - Any unknown kind, or a reserved kind without an id, throws
 *   {@link UnknownPrincipalError} instead of degrading to the owner.
 * @param invocation - `ctx.invocation`, `undefined` outside a Remote call.
 * @returns the actor string recorded as the comment author and event actor.
 */
export function resolveCaller(invocation: InvocationView | undefined): string {
  const principal = invocation?.peer.principal
  if (principal === undefined) return OWNER_ACTOR
  if (principal.kind === 'owner') return OWNER_ACTOR
  if (principal.kind === 'member') return `user:${principalId(principal)}`
  if (principal.kind === 'bot') return `bot:${principalId(principal)}`
  throw new UnknownPrincipalError(
    principal.kind,
    `principal kind "${principal.kind}" is not supported by the comments plugin`,
  )
}

function principalId(principal: PrincipalView): string {
  if (principal.id === undefined || principal.id === '') {
    throw new UnknownPrincipalError(
      principal.kind,
      `principal kind "${principal.kind}" is missing an id`,
    )
  }
  return principal.id
}

/** Resolves the actor for one Remote invocation. */
export type CommentCallerResolver = (invocation: Context['invocation']) => string

/** Dependencies wired by the host plugin. */
export interface CommentRemoteDeps {
  /** Comment domain service. */
  readonly comments: CommentService
  /** Caller resolver supplied by the host. */
  readonly resolveCaller: CommentCallerResolver
}

/** Remote namespace for comments. */
export class CommentRemoteService extends TypertRemoteService {
  private readonly comments: CommentService
  private readonly resolveCaller: CommentCallerResolver

  /**
   * @param ctx - owning context.
   * @param deps - comment service and caller resolver.
   */
  constructor(ctx: Context, deps: CommentRemoteDeps) {
    super(ctx, 'matterCommentsRemote', { namespace: 'matterComments' })
    this.comments = deps.comments
    this.resolveCaller = deps.resolveCaller
  }

  /**
   * Add a comment to an existing Item; the author is derived from the invocation.
   * @param itemId - target Item id.
   * @param request - comment body without author or timestamps.
   * @returns the created comment.
   */
  @Remote('add')
  async add(itemId: string, request: AddCommentRequest): Promise<Comment> {
    return translate(() => {
      const actor = this.resolveCaller(this.ctx.invocation)
      return this.comments.add(itemId, request, actor)
    })
  }

  /**
   * List comments ascending by `createdAt` then `id`.
   * @param request - optional item filter, limit, and opaque cursor.
   * @returns one page of comments.
   */
  @Remote('list')
  async list(request?: ListCommentsRequest): Promise<ListCommentsResult> {
    return translate(() => {
      void this.resolveCaller(this.ctx.invocation)
      return this.comments.list(request)
    })
  }

  /**
   * Read the plugin's comment event stream in ascending `seq` order.
   * @param request - optional item filter, `since` sequence, and limit.
   * @returns one page of comment events.
   */
  @Remote('events')
  async events(request?: CommentEventsRequest): Promise<CommentEventPage> {
    return translate(() => {
      void this.resolveCaller(this.ctx.invocation)
      return this.comments.events(request)
    })
  }
}

async function translate<T>(run: () => T | Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (error) {
    throw commentRemoteErrorOf(error)
  }
}
