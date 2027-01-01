import { describe, expect, it } from 'vitest'
import {
  RemoteError,
  type RemoteErrorCode,
  type RemoteErrorDetailsMap,
} from '@deepseek-ai/dsh-typert-protocol'
import {
  INTEGRATION_ERROR_CODES,
  IntegrationError,
  integrationFailureOf,
  integrationRemoteErrorOf,
  isIntegrationError,
  type IntegrationErrorCode,
  type IntegrationErrorDetailMap,
} from '../src/errors.ts'

type Assert<T extends true> = T
type _CodesRegistered = Assert<IntegrationErrorCode extends RemoteErrorCode ? true : false>
type _DetailsMerged = Assert<
  IntegrationErrorDetailMap[IntegrationErrorCode] extends RemoteErrorDetailsMap[IntegrationErrorCode]
    ? true
    : false
>
type _InvalidDetails = Assert<
  RemoteErrorDetailsMap['integration/invalid'] extends { readonly field: string; readonly reason: string }
    ? true
    : false
>
type _ItemNotFoundDetails = Assert<
  RemoteErrorDetailsMap['integration/item-not-found'] extends { readonly itemId: string } ? true : false
>
type _LinkNotFoundDetails = Assert<
  RemoteErrorDetailsMap['integration/link-not-found'] extends { readonly linkId: string } ? true : false
>
type _ProviderNotFoundDetails = Assert<
  RemoteErrorDetailsMap['integration/provider-not-found'] extends { readonly provider: string } ? true : false
>
type _ProviderFailedDetails = Assert<
  RemoteErrorDetailsMap['integration/provider-failed'] extends {
    readonly linkId: string
    readonly provider: string
    readonly reason: string
  }
    ? true
    : false
>

const INTEGRATION_DETAILS: { readonly [K in IntegrationErrorCode]: IntegrationErrorDetailMap[K] } = {
  'integration/invalid': { field: 'provider', reason: 'bad' },
  'integration/item-not-found': { itemId: 'ITM-404' },
  'integration/link-not-found': { linkId: 'LNK-404' },
  'integration/provider-not-found': { provider: 'missing' },
  'integration/provider-failed': { linkId: 'LNK-1', provider: 'example', reason: 'timeout' },
}

function remoteOf(error: unknown): RemoteError {
  const result = integrationRemoteErrorOf(error)
  if (!(result instanceof RemoteError)) throw new Error('expected a RemoteError')
  return result
}

describe('integration error mapping', () => {
  it('keeps the five integration error codes and their details in the key set', () => {
    expect(INTEGRATION_ERROR_CODES).toHaveLength(5)
    expect(Object.keys(INTEGRATION_DETAILS).sort()).toEqual([...INTEGRATION_ERROR_CODES].sort())
    expect(INTEGRATION_ERROR_CODES).toEqual([
      'integration/invalid',
      'integration/item-not-found',
      'integration/link-not-found',
      'integration/provider-not-found',
      'integration/provider-failed',
    ])
  })

  it('maps every integration/* code with its details and message', () => {
    for (const code of INTEGRATION_ERROR_CODES) {
      const details = INTEGRATION_DETAILS[code]
      const error = new IntegrationError<IntegrationErrorCode>(code, details, `domain ${code}`)
      expect(isIntegrationError(error)).toBe(true)
      expect(integrationFailureOf(error)).toEqual({ code, message: `domain ${code}`, details })
      expect(error.toJSON()).toEqual({ code, message: `domain ${code}`, details })
      const remote = remoteOf(error)
      expect(remote.code).toBe(code)
      expect(remote.message).toBe(`domain ${code}`)
      expect(remote.details).toEqual(details)
      expect(remote.isDSHRemoteError).toBe(true)
    }
  })

  it('defaults the message to the code', () => {
    const error = new IntegrationError('integration/invalid', { field: 'provider', reason: 'bad' })
    expect(error.message).toBe('integration/invalid')
    expect(error.name).toBe('IntegrationError')
  })

  it('passes unknown failures through unchanged for the Gateway', () => {
    const plain = new Error('boom')
    expect(isIntegrationError(plain)).toBe(false)
    expect(integrationFailureOf(plain)).toBeUndefined()
    expect(integrationRemoteErrorOf(plain)).toBe(plain)
    const value = { reason: 'not an error' }
    expect(integrationFailureOf(value)).toBeUndefined()
    expect(integrationRemoteErrorOf(value)).toBe(value)
    expect(integrationFailureOf(null)).toBeUndefined()
    expect(integrationFailureOf(undefined)).toBeUndefined()
  })
})
