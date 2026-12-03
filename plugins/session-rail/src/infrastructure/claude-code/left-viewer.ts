import type { EngineInterface } from "claude-code"

export type ViewerFrame = { revision: number; lines: readonly string[]; selectable: readonly number[] }
export type ViewerChoice = { revision: number; row: number; sequence: number }

export const VIEWER_FRAME = "@claude-mods-rail-frame"
export const VIEWER_CHOICE = "@claude-mods-rail-choice"

export const ViewerChoice = {
  fromOption(option: string): ViewerChoice | null {
    const match = /^(\d{1,15}):(\d{1,3}):(\d{1,15})$/.exec(option)
    if (!match) {
      return null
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
