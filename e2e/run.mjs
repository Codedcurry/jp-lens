// Runs the browser tests against a production build served by `vite preview`.
// Usage: npm run e2e [-- name-filter]     (needs Chrome or Edge; set CHROME_PATH if it isn't found)
import { spawn } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { sleep, startBrowser } from './lib.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..')
const port = 4180
const appUrl = `http://localhost:${port}/`
const filter = process.argv[2] ?? ''

const preview = spawn(process.execPath, [join(root, 'node_modules/vite/bin/vite.js'), 'preview', '--port', String(port), '--strictPort', '--bypass-lock'], { cwd: root, stdio: ['ignore', 'pipe', 'inherit'] })
preview.stdout.resume()
let up = false
for (let i = 0; i < 150 && !up; i++) {
  try {
    up = (await fetch(appUrl)).ok
  } catch {
    await sleep(200)
  }
}
if (!up) {
  console.error('Preview server did not start (did `npm run build` run?)')
  process.exit(1)
}

const files = readdirSync(join(here, 'tests')).filter((f) => f.endsWith('.test.mjs') && f.includes(filter)).sort()
const summary = []
for (const file of files) {
  console.log(`\n▶ ${file}`)
  const { default: test } = await import(pathToFileURL(join(here, 'tests', file)).href)
  const t = await startBrowser({ outDir: join(here, 'output', file.replace('.test.mjs', '')) })
  const page = (name) => pathToFileURL(join(here, 'pages', name)).href
  try {
    await test({ ...t, appUrl, page })
  } catch (err) {
    t.check('test ran to completion', false, err.stack?.split('\n').slice(0, 3).join(' | '))
  } finally {
    t.close()
  }
  const passed = t.results.filter((r) => r.ok).length
  summary.push({ file, passed, total: t.results.length })
}

preview.kill()

console.log('\nSummary')
let failed = 0
for (const { file, passed, total } of summary) {
  console.log(`  ${passed === total ? '✓' : '✗'} ${file}: ${passed}/${total}`)
  if (passed !== total) failed++
}
console.log(`\nScreenshots are in e2e/output/`)
process.exit(failed ? 1 : 0)
