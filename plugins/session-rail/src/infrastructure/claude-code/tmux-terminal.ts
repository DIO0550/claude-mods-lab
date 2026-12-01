import type { EngineInterface } from "claude-code"

type TmuxPane = { socket: string; id: string }
type Host = {
  env: Pick<EngineInterface["env"], "get">
  process: Pick<EngineInterface["process"], "run">
}

const TIMEOUT_MS = 2500
const MIN_CLAUDE_DOCK_COLUMNS = 110
const TMUX_DIVIDER_COLUMNS = 1
export const CHANGE_PANE_COLUMNS = 30
export const CHANGE_PANE_MIN_COLUMNS = MIN_CLAUDE_DOCK_COLUMNS + TMUX_DIVIDER_COLUMNS + CHANGE_PANE_COLUMNS

type ChangePaneResult = "opened" | "too-narrow" | "zoomed" | "unavailable" | "cancelled"
type ChangePaneRequest = {
  cwd: string
  text: string
  isCurrent(): Promise<boolean>
}

const TmuxPane = {
  fromEnvironment(tmux: string | undefined, pane: string | undefined): TmuxPane | null {
    const socket = /^(\/[^\0]*),[1-9]\d*,\d+$/.exec(tmux ?? "")?.[1]
    if (!socket || !pane || !/^%\d+$/.test(pane)) {
      return null
    }
    return { socket, id: pane }
  },
  geometry(pane: TmuxPane, output: string): { columns: number; zoomed: boolean } | null {
    const match = /^(%\d+) (\d+) ([01])$/.exec(output.trim())
    const columns = Number(match?.[2])
    if (match?.[1] !== pane.id || !Number.isSafeInteger(columns) || columns < 1) {
      return null
    }
    return { columns, zoomed: match[3] === "1" }
  },
}

function startDirectory(cwd: string): string | null {
  if (!cwd.startsWith("/") || cwd.includes("\0")) {
    return null
  }
  // -c は tmux の書式として展開される。末尾もコマンド区切りとして扱わせない。
  const directory = cwd.endsWith("/") ? `${cwd}.` : `${cwd}/.`
  // スタイルの開始に見える #[ は、tmux が展開後の文字列にそのまま残す。
  return directory.replace(/#+\[|#/g, (part) => part === "#" ? "##" : part)
}

export function createTmuxTerminal($: Host) {
  async function readPane(): Promise<TmuxPane | null> {
    const [tmux, pane] = await Promise.all([$.env.get("TMUX"), $.env.get("TMUX_PANE")])
    return TmuxPane.fromEnvironment(tmux, pane)
  }

  return {
    async available(): Promise<boolean> {
      try {
        const pane = await readPane()
        if (!pane) {
          return false
        }
        const result = await $.process.run(
          ["tmux", "-S", pane.socket, "display-message", "-p", "-t", pane.id, "#{pane_id}"],
          { timeoutMs: TIMEOUT_MS },
        )
        return result.exitCode === 0 && !result.isStdoutTruncated && result.stdout.trim() === pane.id
      } catch {
        return false
      }
    },
    async open(cwd: string): Promise<boolean> {
      const directory = startDirectory(cwd)
      if (!directory) {
        return false
      }
      try {
        const pane = await readPane()
        if (!pane) {
          return false
        }
        const result = await $.process.run(
          ["tmux", "-S", pane.socket, "split-window", "-v", "-d", "-t", pane.id, "-c", directory],
          { cwd, timeoutMs: TIMEOUT_MS },
        )
        return result.exitCode === 0
      } catch {
        return false
      }
    },
    async openChangeSnapshot({ cwd, text, isCurrent }: ChangePaneRequest): Promise<ChangePaneResult> {
      if (!cwd.startsWith("/") || cwd.includes("\0")) {
        return "unavailable"
      }
      try {
        const pane = await readPane()
        if (!pane) {
          return "unavailable"
        }
        const geometryResult = await $.process.run(
          ["tmux", "-S", pane.socket, "display-message", "-p", "-t", pane.id, "#{pane_id} #{pane_width} #{window_zoomed_flag}"],
          { timeoutMs: TIMEOUT_MS },
        )
        if (geometryResult.exitCode !== 0 || geometryResult.isStdoutTruncated) {
          return "unavailable"
        }
        const geometry = TmuxPane.geometry(pane, geometryResult.stdout)
        if (!geometry) {
          return "unavailable"
        }
        if (geometry.zoomed) {
          return "zoomed"
        }
        if (geometry.columns < CHANGE_PANE_MIN_COLUMNS) {
          return "too-narrow"
        }
        if (!(await isCurrent())) {
          return "cancelled"
        }
        const result = await $.process.run(
          ["tmux", "-S", pane.socket, "split-window", "-h", "-b", "-d", "-I", "-l", String(CHANGE_PANE_COLUMNS), "-t", pane.id],
          { cwd, stdin: text, timeoutMs: TIMEOUT_MS },
        )
        return result.exitCode === 0 ? "opened" : "unavailable"
      } catch {
        return "unavailable"
      }
    },
  }
}
