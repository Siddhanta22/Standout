// Everything that differs between macOS, Linux and Windows. On Windows the app runs inside WSL2.
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { AGENTS } from './agents.mjs'
import { must } from './files.mjs'

const wsl = process.platform === 'linux' && (!!process.env.WSL_DISTRO_NAME || /microsoft/i.test(os.release()))
export const SYSTEM = wsl ? 'wsl' : { darwin: 'mac', linux: 'linux', win32: 'windows' }[process.platform] ?? 'other'

// Inside WSL, programs under /mnt/c are Windows programs, and those would run outside the sandbox.
export const safePath = (value = '', system = SYSTEM) => (system === 'wsl' ? value.split(':').filter((p) => !/^\/mnt\/[a-z](\/|$)/i.test(p)).join(':') : value)

export function onPath(name, value = process.env.PATH) {
  return (value ?? '').split(path.delimiter).filter(Boolean).map((dir) => path.join(dir, name))
    .find((file) => { try { fs.accessSync(file, fs.constants.X_OK); return fs.statSync(file).isFile() } catch { return false } })
}

// What has to be installed before the agents can work safely, or null when all is well.
export function missing(system = SYSTEM, has = (name) => !!onPath(name, safePath(process.env.PATH, system))) {
  if (system === 'mac') return null
  if (system === 'windows') return 'On Windows, Standout has to run inside WSL2, because the agents can’t be kept inside their own copies otherwise. Install it by running “wsl --install”, then start Standout from the Ubuntu window.'
  if (system === 'other') return 'Standout works on macOS, Linux and Windows with WSL2.'
  const absent = [['bwrap', 'bubblewrap'], ['socat', 'socat']].filter(([command]) => !has(command)).map(([, name]) => name)
  return absent.length ? `Standout needs ${absent.join(' and ')} to keep the agents inside their own copies. On Ubuntu or Debian, run “sudo apt install ${absent.join(' ')}”.` : null
}

// ---------- Folders ----------

const PROMPT = 'Choose a project folder, or make a new one'
const WINDOWS_FOLDERS = `Add-Type -AssemblyName System.Windows.Forms
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$top = New-Object System.Windows.Forms.Form -Property @{ TopMost = $true }
$box = New-Object System.Windows.Forms.FolderBrowserDialog -Property @{ Description = '${PROMPT}'; ShowNewFolderButton = $true }
if ($box.ShowDialog($top) -eq 'OK') { [Console]::Write($box.SelectedPath) }`

// The system's own folder windows, in the order to try them. Each has a way to make a new folder.
export function folderWindows(start, system = SYSTEM) {
  if (system === 'mac') {
    const script = ['on run argv', 'try', 'tell application "System Events" to activate', 'end try',
      `POSIX path of (choose folder with prompt "${PROMPT}" default location (POSIX file (item 1 of argv)))`, 'end run']
    return [['osascript', [...script.flatMap((line) => ['-e', line]), start]]]
  }
  if (system === 'wsl') return [['powershell.exe', ['-NoProfile', '-STA', '-EncodedCommand', Buffer.from(WINDOWS_FOLDERS, 'utf16le').toString('base64')]]]
  return [['zenity', ['--file-selection', '--directory', `--title=${PROMPT}`, `--filename=${start}/`]], ['kdialog', ['--title', PROMPT, '--getexistingdirectory', start]]]
}

// Windows answers with a path like C:\Users\me\app, which WSL knows as /mnt/c/Users/me/app.
export const fromWindow = (answer, system = SYSTEM) => (system === 'wsl' && answer ? must('wslpath', ['-u', answer]).trim() : answer)

const SHARED = ['Applications', 'Desktop', 'Documents', 'Downloads', 'Library', 'Movies', 'Music', 'OneDrive', 'Pictures', 'Public', 'Videos']
export const holdsHome = (folder, home = fs.realpathSync(os.homedir())) => `${home}/`.startsWith(`${folder.replace(/\/$/, '')}/`)

