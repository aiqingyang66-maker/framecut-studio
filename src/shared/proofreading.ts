import { timelineCaptionSources, transcriptSchema, type Project } from './project'
import type { ReviewIssue, ReviewResult } from './review'

type CueSource = ReturnType<typeof timelineCaptionSources>[number]

export function parseProofreadingReference(reference: string) {
  const corrections = new Map<string, string>()
  const names = new Set<string>()
  for (const [index, row] of reference.split(/\r?\n/).entries()) {
    const line = row.trim()
    if (!line) continue
    const parts = line.split(/→|=>/).map((part) => part.trim())
    if (parts.length === 1) {
      names.add(line)
      continue
    }
    const [before, after] = parts
    if (parts.length !== 2 || !before || !after || before === after ||
        (corrections.has(before) && corrections.get(before) !== after)) {
      throw new Error(`参考第 ${index + 1} 行格式错误或有冲突。请使用「误写 → 正写」。`)
    }
    corrections.set(before, after)
    names.add(after)
  }
  return { names: [...names], corrections }
}

export function proofreadingCues(project: Project) {
  const seen = new Set<string>()
  return timelineCaptionSources(project).sort((a, b) => a.start - b.start).filter(({ assetId, cueIndex }) => {
    const key = `${assetId}:${cueIndex}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

export function subtitleSuggestion(cue: CueSource, replacement: string, reason: string): ReviewIssue | undefined {
  const parsed = transcriptSchema.shape.text.safeParse(replacement)
  if (!parsed.success || parsed.data === cue.text) return
  return {
    time: cue.start, clipId: cue.clipId, category: '字幕',
    text: `${reason}：「${cue.text}」→「${parsed.data}」`,
    action: {
      name: 'edit_caption_text', label: '应用到素材字幕',
      input: { assetId: cue.assetId, cueIndex: cue.cueIndex, expected: cue.text, text: parsed.data },
    },
  }
}

export function reviewApprovedNames(project: Project): ReviewResult {
  const { corrections } = parseProofreadingReference(project.proofreadingReference ?? '')
  if (!corrections.size) {
    return { issues: [], message: '本地校对需要至少一条「误写 → 正写」。单独列出的正确名称也可供主模型参考。' }
  }
  // Match once from left to right, preferring the more specific match at each position.
  const aliases = [...corrections.keys()].sort((a, b) => b.length - a.length)
  const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const pattern = new RegExp(aliases.map(literal).join('|'), 'g')
  const cues = proofreadingCues(project)
  const issues: ReviewIssue[] = []
  let tooLong = 0
  for (const cue of cues) {
    const replacement = cue.text.replace(pattern, (match) => corrections.get(match)!)
    if (replacement === cue.text) continue
    const issue = subtitleSuggestion(cue, replacement, '参考写法')
    if (issue) issues.push(issue)
    else tooLong++
  }
  return {
    issues,
    message: `已按 ${corrections.size} 条参考写法核对 ${cues.length} 条素材字幕。${tooLong ? `${tooLong} 条替换会超出字幕长度限制。` : ''}`,
  }
}
