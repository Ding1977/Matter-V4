import { describe, expect, it } from 'vitest'
import { checkPackageCoverage } from './verify-package-coverage.ts'

const complete = {
  total: {
    lines: { pct: 100 },
    functions: { pct: 100 },
    branches: { pct: 100 },
    statements: { pct: 100 },
  },
  '/p/src/a.ts': {
    lines: { pct: 100 },
    functions: { pct: 100 },
    branches: { pct: 100 },
    statements: { pct: 100 },
  },
}

describe('verify-package-coverage', () => {
  it('accepts full coverage', () => {
    expect(checkPackageCoverage(complete)).toEqual([])
  })

  it('rejects a partially covered file', () => {
    const partial = {
      ...complete,
      '/p/src/a.ts': {
        ...complete['/p/src/a.ts'],
        lines: { pct: 99 },
        branches: { pct: 80 },
      },
    }
    const errors = checkPackageCoverage(partial)
    expect(errors).toContain('/p/src/a.ts: lines 99% < 100%')
    expect(errors).toContain('/p/src/a.ts: branches 80% < 100%')
  })

  it('accepts a zero-statement file reported as 100%', () => {
    const zero = {
      ...complete,
      '/p/src/empty.ts': {
        lines: { pct: 100 },
        functions: { pct: 100 },
        branches: { pct: 100 },
        statements: { pct: 100 },
      },
    }
    expect(checkPackageCoverage(zero)).toEqual([])
  })

  it('rejects an empty summary', () => {
    expect(checkPackageCoverage({ total: complete.total })).toEqual(['coverage summary has no source files'])
  })

  it('rejects a summary without total', () => {
    expect(checkPackageCoverage({ '/p/src/a.ts': complete['/p/src/a.ts'] })).toEqual([
      'coverage summary is missing total',
    ])
  })
})
