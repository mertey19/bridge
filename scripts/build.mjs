import { build } from 'esbuild'
import fs from 'node:fs'
const root = 'apps/desktop/'
await build({
  entryPoints: ['apps/web/phone-client.js'],
  bundle: true,
  outfile: root + 'dist/phone.js',
  minify: true,
  target: 'safari15',
})
fs.copyFileSync(root + 'src-tauri/icons/icon.png', root + 'dist/phone.png')
await build({
  entryPoints: [root + 'src/app.tsx'],
  bundle: true,
  external: ['*.woff2'],
  outdir: root + 'dist',
  target: 'es2022',
  minify: true,
  legalComments: 'external',
  define: { 'process.env.NODE_ENV': '"production"' },
})
for (const range of ['latin', 'latin-ext']) {
  fs.copyFileSync(
    'node_modules/@fontsource-variable/inter/files/inter-' + range + '-wght-normal.woff2',
    root + 'dist/' + range + '.woff2',
  )
}
for (const asset of ['index.html', 'bridge.svg'])
  fs.copyFileSync(root + 'src/' + asset, root + 'dist/' + asset)
