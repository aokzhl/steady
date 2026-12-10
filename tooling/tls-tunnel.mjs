// Terminates local TLS in front of a plain TCP service: node tls-tunnel.mjs key cert target-port
import { readFileSync } from 'node:fs'
import { connect } from 'node:net'
import { createServer } from 'node:tls'

const [key, cert, port] = process.argv.slice(2)
const server = createServer({ key: readFileSync(key), cert: readFileSync(cert) }, (client) => {
  const upstream = connect(Number(port), '127.0.0.1')
  client.pipe(upstream).pipe(client)
  client.on('error', () => upstream.destroy())
  upstream.on('error', () => client.destroy())
})
server.listen(0, '127.0.0.1', () => console.log(`https://127.0.0.1:${server.address().port}`))
