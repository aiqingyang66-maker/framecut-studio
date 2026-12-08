import { build } from 'esbuild'
import { copyFile } from 'node:fs/promises'

await build({
  entryPoints: { index: 'src/main/index.ts', preload: 'src/main/preload.ts', 'sensevoice-worker': 'src/main/sensevoice-worker.ts' },
  bundle: true,
  format: 'cjs',
  platform: 'node',
  target: 'node22',
  packages: 'external',
  outdir: 'build/main',
  outExtension: { '.js': '.cjs' },
})
await copyFile('src/main/clap-worker.mjs', 'build/main/clap-worker.mjs')
