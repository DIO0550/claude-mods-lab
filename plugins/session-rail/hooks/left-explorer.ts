import type { EngineInterface } from "claude-code"
import { ExplorerLocation, readExplorerDetail, type ExplorerDetail } from "../src/application/read-left-explorer/explorer-navigation.ts"
import { readScope } from "../src/application/read-rail-summary/read-rail-summary.ts"
import { SessionScope } from "../src/domain/session-summary.ts"
import type { ViewerFrame } from "../src/infrastructure/claude-code/left-viewer.ts"
import { createSummarySources } from "../src/infrastructure/claude-code/summary-sources.ts"
import { LEFT_PANE_COLUMNS, createTmuxTerminal, type LeftSnapshotPane } from "../src/infrastructure/claude-code/tmux-terminal.ts"
import { createWorktreeFileSources } from "../src/infrastructure/claude-code/worktree-file-sources.ts"
import { presentInteractiveExplorer, type ExplorerRow } from "../src/presentation/left-snapshot/interactive-explorer.ts"

type Prepared = { location: ExplorerLocation; rows: readonly ExplorerRow[]; frame: ViewerFrame }
type Active = Prepared & { pane: LeftSnapshotPane; scope: SessionScope; lastSequence: number }

export function createLeftExplorerInteraction() {
  let revision = 0
  let active: Active | null = null
  let right: { detail: ExplorerDetail; scope: SessionScope } | null = null
  let detailVersion = 0
  let reading = false

  function prepare(location: ExplorerLocation): Prepared {
    const rows = presentInteractiveExplorer(location, LEFT_PANE_COLUMNS)
    return {
      location, rows,
      frame: {
        revision: ++revision,
        lines: rows.map(({ text }) => text),
        selectable: rows.flatMap(({ action }, index) => action ? [index] : []),
      },
    }
  }

  function clearDetail($: Pick<EngineInterface, "ui">): void {
    detailVersion += 1
    const wasVisible = right !== null
    right = null
    if (wasVisible) {
      $.ui.invalidate("ui.render")
    }
  }

  function stop($: Pick<EngineInterface, "ui">): void {
    active = null
    clearDetail($)
  }

  function activate(pane: LeftSnapshotPane, scope: SessionScope, prepared: Prepared): void {
    active = { ...prepared, pane, scope, lastSequence: 0 }
  }

  async function poll($: EngineInterface, canRead: () => boolean): Promise<void> {
    const viewed = active
    if (!viewed || reading || !canRead()) {
      return
    }
    reading = true
    try {
      const current = () => active === viewed && canRead()
      const terminal = createTmuxTerminal($)
      const result = await terminal.readViewerChoice(viewed.pane)
      if (!current()) {
        return
      }
      if (!result) {
        active = null
        return
      }
      const { choice } = result
      if (!choice || choice.revision !== viewed.frame.revision || choice.sequence <= viewed.lastSequence) {
        return
      }
      const action = viewed.rows[choice.row]?.action
      if (!action) {
        return
      }
      viewed.lastSequence = choice.sequence

      const version = detailVersion
      const sources = createSummarySources($)
      const files = createWorktreeFileSources($)
      const cwd = viewed.scope.cwd
      const currentScope = async () => {
        if (!current()) {
          return false
        }
        const actual = await readScope(sources)
        if (!current()) {
          return false
        }
        if (!SessionScope.equals(viewed.scope, actual)) {
          stop($)
          return false
        }
        return true
      }
      if (!cwd || !(await currentScope())) {
        return
      }
      if (action.kind === "folder" || action.kind === "page") {
        const next = await ExplorerLocation.move(viewed.location, action, cwd, files).catch(() => null)
        if (!(await currentScope())) {
          return
        }
        if (!next) {
          $.ui.toast("フォルダを取得できませんでした。")
          return
        }
        const prepared = prepare(next)
        if (await terminal.updateViewer(viewed.pane, prepared.frame, currentScope) && current()) {
          activate(viewed.pane, viewed.scope, prepared)
        } else if (current()) {
          $.ui.toast("左の探索一覧を更新できませんでした。")
        }
        return
      }

      const detail = await readExplorerDetail(viewed.location, action, cwd, sources, files).catch(() => null)
      if (!(await currentScope()) || version !== detailVersion) {
        return
      }
      if (!detail) {
        $.ui.toast("選んだ項目の詳細を取得できませんでした。")
        return
      }
      right = { detail, scope: viewed.scope }
      $.ui.invalidate("ui.render")
    } finally {
      reading = false
    }
  }

  function detail(scope?: SessionScope): ExplorerDetail | null {
    if (!right || (scope && !SessionScope.equals(right.scope, scope))) {
      return null
    }
    return right.detail
  }

  return { prepare, activate, stop, poll, detail, clearDetail }
}
