#!/usr/bin/env node
// Serves the production build the way Netlify does: files from dist/, response headers from
// dist/_headers, Netlify's default revalidating Cache-Control, and a real 404 for anything missing
// (the app has no client-side routes, so there is no SPA fallback).
//   node scripts/preview-dist.mjs [--port 4180]
import { createServer } from 'node:http'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { extname, join, normalize, resolve, sep } from 'node:path'

const root = resolve('dist')
const port = Number(process.argv[process.argv.indexOf('--port') + 1]) || 4180
if (!existsSync(join(root, 'index.html'))) { console.error('dist/index.html not found. Run: npm run build'); process.exit(1) }

const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.ttf': 'font/ttf', '.woff': 'font/woff', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8' }

// _headers: an unindented line starts a path rule; indented "Name: value" lines belong to it.
const rules = []
if (existsSync(join(root, '_headers'))) for (const line of readFileSync(join(root, '_headers'), 'utf8').split(/\r?\n/)) {
  if (!line.trim() || line.trim().startsWith('#')) continue
  if (!/^\s/.test(line)) rules.push({ path: line.trim(), headers: [] })
  else { const at = line.indexOf(':'); rules.at(-1)?.headers.push([line.slice(0, at).trim(), line.slice(at + 1).trim()]) }
}
const matches = (pattern, path) => pattern.endsWith('*') ? path.startsWith(pattern.slice(0, -1)) : path === pattern

createServer((request, response) => {
  let path
  try { path = decodeURIComponent(new URL(request.url ?? '/', 'http://localhost').pathname) } catch { response.writeHead(400); response.end('Bad request'); return }
  const file = normalize(join(root, path.endsWith('/') ? `${path}index.html` : path))
  const found = (file === root || file.startsWith(root + sep)) && existsSync(file) && statSync(file).isFile() && !file.endsWith(`${sep}_headers`)
  response.setHeader('Cache-Control', 'public, max-age=0, must-revalidate')
  for (const rule of rules) if (matches(rule.path, path)) for (const [name, value] of rule.headers) response.setHeader(name, value)
  if (!found) { response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); response.end('Not found'); return }
  response.writeHead(200, { 'Content-Type': types[extname(file)] ?? 'application/octet-stream' })
  response.end(request.method === 'HEAD' ? undefined : readFileSync(file))
}).listen(port, '127.0.0.1', () => console.log(`Serving dist/ with Netlify headers at http://127.0.0.1:${port}`))
