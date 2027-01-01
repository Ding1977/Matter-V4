/**
 * Build the Matter browser bundle in the shape the DSH module loader expects.
 *
 * Output: `lib/client.js`, wrapped as
 * `window.__ModuleLoader__.load({ id, factory, meta })`. React and the official
 * DSH client packages stay external because the host module table provides
 * them. CSS Modules are scoped here: the DSH renderer reads
 * `meta().stylesheets[<source path>].text()` and injects the stylesheet, so
 * class names must not collide across packages.
 *
 * Usage: node packages/client/ui-matter/scripts/build-client.mjs
 *
 * @module @matter/ui-matter/scripts/build-client
 */

import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'esbuild'

const packageDir = realpathSync(resolve(dirname(fileURLToPath(import.meta.url)), '..'))

/** Packages the browser module loader provides to every client bundle. */
export const CLIENT_EXTERNALS = [
  'react',
  'react/jsx-runtime',
  'react/jsx-dev-runtime',
  'react-dom',
  'react-dom/client',
  '@deepseek-ai/*',
]

/**
 * Read the plugin identity and entry from the package manifest.
 * @returns the module id and absolute entry path.
 */
function readManifest() {
  const manifest = JSON.parse(readFileSync(join(packageDir, 'package.json'), 'utf8'))
  const client = manifest.dsh?.client
  if (typeof manifest.name !== 'string') throw new Error('ui-matter: package.json needs name')
  if (client === undefined || typeof client.entry !== 'string') {
    throw new Error(`${manifest.name}: package.json needs dsh.client.entry`)
  }
  return { id: manifest.name, entry: resolve(packageDir, client.entry) }
}

/**
 * Six-character scope for one stylesheet, derived from its package-relative
 * path so rebuilds and machines agree.
 * @param path - package-relative stylesheet path.
 * @returns the scope, starting with an uppercase letter.
 */
function scopeOf(path) {
  const digest = createHash('sha1').update(path).digest()
  const alphabet = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'
  let value = ''
  for (let index = 0; index < 6; index += 1) value += alphabet[digest[index] % alphabet.length]
  return value[0].toUpperCase() + value.slice(1)
}

/**
 * Rewrite class selectors in one stylesheet and collect the exported mapping.
 * Every class token is scoped, including each part of compound selectors such
 * as `.button.button`; comments are stripped from the bundle.
 * @param source - stylesheet text.
 * @param scope - class-name prefix.
 * @returns scoped CSS and the `{ local: scoped }` export.
 */
export function scopeCss(source, scope) {
  const mapping = new Map()
  const css = source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\.([A-Za-z_][\w-]*)/g, (_match, local) => {
      mapping.set(local, `${scope}_${local}`)
      return `.${scope}_${local}`
    })
    .replace(/\n{3,}/g, '\n\n')
  return { css, exports: Object.fromEntries(mapping) }
}

/**
 * esbuild plugin turning `*.module.css` into a JS module plus one stylesheet entry.
 * @param stylesheets - collects `path → scoped css`.
 * @returns the plugin.
 */
function cssModules(stylesheets) {
  return {
    name: 'matter-css-modules',
    setup(context) {
      context.onResolve({ filter: /\.module\.css$/ }, args => ({
        path: resolve(args.resolveDir, args.path),
        namespace: 'matter-css-module',
      }))
      context.onLoad({ filter: /.*/, namespace: 'matter-css-module' }, args => {
        const key = relative(packageDir, args.path).split('\\').join('/')
        const scope = scopeOf(key)
        const { css, exports } = scopeCss(readFileSync(args.path, 'utf8'), scope)
        stylesheets.set(key, css)
        return { contents: `export default ${JSON.stringify(exports)};`, loader: 'js' }
      })
    },
  }
}

/** Build and write `lib/client.js`. */
async function main() {
  const { id, entry } = readManifest()
  const stylesheets = new Map()
  const result = await build({
    entryPoints: [entry],
    bundle: true,
    write: false,
    format: 'cjs',
    platform: 'browser',
    target: 'es2022',
    external: CLIENT_EXTERNALS,
    loader: { '.css': 'empty' },
    plugins: [cssModules(stylesheets)],
    logLevel: 'silent',
  })

  const code = result.outputFiles.find(file => !file.path.endsWith('.css'))?.text
  if (code === undefined) throw new Error(`${id}: esbuild produced no script output`)

  const entries = [...stylesheets.entries()]
    .map(([path, css]) => `${JSON.stringify(path)}:{text:()=>${JSON.stringify(css)}}`)
    .join(',')
  const wrapped = [
    'window.__ModuleLoader__.load({',
    `id:${JSON.stringify(id)},`,
    'factory:require=>{var module={exports:{}};',
    code,
    'return module.exports},',
    entries === '' ? '' : `meta:()=>({stylesheets:{${entries}}}),`,
    '});',
    '',
  ].join('\n')

  const outDir = join(packageDir, 'lib')
  mkdirSync(outDir, { recursive: true })
  const outfile = join(outDir, 'client.js')
  writeFileSync(outfile, wrapped)
  console.log(
    `build-client: ${id} → ${outfile} (${String(wrapped.length)} bytes, `
    + `${String(stylesheets.size)} stylesheet(s))`,
  )
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main()
}
