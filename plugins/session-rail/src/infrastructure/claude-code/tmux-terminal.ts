import type { EngineInterface } from "claude-code"

type TmuxPane = { socket: string; id: string }
type Host = {
  env: Pick<EngineInterface["env"], "get">
  process: Pick<EngineInterface["process"], "run">
}

const TIMEOUT_MS = 2500

const TmuxPane = {
  fromEnvironment(tmux: string | undefined, pane: string | undefined): TmuxPane | null {
    const socket = /^(\/[^\0]*),[1-9]\d*,\d+$/.exec(tmux ?? "")?.[1]
    if (!socket || !pane || !/^%\d+$/.test(pane)) {
      return null
    }
    return { socket, id: pane }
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
  }
}
