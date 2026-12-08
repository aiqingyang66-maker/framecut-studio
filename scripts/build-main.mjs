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