// Folders that hold far more than one project.
export function tooWide(folder, home = fs.realpathSync(os.homedir())) {
  const windowsHome = /^\/mnt(\/[a-z](\/Users(\/[^/]+)?)?)?$/i.test(folder)
  const parent = path.dirname(folder)
  const inHome = parent === home || /^\/mnt\/[a-z]\/Users\/[^/]+$/i.test(parent)
  return holdsHome(folder, home) || windowsHome ? 'home' : inHome && SHARED.includes(path.basename(folder)) ? 'shared' : null
}

// A folder keeps its own number when it's renamed or moved, so that finds it again. Only on a Mac, and never in the Trash.
export const markOf = (folder) => { try { const s = fs.statSync(folder); return s.isDirectory() ? { dev: s.dev, ino: s.ino, born: s.birthtimeMs } : null } catch { return null } }
export function movedTo(folder, mark) {
  if (SYSTEM !== 'mac' || !mark) return null
  let near = path.dirname(folder)
  while (!fs.existsSync(near)) near = path.dirname(near)
  for (const dev of new Set([fs.statSync(near).dev, mark.dev])) { // a disk can get another number after a restart
    try {
      const at = execFileSync('/bin/pwd', ['-P'], { cwd: `/.vol/${dev}/${mark.ino}`, encoding: 'utf8', timeout: 2000, stdio: ['ignore', 'pipe', 'ignore'] }).trim(), now = markOf(at)
      if (now?.ino === mark.ino && now.born === mark.born && !at.split('/').some((x) => x.startsWith('.Trash'))) return at
    } catch {} // it's not there
  }
  return null
}

// Copies share disk space with the original where the disk allows it.
export const copyArgs = (from, to) => (process.platform === 'darwin' ? ['-cR', from, to] : ['-R', '--reflink=auto', from, to])
export const copyFolder = (from, to) => must('cp', copyArgs(from, to))

// ---------- Programs ----------

// ---------- The agents ----------

// Its own command if you have one, or else the program its VS Code extension brings along.
export function findAgent(name) {
  const chosen = process.env[`${name.toUpperCase()}_BIN`], { extension, inside, command = name, home } = AGENTS[name]
  if (chosen) return fs.existsSync(chosen) ? chosen : null
  const own = home && path.join(os.homedir(), home) // where its installer puts it
  const installed = onPath(command, safePath(process.env.PATH)) ?? (own && fs.existsSync(own) ? own : null)
  if (installed) return installed
  if (!extension) return null
  const root = path.join(os.homedir(), SYSTEM === 'wsl' ? '.vscode-server/extensions' : '.vscode/extensions')
  const newest = (fs.existsSync(root) ? fs.readdirSync(root) : [])
    .filter((d) => d.startsWith(extension) && fs.existsSync(path.join(root, d, inside)))
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).pop()
  return newest ? path.join(root, newest, inside) : null
}
// What the terminal runs so you can sign in: the same program Standout uses, which may not be a command you could type.
export function signInScript(name, bin) {
  const label = AGENTS[name].name
  return `#!/bin/bash
rm -f "$0"
clear
echo "Signing in to ${label}. Your browser may open."
echo
if '${bin.replaceAll("'", "'\\''")}' ${AGENTS[name].signIn}; then echo; echo "Done. Go back to Standout and try again."
else echo; echo "The sign-in didn't finish. You can close this window and try again from Standout."; fi
`
}

export const editor = (folder, system = SYSTEM) => (system === 'mac' ? ['open', ['-a', 'Visual Studio Code', folder]] : ['code', [folder]])

export function findBrowser() {
  if (SYSTEM === 'mac') return ['Google Chrome', 'Microsoft Edge', 'Chromium'].map((app) => `/Applications/${app}.app/Contents/MacOS/${app}`).find((file) => fs.existsSync(file))
  return ['google-chrome', 'google-chrome-stable', 'microsoft-edge', 'chromium', 'chromium-browser'].map((name) => onPath(name, safePath(process.env.PATH))).find(Boolean)
}

