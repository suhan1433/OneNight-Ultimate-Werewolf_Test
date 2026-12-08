import { createServer } from 'node:http'
import { fileURLToPath } from 'node:url'
import next from 'next'
import { attachRealtime } from './realtime'

const dev = process.argv.includes('--dev')
const hostname = process.env.HOST ?? '0.0.0.0'
const port = Number(process.env.PORT ?? 3012)
const basePath = process.env.NEXT_PUBLIC_CHAMBER_BASE_PATH || ''
const app = next({ dev, hostname, port, dir: fileURLToPath(new URL('../../web', import.meta.url)) })
await app.prepare()

const handle = app.getRequestHandler()
const server = createServer((request, response) => {
  if (request.url === `${basePath}/healthz`) {
    response.writeHead(200, { 'content-type': 'application/json' })
    response.end('{"ok":true}')
    return
  }
  void handle(request, response).catch(error => {
    console.error(error)
    if (!response.headersSent) response.statusCode = 500
    response.end()
  })
})
const dataDir = process.env.CHAMBER_DATA_DIR || fileURLToPath(new URL('../../../.data/chamber/', import.meta.url))
attachRealtime(server, { path: `${basePath}/socket.io`, dataDir })
server.listen(port, hostname, () => console.log(`Midnight Chamber · http://localhost:${port}`))
