/**
 * Remote surface for integrations and caller principal derivation.
 *
 * Four `@Remote` methods expose link creation, listing, synchronization, and
 * unlinking over the `matterIntegrations` namespace. Every method validates
 * the invocation principal through `resolveCaller` but never accepts or stores
 * caller identity fields; member access is denied by the Gateway because this
 * plugin registers no member actions. Integration failures map onto
 * `RemoteError`; other failures pass through for the Gateway.
 *
 * @module @matter/plugin-integration/remote
 */
import type { Context } from '@deepseek-ai/cordis'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { integrationRemoteErrorOf } from './errors.ts'
import type { IntegrationService } from './service.ts'
import type {
  IntegrationLink,
  IntegrationLinkPage,
  IntegrationLinkQuery,
  LinkItemRequest,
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

/** Error raised when a principal cannot be mapped to an integration actor. */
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
 * @returns the actor string used for principal validation.
 */
export function resolveCaller(invocation: InvocationView | undefined): string {
  const principal = invocation?.peer.principal
  if (principal === undefined) return OWNER_ACTOR
  if (principal.kind === 'owner') return OWNER_ACTOR
  if (principal.kind === 'member') return `user:${principalId(principal)}`
  if (principal.kind === 'bot') return `bot:${principalId(principal)}`
  throw new UnknownPrincipalError(
    principal.kind,
    `principal kind "${principal.kind}" is not supported by the integrations plugin`,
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
export type IntegrationCallerResolver = (invocation: Context['invocation']) => string

/** Dependencies wired by the host plugin. */
export interface IntegrationRemoteDeps {
  /** Integration domain service. */
  readonly integrations: IntegrationService
  /** Caller resolver supplied by the host. */
  readonly resolveCaller: IntegrationCallerResolver
}

/** Remote namespace for integrations. */
export class IntegrationRemoteService extends TypertRemoteService {
  private readonly integrations: IntegrationService
  private readonly resolveCaller: IntegrationCallerResolver

  /**
   * @param ctx - owning context.
   * @param deps - integration service and caller resolver.
   */
  constructor(ctx: Context, deps: IntegrationRemoteDeps) {
    super(ctx, 'matterIntegrationsRemote', { namespace: 'matterIntegrations' })
    this.integrations = deps.integrations
    this.resolveCaller = deps.resolveCaller
  }

  /**
   * Link one Item to an external record.
   * @param itemId - target Item id.
   * @param request - provider, external id, and optional URL.
   * @returns the created link.
   */
  @Remote('linkItem')
  async linkItem(itemId: string, request: LinkItemRequest): Promise<IntegrationLink> {
    return translate(() => {
      void this.resolveCaller(this.ctx.invocation)
      return this.integrations.linkItem(itemId, request)
    })
  }

  /**
   * List links ascending by `createdAt` then `id`.
   * @param request - optional item/provider filters, limit, and opaque cursor.
   * @returns one page of links.
   */
  @Remote('listLinks')
  async listLinks(request?: IntegrationLinkQuery): Promise<IntegrationLinkPage> {
    return translate(() => {
      void this.resolveCaller(this.ctx.invocation)
      return this.integrations.listLinks(request)
    })
  }

  /**
   * Synchronize one link through its provider.
   * @param linkId - link id.
   * @returns the updated link.
   */
  @Remote('syncLink')
  async syncLink(linkId: string): Promise<IntegrationLink> {
    return translate(() => {
      void this.resolveCaller(this.ctx.invocation)
      return this.integrations.syncLink(linkId)
    })
  }

  /**
   * Remove one link and return its original record.
   * @param linkId - link id.
   * @returns the removed link.
   */
  @Remote('unlinkLink')
  async unlinkLink(linkId: string): Promise<IntegrationLink> {
    return translate(() => {
      void this.resolveCaller(this.ctx.invocation)
      return this.integrations.unlinkLink(linkId)
    })
  }
}

async function translate<T>(run: () => T | Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (error) {
    throw integrationRemoteErrorOf(error)
  }
}
