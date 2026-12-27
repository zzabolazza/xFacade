import { spawnSync } from 'node:child_process'
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const windows = process.platform === 'win32'
const darwin = process.platform === 'darwin'
const linux = process.platform === 'linux'
const bin = 'xFacade'
const libName = 'xfacade'
const legacyBins = ['xfacade']
const buildBinDir = path.join(root, 'build', 'bin')

function run(command, args, cwd = root, env = process.env) {
  const result = spawnSync(command, args, { cwd, env, stdio: 'inherit' })
  if (result.error) throw result.error
  if (result.status !== 0) process.exit(result.status ?? 1)
}

function prefixRoot() {
  return path.resolve(root, process.env.PREFIX || path.join(homedir(), '.xTools'))
}

function findWails() {
  const probe = spawnSync('wails', ['version'], { encoding: 'utf8' })
  if (!probe.error && (probe.status === 0 || probe.status === null)) return 'wails'
  const gopath = spawnSync('go', ['env', 'GOPATH'], { encoding: 'utf8' }).stdout?.trim()
  if (gopath) {
    const candidate = path.join(gopath, 'bin', windows ? 'wails.exe' : 'wails')
    if (existsSync(candidate)) return candidate
  }
  return null
}

function sameFile(a, b) {
  try {
    const sa = statSync(a)
    const sb = statSync(b)
    return sa.dev === sb.dev && sa.ino === sb.ino
  } catch {
    return false
  }
}

function normalizeArtifactNames(dir) {
  if (!dir || !existsSync(dir) || !statSync(dir).isDirectory()) return
  for (const name of readdirSync(dir)) {
    const file = path.join(dir, name)
    if (!statSync(file).isFile()) continue
    const legacy = legacyBins.find(prefix =>
      name === prefix ||
      name.startsWith(prefix + '-') ||
      name === prefix + '.exe' ||
      name === prefix + '.desc' ||
      name === prefix + '.exe.desc')
    if (!legacy) continue
    const target = path.join(dir, bin + name.slice(legacy.length))
    if (existsSync(target) && !sameFile(file, target)) rmSync(file, { force: true })
    else {
      const tmp = file + '.naming-tmp'
      renameSync(file, tmp)
      renameSync(tmp, target)
    }
  }
}

function requireBuildArtifact() {
  if (darwin) {
    if (existsSync(path.join(buildBinDir, bin + '.app', 'Contents', 'MacOS', bin)) || existsSync(path.join(buildBinDir, bin))) return
    throw new Error('missing macOS build under build/bin/' + bin + '.app (run wails build)')
  }
  if (linux) {
    if (existsSync(path.join(buildBinDir, bin))) return
    throw new Error('missing Linux build build/bin/' + bin + ' (run wails build)')
  }
  if (existsSync(path.join(buildBinDir, bin + '.exe'))) return
  throw new Error('missing Windows build build/bin/' + bin + '.exe (run wails build)')
}

function buildHost() {
  const wails = findWails()
  if (wails) {
    console.log('Building ' + bin + ' with ' + wails + '...')
    run(wails, ['build', '-o', bin], root, { ...process.env, BROWSERSLIST_IGNORE_OLD_DATA: '1' })
  } else {
    console.log('wails not found; will reuse existing build/bin artifact if present')
  }
  requireBuildArtifact()
}

function install() {
  buildHost()
  const descriptor = path.join(root, bin + '.desc')
  if (!statSync(descriptor).isFile()) throw new Error('missing ' + bin + '.desc')
  const prefix = prefixRoot()
  const binDir = path.join(prefix, 'bin')
  const libDir = path.join(prefix, 'lib', libName)
  mkdirSync(binDir, { recursive: true })
  normalizeArtifactNames(binDir)
  rmSync(libDir, { recursive: true, force: true })
  mkdirSync(libDir, { recursive: true })

  let rel
  if (darwin) {
    const app = path.join(buildBinDir, bin + '.app')
    if (existsSync(app)) {
      cpSync(app, path.join(libDir, bin + '.app'), { recursive: true })
      const macosDir = path.join(libDir, bin + '.app', 'Contents', 'MacOS')
      if (!existsSync(path.join(macosDir, 'config.yaml'))) {
        copyFileSync(path.join(root, 'publish', 'config.init.mac.yaml'), path.join(macosDir, 'config.yaml'))
      }
      rel = bin + '.app/Contents/MacOS/' + bin
    } else {
      copyFileSync(path.join(buildBinDir, bin), path.join(libDir, bin))
      chmodSync(path.join(libDir, bin), 0o755)
      copyFileSync(path.join(root, 'publish', 'config.init.mac.yaml'), path.join(libDir, 'config.yaml'))
      rel = bin
    }
  } else if (linux) {
    copyFileSync(path.join(buildBinDir, bin), path.join(libDir, bin))
    chmodSync(path.join(libDir, bin), 0o755)
    const linuxCfg = path.join(root, 'publish', 'config.init.linux.yaml')
    copyFileSync(existsSync(linuxCfg) ? linuxCfg : path.join(root, 'publish', 'config.init.yaml'), path.join(libDir, 'config.yaml'))
    rel = bin
  } else {
    copyFileSync(path.join(buildBinDir, bin + '.exe'), path.join(libDir, bin + '.exe'))
    copyFileSync(path.join(root, 'publish', 'config.init.yaml'), path.join(libDir, 'config.yaml'))
    rel = bin + '.exe'
  }

  const wrapper = path.join(binDir, bin)
  writeFileSync(wrapper, [
    '#!/bin/sh',
    `ROOT="${prefix.replaceAll('\\', '/')}"`,
    `exec "$ROOT/lib/${libName}/${rel}" "$@"`,
    '',
  ].join('\n'))
  chmodSync(wrapper, 0o755)
  copyFileSync(descriptor, path.join(binDir, bin + '.desc'))
  console.log('Installed ' + bin + ' for xLauncher\nBinary: ' + wrapper + '\nApp:    ' + libDir)
}

try {
  const target = process.argv[2]
  switch (target) {
    case 'help':
      console.log('Targets: test, install, uninstall, build-host')
      console.log('PREFIX defaults to ' + path.join(homedir(), '.xTools'))
      console.log('BIN=' + bin + '  lib=' + path.join(prefixRoot(), 'lib', libName))
      break
    case 'test':
      run('go', ['test', './backend/internal/launchcode/', './backend/internal/apppath/', './backend/internal/config/'])
      break
    case 'build-host':
      buildHost()
      break
    case 'install':
      install()
      break
    case 'uninstall': {
      const prefix = prefixRoot()
      rmSync(path.join(prefix, 'lib', libName), { recursive: true, force: true })
      for (const name of [bin, bin + '.exe', bin + '.desc', 'xfacade', 'xfacade.desc']) {
        rmSync(path.join(prefix, 'bin', name), { force: true })
      }
      console.log('Uninstalled from: ' + path.join(prefix, 'bin'))
      break
    }
    default:
      throw new Error('Unknown build target: ' + target)
  }
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
