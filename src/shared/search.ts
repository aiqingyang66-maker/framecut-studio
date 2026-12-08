import type { Asset, Transcript } from './project'
import type { Catalog } from './asset-records'

export function searchAssets(assets: Asset[], text: string, catalog?: Catalog) {
  const normalize = (value: string) => value.normalize('NFKC').toLowerCase()
  const query = normalize(text.trim())
  const results: { asset: Asset; match?: Transcript }[] = []
  for (const asset of assets) {
    if (!query) {
      results.push({ asset })
      continue
    }
    const match = asset.transcript.find((cue) => normalize(cue.text).includes(query))
    const record = asset.record
    const fields = [asset.name, record?.notes ?? '', ...(record?.scenes.map((scene) => scene.text) ?? [])]
    for (const person of catalog?.people ?? []) {
      if (record?.people.includes(person.id)) fields.push(person.name)
    }
    const program = catalog?.programs.find((item) => item.id === record?.program)
    if (program) fields.push(program.name)
    if (match || fields.some((field) => normalize(field).includes(query))) results.push({ asset, match })
  }
  return results
}
