import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { SYSTEM, copyFolder, folderWindows, missing, safePath, sandboxed, tooWide, toolsIn } from '../system.mjs'

test('each system says what it needs, and plain Windows points to WSL2', () => {
  assert.equal(missing('mac'), null)
  assert.match(missing('windows'), /WSL2/)
  assert.equal(missing('linux', () => true), null)
  assert.match(missing('linux', (name) => name !== 'bwrap'), /needs bubblewrap to/)
  assert.match(missing('wsl', () => false), /apt install bubblewrap socat/)
})

test('Windows programs are left out inside WSL', () => {
  assert.equal(safePath('/usr/bin:/mnt/c/Windows:/home/me/bin:/mnt/c', 'wsl'), '/usr/bin:/home/me/bin')
  assert.equal(safePath('/usr/bin:/mnt/c/tools', 'linux'), '/usr/bin:/mnt/c/tools')
})

test('folder windows start in the right place', () => {
  assert.equal(folderWindows('/Users/me', 'mac')[0][1].at(-1), '/Users/me')
  assert.deepEqual(folderWindows('/home/me', 'linux').map(([c]) => c), ['zenity', 'kdialog'])
  const [command, args] = folderWindows('/home/me', 'wsl')[0]
  assert.equal(command, 'powershell.exe')
  assert.match(Buffer.from(args.at(-1), 'base64').toString('utf16le'), /FolderBrowserDialog/)
})

test('folders that hold more than one project are refused', () => {
  const home = '/home/me'
  for (const f of ['/', '/home', '/home/me', '/mnt', '/mnt/c', '/mnt/c/Users', '/mnt/c/Users/Me']) assert.equal(tooWide(f, home), 'home', f)
  for (const f of ['/home/me/Desktop', '/mnt/c/Users/Me/Documents']) assert.equal(tooWide(f, home), 'shared', f)
  for (const f of ['/home/me/app', '/mnt/c/Users/Me/Documents/app', '/mnt/c/code', '/home/me/code/Desktop']) assert.equal(tooWide(f, home), null, f)
})

test('the sandbox only lets a command write to its copy', { skip: !!missing() && missing() }, () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.homedir(), '.standout-test-')))
  try {
    const copy = path.join(root, 'copy'), secret = path.join(root, 'secret'), other = path.join(root, 'other.txt')
    fs.mkdirSync(copy); fs.mkdirSync(secret); fs.writeFileSync(path.join(secret, 'key'), 'hidden')
    const sh = (script) => { const [c, a] = sandboxed(copy, [secret], ['sh', '-c', script]); return spawnSync(c, a, { cwd: copy, encoding: 'utf8' }) }
    assert.equal(sh('echo hi > in.txt').status, 0)
    assert.equal(fs.readFileSync(path.join(copy, 'in.txt'), 'utf8'), 'hi\n')
    assert.notEqual(sh(`echo hi > '${other}'`).status, 0)
    assert.equal(fs.existsSync(other), false)
    assert.doesNotMatch(sh(`cat '${secret}/key'`).stdout, /hidden/)
    fs.writeFileSync(other, 'mine'); assert.doesNotMatch(sh(`cat '${other}'`).stdout, /mine/) // nor read the rest of your home folder
    fs.rmSync(other)
    assert.notEqual(sh(`node -e "require('net').connect(80,'1.1.1.1').on('connect',()=>process.exit(0)).on('error',()=>process.exit(1))"`).status, 0)
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('copying a folder keeps links as links', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'standout-copy-'))
  fs.mkdirSync(path.join(root, 'a')); fs.writeFileSync(path.join(root, 'a/x'), '1'); fs.symlinkSync('x', path.join(root, 'a/link'))
  copyFolder(path.join(root, 'a'), path.join(root, 'b'))
  assert.equal(fs.readlinkSync(path.join(root, 'b/link')), 'x')
  fs.rmSync(root, { recursive: true })
  assert.ok(SYSTEM)
})

test('tools in your home folder can be read, but not certificates kept next to them', () => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'home-')))
  for (const d of ['.dotnet/sdk', '.dotnet/corefx/cryptography', '.pyenv']) fs.mkdirSync(path.join(home, d), { recursive: true })
  assert.deepEqual(toolsIn(home).map((p) => path.relative(home, p)).sort(), ['.dotnet/sdk', '.pyenv'])
  fs.rmSync(home, { recursive: true })
})
