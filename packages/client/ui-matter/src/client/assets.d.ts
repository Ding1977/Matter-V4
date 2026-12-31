/**
 * Type declarations for CSS Module imports. The build script turns each
 * `*.module.css` file into a scoped stylesheet plus its class-name map.
 *
 * @module @matter/ui-matter/client/assets
 */

declare module '*.module.css' {
  const classes: Readonly<Record<string, string>>
  export default classes
}
