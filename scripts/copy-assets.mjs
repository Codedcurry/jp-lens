// Copies kuromoji's prebuilt browser bundle and its dictionary into public/,
// so the app can load them as static files (the npm source build needs Node's
// `path` module, which browsers don't have).
import { cpSync, mkdirSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const kuromoji = join(root, 'node_modules', 'kuromoji')
const publicDir = join(root, 'public')

if (!existsSync(kuromoji)) {
  console.error('kuromoji is not installed; run npm install first.')
  process.exit(1)
}

// Some servers (including Vite's) send .gz files with "Content-Encoding: gzip", so the
// browser has already unpacked them by the time kuromoji tries to. Patch the loader to
// only gunzip data that still starts with the gzip signature (1f 8b).
const original = 'var gz = new zlib.Zlib.Gunzip(new Uint8Array(arraybuffer));\n        var typed_array = gz.decompress();'
const patched =
  'var bytes = new Uint8Array(arraybuffer);\n' +
  '        var typed_array = bytes[0] === 0x1f && bytes[1] === 0x8b ? new zlib.Zlib.Gunzip(bytes).decompress() : bytes;'
const source = readFileSync(join(kuromoji, 'build', 'kuromoji.js'), 'utf8').replace(/\r\n/g, '\n')
if (!source.includes(original)) {
  console.error('kuromoji.js has changed; update the gzip patch in scripts/copy-assets.mjs.')
  process.exit(1)
}
mkdirSync(join(publicDir, 'vendor'), { recursive: true })
writeFileSync(join(publicDir, 'vendor', 'kuromoji.js'), source.replace(original, patched))
cpSync(join(kuromoji, 'dict'), join(publicDir, 'dict'), { recursive: true })
console.log('Copied kuromoji bundle and dictionary into public/.')
