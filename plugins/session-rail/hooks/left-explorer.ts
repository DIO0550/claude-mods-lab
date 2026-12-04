import type { EngineInterface } from "claude-code"
import {
  ExplorerAction, ExplorerLocation, readExplorerDetail, reloadExplorerList, type ExplorerDetail, type ExplorerFileView,
} from "../src/application/read-left-explorer/explorer-navigation.ts"
import { readScope } from "../src/application/read-rail-summary/read-rail-summary.ts"
import { SessionScope } from "../src/domain/session-summary.ts"
import type { FileIndex } from "../src/domain/worktree-files/file-index.ts"
import { WorktreePath } from "../src/domain/worktree-files/worktree-files.ts"
import type { ViewerFrame } from "../src/infrastructure/claude-code/left-viewer.ts"
import { createSummarySources } from "../src/infrastructure/claude-code/summary-sources.ts"
import { LEFT_PANE_COLUMNS, createTmuxTerminal, type LeftSnapshotPane } from "../src/infrastructure/claude-code/tmux-terminal.ts"
import { createWorktreeFileSources } from "../src/infrastructure/claude-code/worktree-file-sources.ts"
import { readFileDiff, readFileIndex } from "../src/infrastructure/git/read-explorer-git.ts"
import type { RunGit } from "../src/infrastructure/git/read-worktree.ts"
import { presentInteractiveExplorer, type ExplorerRow } from "../src/presentation/left-snapshot/interactive-explorer.ts"

type Prepared = { location: ExplorerLocation; rows: readonly ExplorerRow[]; frame: ViewerFrame }
type Active = Prepared & { pane: LeftSnapshotPane; scope: SessionScope; lastSequence: number; agentGeneration: number }
type DetailState = { detail: ExplorerDetail; scope: SessionScope; fileView: ExplorerFileView }

function git($: Pick<EngineInterface, "process">): RunGit {
  return (args, cwd) => $.process.run(["git", "--no-optional-locks", ...args], { cwd, timeoutMs: 2500 })
}

