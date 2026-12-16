import type { FilePreview } from "./worktree-files.ts"

type Input = { text: string; truncated: boolean }
export type DiffPart = { lines: readonly string[]; truncated: boolean }
export type FileDiff =
  | { kind: "tracked"; staged: DiffPart; unstaged: DiffPart }
  | { kind: "untracked"; content: DiffPart | null }

const LINE_LIMIT = 40
const TEXT_LIMIT = 8192

function part({ text, truncated }: Input): DiffPart {
  if (!text) {
    return { lines: [], truncated }
  }
  const lines = text.slice(0, TEXT_LIMIT).replace(/(?:\r\n|\n|\r)$/, "").split(/\r\n|\n|\r/)
  return {
    lines: lines.slice(0, LINE_LIMIT),
    truncated: truncated || text.length > TEXT_LIMIT || lines.length > LINE_LIMIT,
  }
}

export const FileDiff = {
  tracked(staged: Input, unstaged: Input): FileDiff {
    return { kind: "tracked", staged: part(staged), unstaged: part(unstaged) }
  },
  untracked(preview: FilePreview | null): FileDiff {
    if (!preview || preview.kind === "not-text") {
      return { kind: "untracked", content: null }
    }
    return { kind: "untracked", content: { lines: preview.lines.map((line) => "+" + line), truncated: preview.truncated } }
  },
}
