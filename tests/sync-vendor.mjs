// vendor/ の同梱ライブラリを、package.json（package-lock.json）の版にそろえる。
//   node tests/sync-vendor.mjs          … node_modules から vendor/ にコピーし、fx-dashboard.html の integrity を書き換える
//   node tests/sync-vendor.mjs --check  … 書き換えずに確かめる（CI）。ずれていたら終了コード 1
// Dependabot が package.json の版を上げたら、そのブランチで `npm ci` → `npm run vendor` を実行し、
// fx-sw.js の VERSION を上げてコミットする（しないと CI がここで落ちる）。
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const LIBS = [
  { pkg: 'chart.js', src: 'dist/chart.umd.min.js', dest: 'chart.umd.min.js' },
  { pkg: 'chartjs-plugin-zoom', src: 'dist/chartjs-plugin-zoom.min.js', dest: 'chartjs-plugin-zoom.min.js' },
]
const check = process.argv.includes('--check')
const htmlPath = join(root, 'fx-dashboard.html')
let html = readFileSync(htmlPath, 'utf8')
const errors = []

for (const lib of LIBS) {
  const modDir = join(root, 'node_modules', lib.pkg)
  if (!existsSync(modDir)) {
    errors.push(`${lib.pkg} が node_modules にない（npm ci を実行する）`)
    continue
  }
  const { version } = JSON.parse(readFileSync(join(modDir, 'package.json'), 'utf8'))
  const want = readFileSync(join(modDir, lib.src))
  const destPath = join(root, 'vendor', lib.dest)
  const have = existsSync(destPath) ? readFileSync(destPath) : null
  const sri = 'sha384-' + createHash('sha384').update(want).digest('base64')
  const tag = new RegExp(`(src="vendor/${lib.dest.replace(/\./g, '\\.')}" integrity=")([^"]*)(")`)
  const m = html.match(tag)
  if (!m) {
    errors.push(`fx-dashboard.html に vendor/${lib.dest} の script タグ（integrity 付き）がない`)
    continue
  }
  if (check) {
    if (!have || !have.equals(want)) errors.push(`vendor/${lib.dest} が ${lib.pkg} ${version} の配布物と違う`)
    if (m[2] !== sri) errors.push(`vendor/${lib.dest} の integrity が ${lib.pkg} ${version} と合わない`)
  } else {
    if (!have || !have.equals(want)) writeFileSync(destPath, want)
    html = html.replace(tag, `$1${sri}$3`)
    console.log(`${lib.pkg} ${version} → vendor/${lib.dest}`)
  }
}

// LIBS にないファイルが vendor/ に残っていないか（使わなくなったライブラリの消し忘れ）
const extra = readdirSync(join(root, 'vendor')).filter(f => !LIBS.some(l => l.dest === f))
if (extra.length) errors.push(`vendor/ に LIBS にないファイルがある: ${extra.join(', ')}`)

if (!check) writeFileSync(htmlPath, html)
if (errors.length) {
  console.error(errors.map(e => '× ' + e).join('\n'))
  if (check) console.error('→ npm ci のあと npm run vendor を実行し、fx-sw.js の VERSION を上げる')
  process.exit(1)
}
if (check) console.log('vendor/: package-lock.json の版と一致')
