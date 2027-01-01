// The only way out for anything a build runs: installs, tests and the finished app. It lets package sites through, a few that
// nearly every page uses, and the ones you allowed for this project. It writes down which others were asked for, so you can be asked.
import http from 'node:http'
import net from 'node:net'

const PACKAGES = ['registry.npmjs.org', 'registry.yarnpkg.com', 'pypi.org', 'files.pythonhosted.org', 'rubygems.org', 'index.rubygems.org', 'api.nuget.org', 'proxy.golang.org', 'sum.golang.org', 'index.crates.io', 'static.crates.io', 'crates.io']
const EVERYDAY = ['fonts.googleapis.com', 'fonts.gstatic.com', 'cdn.jsdelivr.net', 'unpkg.com', 'cdnjs.cloudflare.com', 'cdn.tailwindcss.com', 'esm.sh', 'images.unsplash.com', 'picsum.photos', 'fastly.picsum.photos', 'placehold.co']
// Tools count their users. That stays blocked, and it's nothing to bother you with.
const COUNTING = /telemetry|analytics|googletagmanager|sentry|segment\.(io|com)|posthog|vitals|bugsnag|datadog|crash|applicationinsights|\bstats?\b/i
const LOCAL = /^(localhost|127\..*|0\.0\.0\.0|\[?::1?\]?)$/i

export const packageSites = (allowed = []) => [...PACKAGES, ...allowed]
const appSites = (allowed = []) => [...EVERYDAY, ...allowed]

// A version that came out today is where harmful code is found first, so package tools take the one before it.
const DAY = 86_400_000
export const settled = () => { const day = new Date(Date.now() - DAY).toISOString(); return { npm_config_min_release_age: '1', PIP_UPLOADED_PRIOR_TO: day, UV_EXCLUDE_NEWER: day, CARGO_REGISTRY_GLOBAL_MIN_PUBLISH_AGE: '1 day' } }

// `fine` are new packages you want anyway. Tools can't make an exception for just those, so then only our own check looks at the age.
export async function openGate(allowed = [], fine = []) {
  const may = new Set([...packageSites(allowed), ...appSites(allowed)]), refused = new Map() // site -> what was going on: 'install', 'test' or 'app'
  let doing = 'install'
  const refuse = (host) => { if (!LOCAL.test(host) && !COUNTING.test(host)) refused.set(host, (refused.get(host) ?? new Set()).add(doing)) }
  const server = http.createServer((ask, answer) => { // without encryption
    let url
    try { url = new URL(ask.url) } catch { return answer.writeHead(400).end() }
    if (url.protocol !== 'http:' || !may.has(url.hostname) || url.port) { refuse(url.hostname); return answer.writeHead(403).end() }
    const on = http.request(url, { method: ask.method, headers: ask.headers }, (from) => { answer.writeHead(from.statusCode, from.headers); from.pipe(answer) })
    on.on('error', () => answer.headersSent ? answer.destroy() : answer.writeHead(502).end())
    ask.pipe(on)
  })
  server.on('connect', (ask, to, head) => {
    const [, host, port] = /^\[?(.+?)\]?:(\d+)$/.exec(ask.url) ?? []
    to.on('error', () => {})
    if (port !== '443' || !may.has(host)) { if (host) refuse(host); return to.end('HTTP/1.1 403 Forbidden\r\n\r\n') }
    const from = net.connect(443, host, () => { to.write('HTTP/1.1 200 OK\r\n\r\n'); from.write(head); from.pipe(to).pipe(from) })
    from.on('error', () => to.destroy())
    to.on('close', () => from.destroy())
  })
  await new Promise((ok, no) => server.once('error', no).listen(0, '127.0.0.1', ok))
  server.unref()
  const { port } = server.address(), way = `http://127.0.0.1:${port}`, near = 'localhost,127.0.0.1,::1'
  return {
    port, sites: appSites(allowed), refuse,
    during: (what) => { doing = what },
    refusedDuring: (...what) => [...refused].filter(([, when]) => what.some((w) => when.has(w))).map(([host]) => host),
    env: () => ({ HTTP_PROXY: way, HTTPS_PROXY: way, http_proxy: way, https_proxy: way, NO_PROXY: near, no_proxy: near, NODE_USE_ENV_PROXY: '1', DOTNET_SYSTEM_NET_DISABLEIPV6: '1', DOTNET_CLI_TELEMETRY_OPTOUT: '1', NEXT_TELEMETRY_DISABLED: '1', ...(!fine.length && settled()) }),
    close: () => { server.close(); server.closeAllConnections() },
  }
}
