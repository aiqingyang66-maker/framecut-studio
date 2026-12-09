import {copyFile} from 'node:fs/promises'
import { build } from 'esbuild'

await build({
  entryPoints: { index: 'src/main/index.ts', preload: 'src/main/preload.ts' },
  bundle: true,
  format: 'cjs',
  platform: 'node',
  target: 'node22',
  packages: 'external',
  outdir: 'build/main',
  outExtension: { '.js': '.cjs' },
})

await copyFile('workers/offline.py','build/main/offline.py')
