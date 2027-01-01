/** Scoped CSS text and the local-to-scoped class export map. */
export function scopeCss(source: string, scope: string): {
  css: string
  exports: Record<string, string>
}
