// The network link of one device to the stand: node device-link.mjs key cert origin...
// Forwards a local port to each HTTPS origin and prints the local origins in the same order.
// Signals switch the link for every origin at once:
//   SIGUSR1  offline: connections are reset, as without a network;
//   SIGUSR2  online: connections reach the stand again;
//   SIGHUP   closed session: sso and Focus answer 401 to every request, as once sso has
//            closed the device session and its access token has expired.
// Another device keeps using the stand origins directly.
import { readFileSync } from 'node:fs'
import { createServer as createHttpsServer } from 'node:https'
import { connect, createServer } from 'node:net'

const [key, cert, ...origins] = process.argv.slice(2)
let mode = 'online'
const open = new Set()

const closedSession = createHttpsServer(
  { key: readFileSync(key), cert: readFileSync(cert) },
  (request, response) => {
    request.resume()
    response
      .writeHead(401, { 'content-type': 'application/json' })
      .end('{"detail":"Missing or invalid access token"}')
  },
)
await new Promise((resolve) => closedSession.listen(0, '127.0.0.1', resolve))

function link(target) {
  const server = createServer((client) => {
    if (mode === 'offline') return client.resetAndDestroy()
    const port = mode === 'online' ? target : closedSession.address().port
    const upstream = connect(port, '127.0.0.1')
    const pair = { client, upstream }
    open.add(pair)
    client.pipe(upstream).pipe(client)
    const close = () => {
      open.delete(pair)
      client.destroy()
      upstream.destroy()
    }
    client.on('error', close).on('close', close)
    upstream.on('error', close).on('close', close)
  })
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)))
}

function switchTo(next) {
  mode = next
  // Streams opened before the switch must not outlive it, as a dropped network would end them.
  for (const { client, upstream } of open) {
    client.resetAndDestroy()
    upstream.destroy()
  }
  open.clear()
  console.error('device link: ' + next)
}
process.on('SIGUSR1', () => switchTo('offline'))
process.on('SIGUSR2', () => switchTo('online'))
process.on('SIGHUP', () => switchTo('closed-session'))

for (const origin of origins) {
  const url = new URL(origin)
  const server = await link(Number(url.port))
  console.log(`https://127.0.0.1:${server.address().port}${url.pathname.replace(/\/$/, '')}`)
}
