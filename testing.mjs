// Runs a project's own tests, whatever it is written in.
import { DATABASES } from './system.mjs'

// Package managers and compilers get a cache of their own, because your home folder is locked while they run.
// Go and Rust can't do anything without theirs, so agents get these too. Go's files are read-only unless told otherwise, and then
// nobody can clean them up. It only takes packages from its package site, and never another Go.
export const buildCaches = (dir) => ({ GOPATH: `${dir}/go`, GOCACHE: `${dir}/go-build`, GOFLAGS: '-modcacherw', GOPROXY: 'https://proxy.golang.org', GOTOOLCHAIN: 'local', CARGO_HOME: `${dir}/cargo` })
export const caches = (dir) => ({
  ...buildCaches(dir),
  npm_config_cache: `${dir}/npm`, PIP_CACHE_DIR: `${dir}/pip`, UV_CACHE_DIR: `${dir}/uv`, PYTHONDONTWRITEBYTECODE: '1', PIP_DISABLE_PIP_VERSION_CHECK: '1',
  BUNDLE_PATH: `${dir}/bundle`, GEM_HOME: `${dir}/gems`, COMPOSER_HOME: `${dir}/composer`,
  GRADLE_USER_HOME: `${dir}/gradle`, MAVEN_ARGS: `-Dmaven.repo.local=${dir}/maven`, DOTNET_CLI_HOME: `${dir}/dotnet`, NUGET_PACKAGES: `${dir}/nuget`, DOTNET_NOLOGO: '1', XDG_CACHE_HOME: `${dir}/cache`,
})

const NAMES = { python: 'Python', python3: 'Python', pytest: 'pytest', go: 'Go', cargo: 'Rust', ruby: 'Ruby', bundle: 'Bundler', php: 'PHP', composer: 'Composer', java: 'Java', mvn: 'Maven', gradle: 'Gradle', dotnet: '.NET', swift: 'Swift', mix: 'Elixir', deno: 'Deno', bun: 'Bun', uv: 'uv', poetry: 'Poetry' }
const missingTool = (text) => /(?:^|\n)[^\n]*?([\w.+-]+): (?:command )?not found/.exec(text)?.[1] ?? /(?:command not found: |env: )([\w.+-]+)/.exec(text)?.[1]

// Whether something failed only because it couldn't reach a database or another program, which checks are kept away from.
export function keptFrom(text) {
  const lines = text.split('\n').filter((l) => /(EPERM|ECONNREFUSED|operation not permitted|connection refused)/i.test(l) && /connect|dial|port\b|:\d{4,5}\b|\.sock/i.test(l))
  const data = (l) => /\.s\.PGSQL|mysql|postgres|mongo|redis/i.test(l) || (l.match(/\d{4,5}/g) ?? []).some((p) => DATABASES.includes(+p))
  return lines.some(data) ? 'a database' : lines.some((l) => /EPERM|not permitted/i.test(l)) ? 'another program that runs on this computer' : null
}

