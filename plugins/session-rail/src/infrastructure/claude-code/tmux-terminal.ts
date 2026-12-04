import type { EngineInterface } from "claude-code"
import { VIEWER_CHOICE, VIEWER_FRAME, ViewerChoice, viewerSignal, type ViewerFrame } from "./left-viewer.ts"

type TmuxPane = { socket: string; serverPid: string; id: string }
type PaneGeometry = { window: string; columns: number; zoomed: boolean; left: number; top: number }
type Host = {
  env: Pick<EngineInterface["env"], "get">
  process: Pick<EngineInterface["process"], "run">
}

const TIMEOUT_MS = 2500
const MIN_CLAUDE_DOCK_COLUMNS = 110
const TMUX_DIVIDER_COLUMNS = 1
const GEOMETRY_FORMAT = "#{pid} #{window_id} #{pane_id} #{pane_width} #{window_zoomed_flag} #{pane_left} #{pane_top}"
const CLEAR_PREVIEW = "\x1b[2J\x1b[H"
export const LEFT_PANE_COLUMNS = 30
export const LEFT_PANE_MIN_COLUMNS = MIN_CLAUDE_DOCK_COLUMNS + TMUX_DIVIDER_COLUMNS + LEFT_PANE_COLUMNS

export type LeftSnapshotPane = { owner: TmuxPane; id: string; viewerWindow?: string }
type LeftSnapshotResult =
  | { kind: "shown"; pane: LeftSnapshotPane }
  | { kind: "unavailable"; pane?: LeftSnapshotPane }
  | { kind: "too-narrow" | "zoomed" | "cancelled" }
type LeftSnapshotRequest = {
  cwd: string
  text: string
  previous: LeftSnapshotPane | null
  interactive?: { program: readonly [string, string]; frame: ViewerFrame }
  isCurrent(): Promise<boolean>
}

const TmuxPane = {
  fromEnvironment(tmux: string | undefined, pane: string | undefined): TmuxPane | null {
    const match = /^(\/[^\0]*),([1-9]\d*),\d+$/.exec(tmux ?? "")
    if (!match || !pane || !/^%\d+$/.test(pane)) {
      return null
    }
    return { socket: match[1], serverPid: match[2], id: pane }
  },
  equals(left: TmuxPane, right: TmuxPane): boolean {
    return left.socket === right.socket && left.serverPid === right.serverPid && left.id === right.id
  },
  geometry(pane: TmuxPane, output: string): PaneGeometry | null {
    const match = /^(\d+) (@\d+) (%\d+) (\d+) ([01]) (\d+) (\d+)$/.exec(output.trim())
    if (!match || match[1] !== pane.serverPid || match[3] !== pane.id) {
      return null
    }
    const columns = Number(match[4])
    const left = Number(match[6])
    const top = Number(match[7])
    if (![columns, left, top].every(Number.isSafeInteger) || columns < 1) {
      return null
    }
    return { window: match[2], columns, zoomed: match[5] === "1", left, top }
  },
}

const LeftSnapshotPane = {
  fromSplit(owner: TmuxPane, output: string): LeftSnapshotPane | null {
    const id = output.trim()
    return /^%\d+$/.test(id) && id !== owner.id ? { owner, id } : null
  },
  belongsTo(previous: LeftSnapshotPane, pane: TmuxPane): boolean {
    return TmuxPane.equals(previous.owner, pane) && /^%\d+$/.test(previous.id) && previous.id !== pane.id
  },
}

