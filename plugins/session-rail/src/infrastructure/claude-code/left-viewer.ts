import type { EngineInterface } from "claude-code"

export type ViewerFrame = {
  revision: number
  lines: readonly string[]
  selectable: readonly number[]
  anchors?: readonly number[]
  selected?: number
  query?: string
}
type Envelope = { revision: number; sequence: number }
type RowChoice = Envelope & { kind?: undefined; row: number }
export type ViewerChoice = RowChoice | (Envelope & (
  | { kind: "search"; query: string; row?: number }
  | { kind: "refresh" | "browse"; row?: number }
  | { kind: "copy"; row: number }
))

export const VIEWER_FRAME = "@claude-mods-rail-frame"
export const VIEWER_CHOICE = "@claude-mods-rail-choice"

function validNumber(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= min && value <= max
}

function readShortcut(option: string): ViewerChoice | null {
  if (!option.startsWith("{") || option.length > 1024) {
    return null
  }
  try {
    const { kind, revision, sequence, row, query } = JSON.parse(option)
    if (!validNumber(revision, 1, Number.MAX_SAFE_INTEGER) || !validNumber(sequence, 1, Number.MAX_SAFE_INTEGER)) {
      return null
    }
    if (row !== undefined && !validNumber(row, 0, 63)) {
      return null
    }
    const position = { revision, sequence, row }
    if (kind === "search" && typeof query === "string" && query.length <= 120 && !/[\p{C}\p{Zl}\p{Zp}]/u.test(query)) {
      return { ...position, kind, query }
    }
    if (kind === "refresh" || kind === "browse") {
      return { ...position, kind }
    }
    if (kind === "copy" && row !== undefined) {
      return { revision, sequence, kind, row }
    }
  } catch {
    return null
  }
  return null
}

export const ViewerChoice = {
  fromOption(option: string): ViewerChoice | null {
    const match = /^(\d{1,15}):(\d{1,3}):(\d{1,15})$/.exec(option)
    if (!match) {
      return readShortcut(option)
    }
    const [revision, row, sequence] = match.slice(1).map(Number)
    return revision && sequence ? { revision, row, sequence } : null
  },
}

export function viewerSignal(pane: string): string {
  return "claude-mods-rail-" + pane.slice(1)
}

function isAbsolute(path: string | undefined): path is string {
  return !!path && path.startsWith("/") && !/[\p{Cc}\p{Cf}]/u.test(path)
}

export async function readViewerProgram($: Pick<EngineInterface, "process">, cwd: string): Promise<readonly [string, string] | null> {
  try {
    const { CLAUDE_PLUGIN_ROOT: root } = await $.process.hookEnv()
    if (!isAbsolute(root)) {
      return null
    }
    const script = root.replace(/\/$/, "") + "/src/infrastructure/tmux-explorer/explorer.mjs"
    const result = await $.process.run(["node", script, "--probe"], { cwd, timeoutMs: 2500 })
    if (result.exitCode !== 0 || result.isStdoutTruncated) {
      return null
    }
    const node = result.stdout.replace(/\r?\n$/, "")
    return isAbsolute(node) && !node.endsWith(";") ? [node, script] : null
  } catch {
    return null
  }
}