// A short list of variables, so API keys in your shell are never passed on. Your own Git settings aren't either.
export function cleanEnv() {
  const env = { CI: 'true', NO_COLOR: '1', GIT_CONFIG_GLOBAL: '/dev/null' }
  for (const k of ['PATH', 'HOME', 'USER', 'LOGNAME', 'SHELL', 'LANG', 'TMPDIR']) if (process.env[k]) env[k] = process.env[k]
  env.PATH = safePath(env.PATH)
  return env
}

// Tools you installed in your home folder, such as Node through nvm, still have to work. Only the programs: some of these keep certificates next to them.
const TOOLCHAINS = ['.pyenv', '.rbenv', '.asdf', '.rustup', '.nvm', '.volta', '.sdkman/candidates', ...['dotnet', 'host', 'shared', 'sdk', 'sdk-manifests', 'packs', 'templates'].map((p) => `.dotnet/${p}`), '.deno/bin', '.bun/bin', '.ghcup', '.juliaup', '.local/share/uv', '.local/share/mise', 'Library/Application Support/dotnetup']
export function toolsIn(home = fs.realpathSync(os.homedir())) {
  const within = (p) => p.startsWith(home + path.sep) && p !== path.join(home, '.dotnet')
  const node = path.dirname(path.dirname(fs.realpathSync(process.execPath)))
  return [...new Set([node, ...safePath(process.env.PATH).split(path.delimiter), ...TOOLCHAINS.map((p) => path.join(home, p))].filter((p) => fs.existsSync(p)).map((p) => fs.realpathSync(p)))].filter(within)
}

// Tools such as Vite look for settings in every folder above a project, and give up if one is there but locked.
// So on a Mac, agents work in a private folder outside your home, where there is nothing above to find.
const SHARED_ROOT = '/Users/Shared'
const list = (dir) => { try { return fs.readdirSync(dir).map((name) => path.join(dir, name)) } catch { return [] } }
export function workFolder(otherwise) {
  let root = SYSTEM === 'mac' ? SHARED_ROOT : otherwise
  try { fs.accessSync(root, fs.constants.W_OK) } catch { root = otherwise }
  return fs.mkdtempSync(path.join(root, `.standout-${process.pid}-`)) // only you can open it
}
// Removes what a run left behind if it was cut off, such as when the computer restarted.
export function sweep() {
  for (const dir of [...list(SHARED_ROOT), ...list(os.tmpdir())]) {
    const pid = /^\.?standout-(?:open-|chrome-|cache-|db-)?(\d+)-/.exec(path.basename(dir))?.[1]
    if (!pid) continue
    try { process.kill(+pid, 0) } catch (e) { if (e.code === 'ESRCH') fs.rmSync(dir, { recursive: true, force: true }) }
  }
}
// Everything of yours, other people's and other agents' that work in `copy` has no business reading.
export const lockedAway = (copy) => [fs.realpathSync(os.homedir()), '/Volumes', ...(SYSTEM === 'mac' ? [...list('/Users').filter((p) => p !== SHARED_ROOT), ...list(SHARED_ROOT)] : [])]
  .filter((p, i, all) => all.indexOf(p) === i && !(p.startsWith(`${SHARED_ROOT}/`) && `${copy}/`.startsWith(`${p}/`)))

// Folders like these can also be made later, by another build. As patterns, for a lock that lets a pattern win from everything else:
// every name that differs from this copy's own somewhere.
export function lockedLater(copy) {
  if (SYSTEM !== 'mac') return []
  const start = path.join(SHARED_ROOT, '.standout-'), own = copy.startsWith(start) ? copy.slice(start.length).split('/')[0] : ''
  return own ? [...own].map((c, i) => `${start}${own.slice(0, i)}[!${c}]*/**`) : [`${start}*/**`]
}