const OFFLINE = /no such host|could ?n[o’']t resolve|could not resolve|getaddrinfo|\bENOTFOUND\b|EAI_AGAIN|network is unreachable|name resolution|dial tcp|failed to (download|fetch)|could not transfer artifact|unable to load the service index/i
const NOT_THERE = /no required module provides|missing go\.sum entry|no matching package named|can't find crate|could not find .+ in (locally installed|any of the sources)|GemNotFound|vendor\/autoload\.php|NETSDK1004|\bNU1101\b|package \S+ does not exist|unchecked dependencies|no such module '/i
// Whether something failed because packages couldn't be downloaded, or aren't there when nothing may be.
export const withoutPackages = (text, online) => OFFLINE.test(text) || (!online && NOT_THERE.test(text))
export const NEEDS_PACKAGES = 'they need packages that aren’t installed yet'
// What failed because a package isn't there, by name where that's known. Null if it didn't. A part of the project itself that can't be found is a real failure.
function lacking(text, files) {
  const own = (name) => /^[./]/.test(name) || files.some((f) => [name.split('.')[0], `${name.split('.')[0]}.py`].includes(f.replace(/^src\//, '').split('/')[0]))
  const names = [...text.matchAll(/(?:No module named|Cannot find (?:module|package)|cannot load such file --) ?['"]?([^\s'"]+)/gi)].map((m) => m[1])
  const missing = [...new Set(names.filter((n) => !own(n)).map((n) => n.replace(/[.,:;]+$/, '')))]
  return OFFLINE.test(text) || NOT_THERE.test(text) || missing.length ? missing : null
}

// What a finished test command means. `ready` is false if what it needs wasn't installed first. `files` are the project's own.
export function readTests(r, ready = true, online = true, files = []) {
  const text = `${r.out}\n${r.err}`, testOutput = text.trim().slice(-1500)
  const unchecked = (why) => ({ test: 'unchecked', testWhy: why })
  const packages = () => ({ ...unchecked(online ? 'the packages they need couldn’t be installed' : NEEDS_PACKAGES), testOutput, ...(!online && { packages: lacking(text, files) ?? [] }) })
  if (r.timedOut) return unchecked('they took too long')
  if (r.code === 127) { const tool = missingTool(text); if (!ready && (!tool || tool === 'pytest')) return packages(); return unchecked(tool ? `${NAMES[tool] ?? tool} isn’t installed` : 'something they need isn’t installed') }
  if (/unable to locate a java runtime/i.test(text)) return unchecked('Java isn’t installed')
  if (/no such module 'XCTest'/.test(text)) return unchecked('Xcode isn’t installed')
  if (ready && /No module named '?pytest'?/.test(text)) return unchecked('pytest isn’t installed')
  if (/no tests? (found|ran|to run|collected|files?)|\bran 0 tests|\b0 tests? (ran|executed)/i.test(text) && !/[1-9]\d* (passed|failed)|\bran [1-9]/i.test(text) && !/^(ok|FAIL)\s+\S/m.test(text)) return { test: 'no tests' } // Go names every package without tests, even when others ran
  if (r.ok) return { test: 'passed' }
  const needs = keptFrom(text)
  if (needs) return { ...unchecked(`they need ${needs}`), testOutput } // judges still see it, because other tests may have failed too
  if (!ready && lacking(text, files)) return packages()
  if (!online && OFFLINE.test(text)) return packages()
  return { test: 'failed', testOutput }
}

export const looksTested = (files) => files.some((f) => /(^|[/_.-])(tests?|specs?)([/_.-]|$)|tests?\.\w+$/i.test(f))

export const testsSchema = { type: 'object', additionalProperties: false, required: ['setup', 'test'], properties: { setup: { type: 'string' }, test: { type: 'string' } } }
export const testsRules = `- test: the one shell command that runs all of the project's own tests from its top folder, in whatever language it is, judged from its own files, such as "python3 -m pytest" for .py files, "ruby -Itest test/test_x.rb" for .rb files, "go test ./...", "cargo test" or "swift test --disable-sandbox". Empty if it has no tests, if you can't tell, or if package.json has a test script, because that is run anyway.
- setup: the shell command that first installs what those tests need, inside this folder only. Empty if nothing is needed. For Python use a virtual environment, such as "python3 -m venv .venv && .venv/bin/pip install -q -r requirements.txt pytest", and then run the tests with it. Never use sudo, and never install anything for the whole computer.`
export const testsPrompt = (project) => `Work out how this project's own tests are run. Don't use any tools.

${project}

Reply with:
${testsRules}`

export const readHow = (answer) => {
  const line = (s) => (typeof s === 'string' && s.length < 500 && !/\bsudo\b/.test(s) ? s.trim() : '')
  return { setup: line(answer?.setup), test: line(answer?.test) }
}
