import net from 'node:net'

export const freePort = () => new Promise((ok, no) => { const s = net.createServer().once('error', no).listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)) }) })
