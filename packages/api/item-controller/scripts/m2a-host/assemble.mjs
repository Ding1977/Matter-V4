/**
 * Assemble an isolated DSH home and profile for M2a host verification.
 *
 * The profile lives under an isolated `$DSH_HOME/profiles/m2a` tree with its
 * own `$HOME`: it never reads or writes the real `~/.dsh`. The profile links
 * `@matter/item-controller` to this repository package and mounts the host
 * plugin through the profile patch layer while registering the package with
 * `typert-loader`.
 *
 * Re-running the assembler rebuilds the profile directory from scratch, so the
 * verification always starts from a clean host state.
 *
 * Usage: node assemble.mjs [--root <dir>] [--repo <dir>] [--plugin <pkg>]... [--plugin-config <pkg>=<json>]... [--disable-plugin <pkg>]...
 */
import { existsSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

/** Profile name used by the M2a host. */
export const PROFILE_NAME = 'm2a'

/** Package name linked into the profile and registered with `typert-loader`. */
export const CONTROLLER_PACKAGE = '@matter/item-controller'

/** Bot controller package linked into the profile when bot verification is requested. */
export const BOT_CONTROLLER_PACKAGE = '@matter/bot-controller'

/** External controller package linked into the profile when external verification is requested. */
export const EXTERNAL_CONTROLLER_PACKAGE = '@matter/external-controller'

/** Client UI package linked into the profile for browser verification. */
export const UI_MATTER_PACKAGE = '@matter/ui-matter'

/** Verification-only scripted LLM adapter package mounted by M4 host verification. */
export const SCRIPTED_LLM_PACKAGE = '@matter-verification/scripted-llm'

/**
 * Resolve a `@matter/plugin-<name>` package to its workspace directory.
 * @param repo - repository root.
 * @param packageName - plugin package name.
 * @returns the package directory.
 */
export function pluginDirOf(repo, packageName) {
  if (!packageName.startsWith('@matter/plugin-')) {
    throw new Error(`unsupported plugin package ${packageName}; expected @matter/plugin-<name>`)
  }
  return join(repo, 'packages', 'plugins', packageName.slice('@matter/plugin-'.length))
}

/**
 * Derive the profile row id inserted by a plugin bundle patch.
 * @param packageName - plugin package name.
 * @returns the row id, e.g. `matter-plugin-team`.
 */
export function pluginRowId(packageName) {
  return `matter-${packageName.split('/').at(-1) ?? packageName}`
}

/**
 * Patch layer that mounts the controller and registers its Typert contract.
 * @param options - optional browser plugin mounting.
 * @returns the profile overlay YAML.
 */
export function hostPatchYaml(options = {}) {
  const plugins = options.plugins ?? []
  const pluginConfigs = options.pluginConfigs ?? {}
  const disabledPlugins = options.disabledPlugins ?? []
  const packages = [
    "      - '@deepseek-ai/dsh-file-reference'",
    "      - '@matter/item-controller'",
  ]
  const insert = [
    '    - id: matter-item-controller',
    "      name: '@matter/item-controller/host'",
    '      config: {}',
  ]
  if (options.withBots === true) {
    packages.push("      - '@matter/bot-controller'")
    insert.push(
      '    - id: matter-bot-controller',
      "      name: '@matter/bot-controller/host'",
      '      config: {}',
    )
  }
  if (options.withExternal === true) {
    packages.push("      - '@matter/external-controller'")
    insert.push(
      '    - id: matter-external-controller',
      "      name: '@matter/external-controller/host'",
      '      config: {}',
    )
  }
  if (options.withScriptedLlm === true) {
    insert.push(
      '    - id: matter-scripted-llm',
      `      name: '${SCRIPTED_LLM_PACKAGE}/host'`,
      '      config: {}',
    )
  }
  for (const plugin of plugins) {
    packages.push(`      - '${plugin}'`)
  }
  const rows = [
    '# M2a isolated host overlay: mount the Item controller host plugin and',
    '# register its generated Typert contract with the loader.',
    '- id: typert-loader',
    '  config:',
    '    packages:',
    ...packages,
    '- insert:',
    ...insert,
  ]
  if (options.withUiMatter === true) {
    rows.push(
      '    - id: matter-ui-matter',
      `      name: '${UI_MATTER_PACKAGE}'`,
    )
  }
  for (const [plugin, config] of Object.entries(pluginConfigs)) {
    rows.push(
      `- id: ${pluginRowId(plugin)}`,
      `  config: ${JSON.stringify(config)}`,
    )
  }
  for (const plugin of disabledPlugins) {
    rows.push(
      `- id: ${pluginRowId(plugin)}`,
      '  disabled: true',
    )
  }
  rows.push('')
  return rows.join('\n')
}

/** Paths of one assembled isolated host. */
export function hostPaths(root, profileName = PROFILE_NAME) {
  const home = join(root, 'home')
  const dshHome = join(root, 'dsh-home')
  const profile = join(dshHome, 'profiles', profileName)
  const workspace = join(root, 'workspace')
  return { root, home, dshHome, profile, profileName, workspace }
}

/**
 * Create (or rebuild) the isolated host profile.
 * @param options - repository root, isolation root, and profile name.
 * @returns absolute paths of the assembled profile.
 */
export function assembleHost({ root, repo, profileName = PROFILE_NAME, withUiMatter = false, withBots = false, withExternal = false, withScriptedLlm = false, plugins = [], pluginConfigs = {}, disabledPlugins = [] }) {
  const controllerDir = join(repo, 'packages', 'api', 'item-controller')
  if (!existsSync(join(controllerDir, 'lib', 'host.js'))) {
    throw new Error(
      `missing ${join(controllerDir, 'lib', 'host.js')}; build the controller first: pnpm --filter @matter/item-controller build`,
    )
  }
  const botControllerDir = join(repo, 'packages', 'api', 'bot-controller')
  if (withBots && !existsSync(join(botControllerDir, 'lib', 'host.js'))) {
    throw new Error(
      `missing ${join(botControllerDir, 'lib', 'host.js')}; build the bot controller first: pnpm --filter @matter/bot-controller build`,
    )
  }
  const externalControllerDir = join(repo, 'packages', 'api', 'external-controller')
  if (withExternal && !existsSync(join(externalControllerDir, 'lib', 'host.js'))) {
    throw new Error(
      `missing ${join(externalControllerDir, 'lib', 'host.js')}; build the external controller first: pnpm --filter @matter/external-controller build`,
    )
  }
  const uiMatterDir = join(repo, 'packages', 'client', 'ui-matter')
  if (withUiMatter && !existsSync(join(uiMatterDir, 'lib', 'client.js'))) {
    throw new Error(
      `missing ${join(uiMatterDir, 'lib', 'client.js')}; build the browser bundle first: pnpm run build:client`,
    )
  }
  const scriptedLlmDir = join(repo, 'default-workspace', 'verification', 'M4', 'scripted-llm-plugin')
  if (withScriptedLlm && !existsSync(join(scriptedLlmDir, 'index.mjs'))) {
    throw new Error(`missing ${join(scriptedLlmDir, 'index.mjs')}; M4 scripted LLM verification plugin is required`)
  }
  const pluginDirs = {}
  for (const plugin of plugins) {
    const dir = pluginDirOf(repo, plugin)
    if (!existsSync(join(dir, 'lib', 'host.js'))) {
      throw new Error(
        `missing ${join(dir, 'lib', 'host.js')}; build the plugin first: pnpm --filter ${plugin} build`,
      )
    }
    if (!existsSync(join(dir, 'cordis.patch.yml'))) {
      throw new Error(`missing ${join(dir, 'cordis.patch.yml')}; plugin ${plugin} must declare a bundle patch`)
    }
    pluginDirs[plugin] = dir
  }
  const paths = hostPaths(root, profileName)
  for (const dir of [paths.profile, paths.workspace, paths.home]) rmSync(dir, { recursive: true, force: true })
  mkdirSync(join(paths.profile, 'node_modules', '@matter'), { recursive: true })
  if (withScriptedLlm) {
    mkdirSync(join(paths.profile, 'node_modules', '@matter-verification'), { recursive: true })
  }
  for (const plugin of plugins) {
    const parts = plugin.split('/')
    if (parts.length === 2 && parts[0].startsWith('@')) {
      mkdirSync(join(paths.profile, 'node_modules', parts[0]), { recursive: true })
    }
  }
  mkdirSync(paths.home, { recursive: true })
  mkdirSync(paths.workspace, { recursive: true })

  writeFileSync(
    join(paths.profile, 'package.json'),
    `${JSON.stringify({
      name: `dsh-profile-${profileName}`,
      private: true,
      dependencies: {},
      dsh: {
        profile: {
          bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', ...plugins],
        },
      },
    }, null, 2)}\n`,
  )
  writeFileSync(join(paths.profile, 'cordis.yml'), '[]\n')
  writeFileSync(
    join(paths.profile, 'cordis.patch.yml'),
    hostPatchYaml({ withUiMatter, withBots, withExternal, withScriptedLlm, plugins, pluginConfigs, disabledPlugins }),
  )
  symlinkSync(controllerDir, join(paths.profile, 'node_modules', '@matter', 'item-controller'), 'dir')
  if (withBots) {
    symlinkSync(botControllerDir, join(paths.profile, 'node_modules', '@matter', 'bot-controller'), 'dir')
  }
  if (withExternal) {
    symlinkSync(externalControllerDir, join(paths.profile, 'node_modules', '@matter', 'external-controller'), 'dir')
  }
  if (withUiMatter) {
    symlinkSync(uiMatterDir, join(paths.profile, 'node_modules', '@matter', 'ui-matter'), 'dir')
  }
  if (withScriptedLlm) {
    symlinkSync(scriptedLlmDir, join(paths.profile, 'node_modules', '@matter-verification', 'scripted-llm'), 'dir')
  }
  for (const plugin of plugins) {
    symlinkSync(pluginDirs[plugin], join(paths.profile, 'node_modules', ...plugin.split('/')), 'dir')
  }

  return {
    ...paths,
    controllerDir,
    ...(withBots ? { botControllerDir } : {}),
    ...(withExternal ? { externalControllerDir } : {}),
    ...(withUiMatter ? { uiMatterDir } : {}),
    ...(withScriptedLlm ? { scriptedLlmDir } : {}),
    ...(plugins.length === 0 ? {} : { pluginDirs }),
  }
}

/** Minimal environment that keeps the host isolated from the real user home. */
export function isolatedEnv(paths, baseEnv = process.env) {
  const env = { PATH: baseEnv.PATH ?? '', HOME: paths.home, DSH_HOME: paths.dshHome }
  for (const key of ['LANG', 'LC_ALL', 'TMPDIR']) {
    if (baseEnv[key] !== undefined) env[key] = baseEnv[key]
  }
  return env
}

/** CLI entry: assemble the profile and print its paths as JSON. */
function main(argv) {
  const scriptsDir = dirname(fileURLToPath(import.meta.url))
  let repo = resolve(scriptsDir, '..', '..', '..', '..', '..')
  let root = join(process.env.TMPDIR ?? '/tmp', 'm2a-host')
  const plugins = []
  const pluginConfigs = {}
  const disabledPlugins = []
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--root' && argv[i + 1] !== undefined) root = resolve(argv[++i])
    else if (argv[i] === '--repo' && argv[i + 1] !== undefined) repo = resolve(argv[++i])
    else if (argv[i] === '--plugin' && argv[i + 1] !== undefined) plugins.push(argv[++i])
    else if (argv[i] === '--plugin-config' && argv[i + 1] !== undefined) {
      const spec = argv[++i]
      const separator = spec.indexOf('=')
      if (separator < 1) throw new Error(`invalid --plugin-config ${spec}; expected <pkg>=<json>`)
      const plugin = spec.slice(0, separator)
      let config
      try {
        config = JSON.parse(spec.slice(separator + 1))
      } catch {
        throw new Error(`invalid --plugin-config JSON for ${plugin}`)
      }
      pluginConfigs[plugin] = config
    }
    else if (argv[i] === '--disable-plugin' && argv[i + 1] !== undefined) disabledPlugins.push(argv[++i])
  }
  const assembled = assembleHost({ root, repo, plugins, pluginConfigs, disabledPlugins })
  console.log(JSON.stringify(assembled, null, 2))
}

if (process.argv[1] !== undefined && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main(process.argv.slice(2))
}
