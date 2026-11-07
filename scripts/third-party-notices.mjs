#!/usr/bin/env node
// Writes dist/THIRD-PARTY-NOTICES.txt after `vite build`: every production package in package-lock.json
// (everything that can be bundled into the site) with its version, license, source and license text.
// Type-only packages are skipped because they never reach the browser.
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

if (!existsSync('dist')) { console.error('dist/ not found. Run vite build first.'); process.exit(1) }
const lock = JSON.parse(readFileSync('package-lock.json', 'utf8'))
const packages = Object.entries(lock.packages)
  .filter(([path, info]) => path.startsWith('node_modules/') && !info.dev && !info.devOptional && !path.includes('node_modules/@types/'))
  .map(([path, info]) => {
    const manifest = JSON.parse(readFileSync(join(path, 'package.json'), 'utf8'))
    const repository = (typeof manifest.repository === 'string' ? manifest.repository : manifest.repository?.url)
      ?.replace(/^git\+/, '').replace(/^(git|ssh):\/\/(git@)?/, 'https://').replace(/^git@github\.com:/, 'https://github.com/').replace(/^github:/, '').replace(/^(?![a-z]+:)([\w.-]+\/[\w.-]+)$/i, 'https://github.com/$1').replace(/\.git$/, '')
    const files = readdirSync(path).filter(file => /^(licen[cs]e|notice|copying)/i.test(file)).sort()
    return { name: manifest.name, version: info.version, license: info.license ?? manifest.license ?? 'see package', source: repository ?? manifest.homepage ?? `https://www.npmjs.com/package/${manifest.name}`, texts: files.map(file => readFileSync(join(path, file), 'utf8').trim()) }
  })
  .sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version))

const rule = '-'.repeat(78)
const sections = packages.map(item => [rule, `${item.name} ${item.version}`, `License: ${item.license}`, `Source: ${item.source}`, '', ...(item.texts.length ? item.texts : [`No license file is included in the package. The ${item.license} license applies; see the source above.`])].join('\n'))
const header = [
  'SchemaGrid third-party notices',
  '',
  'SchemaGrid is MIT licensed. The published site includes the third-party software listed below,',
  'each under its own license. elkjs (Eclipse Public License 2.0) is used unmodified; its source code',
  'is available from the elkjs source address listed below.',
  '',
  `${packages.length} packages.`,
].join('\n')
writeFileSync(join('dist', 'THIRD-PARTY-NOTICES.txt'), `${header}\n\n${sections.join('\n\n')}\n`)
console.log(`dist/THIRD-PARTY-NOTICES.txt: ${packages.length} packages`)
