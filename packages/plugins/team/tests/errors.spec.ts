import { describe, expect, it } from 'vitest'
import {
  RemoteError,
  type RemoteErrorCode,
  type RemoteErrorDetailsMap,
} from '@deepseek-ai/dsh-typert-protocol'
import {
  TEAM_ERROR_CODES,
  TeamError,
  isTeamError,
  teamFailureOf,
  teamRemoteErrorOf,
  type TeamErrorCode,
  type TeamErrorDetailMap,
} from '../src/errors.ts'

type Assert<T extends true> = T
type _CodesRegistered = Assert<TeamErrorCode extends RemoteErrorCode ? true : false>
type _DetailsMerged = Assert<
  TeamErrorDetailMap[TeamErrorCode] extends RemoteErrorDetailsMap[TeamErrorCode] ? true : false
>
type _ConflictDetails = Assert<
  RemoteErrorDetailsMap['team/conflict'] extends { readonly name: string } ? true : false
>
type _NotFoundDetails = Assert<
  RemoteErrorDetailsMap['team/not-found'] extends { readonly teamId: string } ? true : false
>

const TEAM_DETAILS: { readonly [K in TeamErrorCode]: TeamErrorDetailMap[K] } = {
  'team/invalid': { field: 'name', reason: 'bad' },
  'team/not-found': { teamId: 'TEAM-404' },
  'team/conflict': { name: 'Core' },
}

function remoteOf(error: unknown): RemoteError {
  const result = teamRemoteErrorOf(error)
  if (!(result instanceof RemoteError)) throw new Error('expected a RemoteError')
  return result
}

describe('team error mapping', () => {
  it('keeps the three team error codes and their details in the key set', () => {
    expect(TEAM_ERROR_CODES).toHaveLength(3)
    expect(Object.keys(TEAM_DETAILS).sort()).toEqual([...TEAM_ERROR_CODES].sort())
    expect(TEAM_ERROR_CODES).toEqual(['team/invalid', 'team/not-found', 'team/conflict'])
  })

  it('maps every team/* code with its details and message', () => {
    for (const code of TEAM_ERROR_CODES) {
      const details = TEAM_DETAILS[code]
      const error = new TeamError<TeamErrorCode>(code, details, `domain ${code}`)
      expect(isTeamError(error)).toBe(true)
      expect(teamFailureOf(error)).toEqual({ code, message: `domain ${code}`, details })
      expect(error.toJSON()).toEqual({ code, message: `domain ${code}`, details })
      const remote = remoteOf(error)
      expect(remote.code).toBe(code)
      expect(remote.message).toBe(`domain ${code}`)
      expect(remote.details).toEqual(details)
      expect(remote.isDSHRemoteError).toBe(true)
    }
  })

  it('defaults the message to the code', () => {
    const error = new TeamError('team/not-found', { teamId: 'TEAM-1' })
    expect(error.message).toBe('team/not-found')
    expect(error.name).toBe('TeamError')
  })

  it('passes unknown failures through unchanged for the Gateway', () => {
    const plain = new Error('boom')
    expect(isTeamError(plain)).toBe(false)
    expect(teamFailureOf(plain)).toBeUndefined()
    expect(teamRemoteErrorOf(plain)).toBe(plain)
    const value = { reason: 'not an error' }
    expect(teamFailureOf(value)).toBeUndefined()
    expect(teamRemoteErrorOf(value)).toBe(value)
    expect(teamFailureOf(null)).toBeUndefined()
  })
})
