import { Context } from '@deepseek-ai/cordis'
import type { RemoteInvocation } from '@deepseek-ai/dsh-typert-protocol'
import { MemoryTeamStore } from '../src/store.ts'
import { TeamService } from '../src/service.ts'

/** Mutable test clock. */
export interface TestClock {
  value: number
  readonly read: () => number
}

/** Create a deterministic clock starting at `start`. */
export function createClock(start = 1_000): TestClock {
  const clock: TestClock = {
    value: start,
    read: () => clock.value,
  }
  return clock
}

/** Create a TeamService with an isolated store and optional clock. */
export function createTeamService(now?: () => number): { service: TeamService; store: MemoryTeamStore } {
  const store = new MemoryTeamStore()
  const service = new TeamService({ store, ...(now === undefined ? {} : { now }) })
  return { service, store }
}

/** Build a minimal RemoteInvocation with the given principal. */
export function invocationOf(principal: { readonly kind: string; readonly id?: string }): RemoteInvocation {
  const controller = new AbortController()
  const peer = {
    id: 'peer-1',
    principal,
    ctx: undefined,
    signal: controller.signal,
    interactions: 'none',
    dispose: () => Promise.resolve(),
  }
  return {
    request: { namespace: 'matterTeams', method: 'createTeam', args: {} },
    service: 'matterTeamsRemote',
    peer,
    signal: controller.signal,
  } as unknown as RemoteInvocation
}

/** Create a fresh Cordis context. */
export function createContext(): Context {
  return new Context()
}