function isImmediatelyLeft(preview: PaneGeometry, origin: PaneGeometry): boolean {
  return preview.window === origin.window && preview.top === origin.top && preview.left + preview.columns + TMUX_DIVIDER_COLUMNS === origin.left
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

  async function readGeometry(pane: TmuxPane): Promise<PaneGeometry | null> {
    const result = await $.process.run(
      ["tmux", "-S", pane.socket, "display-message", "-p", "-t", pane.id, GEOMETRY_FORMAT],
      { timeoutMs: TIMEOUT_MS },
    )
    if (result.exitCode !== 0 || result.isStdoutTruncated) {
      return null
    }
    return TmuxPane.geometry(pane, result.stdout)
  }

  async function leftGeometry(owner: TmuxPane, geometry: PaneGeometry, pane: LeftSnapshotPane): Promise<boolean> {
    if (!LeftSnapshotPane.belongsTo(pane, owner)) {
      return false
    }
    const left = await readGeometry({ ...owner, id: pane.id })
    return left !== null && isImmediatelyLeft(left, geometry)
  }

  async function writeFrame(pane: LeftSnapshotPane, frame: ViewerFrame): Promise<boolean> {
    const result = await $.process.run([
      "tmux", "-S", pane.owner.socket, "set-option", "-p", "-t", pane.id, VIEWER_FRAME, JSON.stringify(frame),
      ";", "wait-for", "-S", viewerSignal(pane.id),
    ], { timeoutMs: TIMEOUT_MS })
    return result.exitCode === 0
  }

  async function showFrame(pane: LeftSnapshotPane, window: string, frame: ViewerFrame): Promise<LeftSnapshotResult> {
    const viewer = { ...pane, viewerWindow: window }
    const written = await writeFrame(viewer, frame).catch(() => false)
    return written ? { kind: "shown", pane: viewer } : { kind: "unavailable", pane: viewer }
  }

  async function canUpdateViewer(pane: LeftSnapshotPane): Promise<boolean> {
    const origin = await readPane()
    if (!origin || !pane.viewerWindow) {
      return false
    }
    const geometry = await readGeometry(origin)
    return !!geometry && !geometry.zoomed && geometry.window === pane.viewerWindow && await leftGeometry(origin, geometry, pane)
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
    async openLeftSnapshot({ cwd, text, previous, interactive, isCurrent }: LeftSnapshotRequest): Promise<LeftSnapshotResult> {
      if (!cwd.startsWith("/") || cwd.includes("\0")) {
        return { kind: "unavailable" }
      }
      try {
        const pane = await readPane()
        if (!pane) {
          return { kind: "unavailable" }
        }
        const geometry = await readGeometry(pane)
        if (!geometry) {
          return { kind: "unavailable" }
        }
        if (geometry.zoomed) {
          return { kind: "zoomed" }
        }
        if (previous && await leftGeometry(pane, geometry, previous)) {
          if (!(await isCurrent())) {
            return { kind: "cancelled" }
          }
          if (previous.viewerWindow) {
            const frame = interactive?.frame ?? { revision: 0, selectable: [], lines: text.split("\r\n") }
            return await showFrame(previous, geometry.window, frame)
          }
          if (interactive) {
            // -k を付けず、空ペインに利用者がシェルを起動していたら上書きしない。
            const start = await $.process.run(
              ["tmux", "-S", pane.socket, "respawn-pane", "-t", previous.id, "--", ...interactive.program],
              { cwd, timeoutMs: TIMEOUT_MS },
            )
            if (start.exitCode !== 0) {
              return { kind: "unavailable" }
            }
            if (!(await isCurrent())) {
              return { kind: "shown", pane: { ...previous, viewerWindow: geometry.window } }
            }
            return await showFrame(previous, geometry.window, interactive.frame)
          }
          // -I は空ペイン専用。シェルを開いたペインや会話の入力欄には送らない。
          const result = await $.process.run(
            ["tmux", "-S", pane.socket, "display-message", "-I", "-t", previous.id],
            { cwd, stdin: CLEAR_PREVIEW + text, timeoutMs: TIMEOUT_MS },
          )
          return result.exitCode === 0 ? { kind: "shown", pane: previous } : { kind: "unavailable" }
        }
        if (geometry.columns < LEFT_PANE_MIN_COLUMNS) {
          return { kind: "too-narrow" }
        }
        if (!(await isCurrent())) {
          return { kind: "cancelled" }
        }
        const format = ["-P", "-F", "#{pane_id}", "-l", String(LEFT_PANE_COLUMNS), "-t", pane.id]
        const args = interactive ? [...format, "--", ...interactive.program] : ["-I", ...format]
        const result = await $.process.run(
          ["tmux", "-S", pane.socket, "split-window", "-h", "-b", "-d", ...args],
          { cwd, stdin: interactive ? undefined : text, timeoutMs: TIMEOUT_MS },
        )
        const created = result.exitCode === 0 && !result.isStdoutTruncated ? LeftSnapshotPane.fromSplit(pane, result.stdout) : null
        if (!created) {
          return { kind: "unavailable" }
        }
        if (!interactive) {
          return { kind: "shown", pane: created }
        }
        if (!(await isCurrent())) {
          return { kind: "shown", pane: { ...created, viewerWindow: geometry.window } }
        }
        return await showFrame(created, geometry.window, interactive.frame)
      } catch {
        return { kind: "unavailable" }
      }
    },
    async readViewerChoice(pane: LeftSnapshotPane): Promise<{ choice: ViewerChoice | null } | null> {
      try {
        if (!pane.viewerWindow) {
          return null
        }
        const result = await $.process.run(
          ["tmux", "-S", pane.owner.socket, "display-message", "-p", "-t", pane.id, "#{pid} #{window_id} #{pane_id} #{pane_dead}|#{" + VIEWER_CHOICE + "}"],
          { timeoutMs: TIMEOUT_MS },
        )
        const prefix = pane.owner.serverPid + " " + pane.viewerWindow + " " + pane.id + " 0|"
        if (result.exitCode !== 0 || result.isStdoutTruncated || !result.stdout.startsWith(prefix)) {
          return null
        }
        return { choice: ViewerChoice.fromOption(result.stdout.slice(prefix.length).trim()) }
      } catch {
        return null
      }
    },
    async updateViewer(pane: LeftSnapshotPane, frame: ViewerFrame, isCurrent: () => Promise<boolean>): Promise<boolean> {
      try {
        return await canUpdateViewer(pane) && await isCurrent() && await writeFrame(pane, frame)
      } catch {
        return false
      }
    },
    async copyViewerPath(pane: LeftSnapshotPane, path: string, isCurrent: () => Promise<boolean>): Promise<boolean> {
      try {
        if (!path || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(path) || !(await canUpdateViewer(pane)) || !(await isCurrent())) {
          return false
        }
        const result = await $.process.run(
          ["tmux", "-S", pane.owner.socket, "load-buffer", "-w", "-"],
          { stdin: path, timeoutMs: TIMEOUT_MS },
        )
        return result.exitCode === 0
      } catch {
        return false
      }
    },
  }
}