// Databases, wherever they are. A password written in the code would open them.
export const DATABASES = [1433, 1521, 3306, 5432, 5984, 6379, 6380, 6543, 7687, 9042, 26257, 27017, 27018, 27019, 33060]
// The ports of everything running on this computer right now, also what other users of it started.
export function inUse() {
  const r = spawnSync('/usr/sbin/netstat', ['-an', '-p', 'tcp'], { encoding: 'utf8' })
  return r.status === 0 ? [...new Set([...r.stdout.matchAll(/^tcp\S*\s+\d+\s+\d+\s+\S*\.(\d+)\s.*LISTEN/gm)].map((m) => +m[1]))] : DATABASES
}

// Runs a command that can only write to one copy and can't read anything else of yours.
// `internet` is a gate (see gate.mjs), the one way out it gets then, or true for all of it. `block` is a port on this computer it may never reach, and `noLocal` means none of them.
// `apart` keeps it away from everything already running on this computer, such as your databases, and from databases elsewhere.
// What it starts itself still works, and so do the ports in `mine`. `also` are more folders it may write to.
export function sandboxed(copy, hidden, command, { localhost = false, internet = false, block, also = [], noLocal = false, apart = false, mine = [], system = SYSTEM } = {}) {
  const real = (p) => fs.realpathSync(p)
  const home = real(os.homedir()), tools = toolsIn(home), open = internet === true
  if (system === 'mac') {
    const q = JSON.stringify
    return ['/usr/bin/sandbox-exec', ['-p', `(version 1)(allow default)
    (deny file-write*)
    (allow file-write* ${[copy, ...also, os.tmpdir()].map((p) => `(subpath ${q(real(p))})`).join(' ')} (subpath "/dev"))
    (deny file-read* ${[...lockedAway(real(copy)), ...hidden].map((p) => `(subpath ${q(p)})`).join(' ')} (regex #"^${SHARED_ROOT}/\\.standout-"))
    (allow file-read-metadata (subpath "/Users") (subpath ${q(home)}))
    (allow file-read* ${[copy, ...also, ...tools].map((p) => `(subpath ${q(real(p))})`).join(' ')})
    ${open ? '' : '(deny network*)'}
    ${localhost && !open ? '(allow network-bind (local ip)) (allow network-inbound (local ip)) (allow network-outbound (remote ip "localhost:*"))' : ''}
    ${block ? `(deny network-outbound (remote ip "localhost:${Number(block)}"))` : ''}
    ${apart ? `(deny network-outbound ${DATABASES.map((p) => `(remote ip "*:${p}")`).join(' ')})
    ${localhost ? '(allow network-outbound (remote ip "localhost:*"))' : ''}
    (deny network-outbound (remote unix-socket) ${[...inUse().filter((p) => !mine.includes(p)), ...(block ? [Number(block)] : [])].map((p) => `(remote ip "localhost:${p}")`).join(' ')})
    ${internet ? `(allow network-outbound ${open ? '(remote unix-socket (path-literal "/private/var/run/mDNSResponder")) ' : ''}(remote unix-socket (subpath ${q(real(os.tmpdir()))})))` : ''}` : ''}
    ${noLocal ? '(deny network-outbound (remote ip "localhost:*"))' : ''}
    ${internet?.port ? `(allow network* (local unix-socket (subpath ${q(real(os.tmpdir()))})))
    (allow network-outbound (remote ip "localhost:${internet.port}"))` : ''}`, ...command]]
  }
  const temp = real(os.tmpdir())
  const hide = [home, ...hidden.filter((p) => !p.startsWith(home + path.sep)), '/run/WSL'].filter((p) => fs.existsSync(p)).map(real) // /run/WSL can start Windows programs
    .flatMap((p) => (fs.statSync(p).isDirectory() ? ['--tmpfs', p] : ['--ro-bind', '/dev/null', p]))
  return ['bwrap', ['--ro-bind', '/', '/', '--dev', '/dev', '--proc', '/proc', ...hide, '--bind', temp, temp,
    ...tools.flatMap((p) => ['--ro-bind', p, p]), '--bind', real(copy), real(copy),
    ...(internet ? [] : ['--unshare-net']), '--unshare-pid', '--unshare-ipc', '--die-with-parent', '--new-session', '--chdir', real(copy), '--', ...command]]
}
