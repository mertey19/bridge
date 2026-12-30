import { build } from 'esbuild'
import fs from 'node:fs'
const root = 'apps/desktop/'
await build({
  entryPoints: [root + 'src/app.tsx'],
  bundle: true,
  outdir: root + 'dist',
  target: 'es2022',
  minify: true,
  legalComments: 'external',
  define: { 'process.env.NODE_ENV': '"production"' },
})
for (const f of ['index.html', 'bridge.svg']) fs.copyFileSync(root + 'src/' + f, root + 'dist/' + f)
