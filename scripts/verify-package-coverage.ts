import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { isMain, report } from './lib/cli.ts'
import { root, uniqueRepoFiles } from './lib/repo-files.ts'
import { checkCoverage } from './verify-coverage.ts'

const GATE = 'package-coverage'
const SOURCE_GLOB = 'packages/*/*/src/**/*.ts'

/** Coverage summary shape accepted by the shared checker. */
type CoverageSummary = Parameters<typeof checkCoverage>[0]

/**
 * Require 100% on every metric for every package source file, and reject a
 * summary that has no `total` entry.
 */
export function checkPackageCoverage(summary: CoverageSummary): string[] {
  const errors = checkCoverage(summary)
  if (errors.length > 0) return errors
  if (summary.total === undefined) return ['coverage summary is missing total']
  return errors
}

/** Run the gate against the real package sources. */
export function run(): never {
  const sources = uniqueRepoFiles([SOURCE_GLOB])
  if (sources.length === 0) {
    console.error(`${GATE}: no files matched ${SOURCE_GLOB}; package coverage skipped`)
    process.exit(2)
  }
  const binary = join(root, 'node_modules', '.bin', process.platform === 'win32' ? 'vitest.cmd' : 'vitest')
  if (!existsSync(binary)) {
    console.error(`${GATE}: vitest not installed; package coverage skipped`)
    process.exit(2)
  }
  const result = spawnSync(
    binary,
    ['run', '--coverage', `--coverage.include=${SOURCE_GLOB}`, '--coverage.reporter=json-summary'],
    { cwd: root, encoding: 'utf8' },
  )
  if (result.status !== 0) {
    console.error(`${GATE}: package tests failed`)
    process.stderr.write(`${result.stdout ?? ''}${result.stderr ?? ''}`)
    process.exit(1)
  }
  const summaryPath = join(root, 'coverage', 'coverage-summary.json')
  if (!existsSync(summaryPath)) {
    console.error(`${GATE}: missing coverage/coverage-summary.json`)
    process.exit(1)
  }
  const summary = JSON.parse(readFileSync(summaryPath, 'utf8')) as CoverageSummary
  return report(GATE, checkPackageCoverage(summary))
}

if (isMain(import.meta.url)) run()