export function createLeftExplorerInteraction() {
  let revision = 0
  let anchor = 0
  let agentGeneration = 0
  let active: Active | null = null
  let index: { root: string; scope: SessionScope; value: FileIndex | null } | null = null
  let right: DetailState | null = null
  let detailVersion = 0
  let reading = false

  function prepare(location: ExplorerLocation, previous?: Prepared, preferred?: ExplorerAction): Prepared {
    const rows = presentInteractiveExplorer(location, LEFT_PANE_COLUMNS)
    const choices = rows.flatMap(({ action }, row) => action ? [{ action, row }] : [])
    // 一覧の行番号が動いても、同じ項目にカーソルを残すためのペイン内だけの ID。
    const anchors = choices.map(({ action }) => {
      if (previous) {
        const oldIndex = previous.frame.selectable.findIndex((row) => {
          const candidate = previous.rows[row]?.action
          return candidate !== undefined && ExplorerAction.equals(action, candidate)
        })
        return previous.frame.anchors?.[oldIndex] ?? ++anchor
      }
      return ++anchor
    })
    const preferredRow = preferred ? choices.find(({ action }) => ExplorerAction.equals(preferred, action))?.row : undefined
    const query = location.list.kind === "search" ? location.list.query : undefined
    return {
      location, rows,
      frame: {
        revision: ++revision,
        lines: rows.map(({ text }) => text),
        selectable: choices.map(({ row }) => row), anchors, query,
        selected: preferredRow,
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
    index = null
    clearDetail($)
  }

  function activate(pane: LeftSnapshotPane, scope: SessionScope, prepared: Prepared): void {
    active = { ...prepared, pane, scope, lastSequence: 0, agentGeneration }
    index = null
  }

  function noteAgentChange(): void {
    agentGeneration += 1
  }

  async function selectFileView(
    $: EngineInterface,
    detail: ExplorerDetail,
    kind: ExplorerFileView["kind"],
    canRead: () => boolean,
  ): Promise<void> {
    if (!right || right.detail !== detail || detail.kind !== "file" || !canRead()) {
      return
    }
    if (right.fileView.kind === kind) {
      return
    }
    if (kind === "body") {
      right = { ...right, fileView: { kind } }
      $.ui.invalidate("ui.render")
      return
    }
    const pending: DetailState = { ...right, fileView: { kind, value: "loading" } }
    right = pending
    $.ui.invalidate("ui.render")
    const sources = createSummarySources($)
    const files = createWorktreeFileSources($)
    const stillVisible = () => right === pending
    const diff = await (async () => {
      const scope = await readScope(sources)
      if (!scope.cwd || !stillVisible() || !SessionScope.equals(scope, pending.scope) || await files.worktreeRoot(scope.cwd) !== detail.root || !stillVisible()) {
        return null
      }
      return readFileDiff(git($), detail.root, detail.path, () => files.preview(detail.root, detail.path).catch(() => null))
    })().catch(() => null)
    if (!stillVisible()) {
      return
    }
    const scope = await readScope(sources)
    if (!stillVisible()) {
      return
    }
    if (!SessionScope.equals(scope, pending.scope)) {
      clearDetail($)
      return
    }
    right = { ...pending, fileView: { kind, value: diff ?? "unavailable" } }
    $.ui.invalidate("ui.render")
  }

  async function poll($: EngineInterface, canRead: () => boolean): Promise<void> {
    const viewed = active
    if (!viewed || reading || !canRead()) {
      return
    }
    reading = true
    try {
      await readInteraction($, viewed, canRead)
    } finally {
      reading = false
    }
  }

  async function readInteraction($: EngineInterface, viewed: Active, canRead: () => boolean): Promise<void> {
    const current = () => active === viewed && canRead()
    const terminal = createTmuxTerminal($)
    const result = await terminal.readViewerChoice(viewed.pane)
    if (!current()) {
      return
    }
    if (!result) {
      active = null
      index = null
      return
    }

    const sources = createSummarySources($)
    const files = createWorktreeFileSources($)
    const { cwd } = viewed.scope
    if (!cwd) {
      return
    }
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
    const currentRoot = async () => {
      const root = await files.worktreeRoot(cwd).catch(() => null)
      return root === viewed.location.root && await currentScope()
    }
    const publish = async (location: ExplorerLocation, preferred?: ExplorerAction, automatic = false) => {
      const prepared = prepare(location, viewed, preferred)
      if (await terminal.updateViewer(viewed.pane, prepared.frame, currentScope) && current()) {
        active = { ...viewed, ...prepared }
        return true
      }
      if (current() && !automatic) {
        $.ui.toast("左の探索一覧を更新できませんでした。")
      }
      return false
    }

    const { choice } = result
    if (!choice || choice.revision !== viewed.frame.revision || choice.sequence <= viewed.lastSequence) {
      if (viewed.agentGeneration === agentGeneration || viewed.location.list.kind !== "folder") {
        return
      }
      viewed.agentGeneration = agentGeneration
      if (!(await currentScope())) {
        return
      }
      const agents = await sources.subagents().catch(() => null)
      if (!agents || !(await currentScope())) {
        return
      }
      // ステータスによる並べ替えでカーソルを飛ばさず、新しいエージェントは末尾に足す。
      const latest = new Map(agents.map((agent) => [agent.id, agent]))
      const ordered = (viewed.location.agents ?? []).map((agent) => {
        const next = latest.get(agent.id) ?? agent
        latest.delete(agent.id)
        return next
      })
      const updated = [...ordered, ...latest.values()]
      const location = { ...viewed.location, agents: updated }
      const visible = right
      if (await publish(location, undefined, true) && visible?.detail.kind === "agent" && right === visible) {
        const agentId = visible.detail.agent.id
        const found = agents.find(({ id }) => id === agentId)
        if (found) {
          right = { ...visible, detail: { kind: "agent", agent: found } }
          $.ui.invalidate("ui.render")
        }
      }
      return
    }
    viewed.lastSequence = choice.sequence
    if (!(await currentScope())) {
      return
    }
    const action = choice.row === undefined ? undefined : viewed.rows[choice.row]?.action
    const { location } = viewed
    const { root, list } = location
    if (choice.kind === "copy") {
      if (action?.kind !== "file" || !root || !WorktreePath.isRelative(action.path)) {
        return
      }
      const copied = await terminal.copyViewerPath(viewed.pane, action.path, currentRoot)
      if (current()) {
        $.ui.toast(copied ? "tmux に相対パスをコピーしました。" : "相対パスをコピーできませんでした。")
      }
      return
    }
    if (choice.kind === "browse") {
      if (list.kind === "search") {
        const next = ExplorerLocation.leaveSearch(location)
        await publish(ExplorerLocation.keepSelection(next, list.from.action), list.from.action)
      }
      return
    }
    if (choice.kind === "search") {
      if (!(await currentRoot())) {
        return
      }
      if (root && (!index || index.root !== root || !SessionScope.equals(index.scope, viewed.scope))) {
        const value = await readFileIndex(git($), root).catch(() => null)
        if (!(await currentRoot())) {
          return
        }
        index = { root, scope: viewed.scope, value }
      }
      await publish(ExplorerLocation.search(location, choice.query, index?.value ?? null, action))
      return
    }
    if (choice.kind === "refresh") {
      if (!(await currentRoot())) {
        return
      }
      const base = ExplorerLocation.leaveSearch(location)
      const currentGeneration = agentGeneration
      const [loaded, value] = await Promise.all([
        reloadExplorerList(base, root, sources, files).catch(() => null),
        list.kind === "search" && root ? readFileIndex(git($), root).catch(() => null) : null,
      ])
      if (!(await currentRoot())) {
        return
      }
      if (!loaded) {
        $.ui.toast("左の探索一覧を更新できませんでした。")
        return
      }
      index = root && list.kind === "search" ? { root, scope: viewed.scope, value } : null
      viewed.agentGeneration = currentGeneration
      let next = loaded
      if (list.kind === "search") {
        next = ExplorerLocation.search(ExplorerLocation.keepSelection(loaded, list.from.action), list.query, value, list.from.action)
        next = { ...next, entriesOffset: location.entriesOffset }
      }
      await publish(ExplorerLocation.keepSelection(next, action), action)
      return
    }
    if (!action) {
      return
    }
    if (action.kind === "folder" || action.kind === "page") {
      const next = await ExplorerLocation.move(location, action, cwd, files).catch(() => null)
      if (!(await currentScope())) {
        return
      }
      if (!next) {
        $.ui.toast("フォルダを取得できませんでした。")
        return
      }
      await publish(next)
      return
    }
    const version = detailVersion
    const detail = await readExplorerDetail(location, action, cwd, sources, files).catch(() => null)
    if (!(await currentScope()) || version !== detailVersion) {
      return
    }
    if (!detail) {
      $.ui.toast("選んだ項目の詳細を取得できませんでした。")
      return
    }
    right = { detail, scope: viewed.scope, fileView: { kind: "body" } }
    if (list.kind === "changes" && detail.kind === "file") {
      void selectFileView($, detail, "diff", canRead).catch(() => {})
      return
    }
    $.ui.invalidate("ui.render")
  }

  function detail(scope?: SessionScope): DetailState | null {
    if (!right || (scope && !SessionScope.equals(right.scope, scope))) {
      return null
    }
    return right
  }

  return { prepare, activate, stop, poll, detail, clearDetail, selectFileView, noteAgentChange }
}
