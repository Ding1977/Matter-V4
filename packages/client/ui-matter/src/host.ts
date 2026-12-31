/**
 * Host-side entry for `@matter/ui-matter`.
 *
 * The plugin is pure UI: the Host half contributes nothing, but the package
 * keeps a `.` export so profile patches can mount it as one bundle while
 * `dsh.client` declares the browser bundle.
 *
 * @module @matter/ui-matter/host
 */

/** Plugin name, matching the bundle entry id. */
export const name = 'ui-matter'

/** No Host-side contributions. */
export function apply(): void {}
