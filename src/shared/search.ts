import type { Asset, Transcript } from './project'

export function searchAssets(assets: Asset[], text: string) {
  const normalize = (value: string) => value.normalize('NFKC').toLowerCase()
  const query = normalize(text.trim())
  const results: { asset: Asset; match?: Transcript }[] = []
  for (const asset of assets) {
    if (!query) {
      results.push({ asset })
      continue
    }
    const match = asset.transcript.find((cue) => normalize(cue.text).includes(query))
    if (match || normalize(asset.name).includes(query)) results.push({ asset, match })
  }
  return results
}
