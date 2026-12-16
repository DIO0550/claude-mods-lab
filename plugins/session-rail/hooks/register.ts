import type { EngineInterface, On } from "claude-code"
import type { FileFolderSelection, FileTabAction } from "../src/application/file-tab-state/file-tab-state.ts"
import { readFolderContents } from "../src/application/file-tab-state/folder-contents.ts"
import { createRailSummaryState, type RailEvent, type RailTab } from "../src/application/rail-summary-state/rail-summary-state.ts"
import { ExplorerLocation, readExplorerChanges } from "../src/application/read-left-explorer/explorer-navigation.ts"
import { readLeftExplorer } from "../src/application/read-left-explorer/read-left-explorer.ts"
import { readScope, type SummarySources } from "../src/application/read-rail-summary/read-rail-summary.ts"
import type { SideChatAction } from "../src/application/side-chat-state/side-chat-state.ts"
import type { SubagentAction } from "../src/application/subagent-list-state/subagent-list-state.ts"
import { SessionEvent, TurnOrigin } from "../src/domain/session-event.ts"
import { SessionScope } from "../src/domain/session-summary.ts"
import type { SideQuestion } from "../src/domain/side-question.ts"
import { readViewerProgram } from "../src/infrastructure/claude-code/left-viewer.ts"
import { createSummarySources } from "../src/infrastructure/claude-code/summary-sources.ts"
import { LEFT_PANE_COLUMNS, LEFT_PANE_MIN_COLUMNS, createTmuxTerminal, type LeftSnapshotPane } from "../src/infrastructure/claude-code/tmux-terminal.ts"
import { createWorktreeFileSources } from "../src/infrastructure/claude-code/worktree-file-sources.ts"
import { readChangedFileLines } from "../src/infrastructure/git/read-worktree.ts"
import { renderChangeSnapshot } from "../src/presentation/change-snapshot/change-snapshot.ts"
import { renderFolderSnapshot } from "../src/presentation/file-tab/folder-snapshot.ts"
import { renderExplorerSnapshot } from "../src/presentation/left-snapshot/explorer-snapshot.ts"
import { renderRailPane } from "../src/presentation/render-rail-pane.ts"
import { SIDE_CHAT_INPUT_KEY } from "../src/presentation/side-chat/side-chat.ts"
import { renderSubagentSnapshot } from "../src/presentation/subagent-tab/subagent-snapshot.ts"
import { createLeftExplorerInteraction } from "./left-explorer.ts"

const COMMAND = "rail"
const PANE_ID = "claude-mods-lab-session-rail"
const PANE_OPTIONS = { id: PANE_ID, title: "セッション", columns: 42, rows: 7 }
const PANE_CLOSE_ON_ESCAPE = { ...PANE_OPTIONS, closeOnEscape: true } as const

type RailState = ReturnType<typeof createRailSummaryState>
type StaticRequest = { kind: "changes" | "subagents" } | { kind: "folder"; folder: FileFolderSelection }
type LeftSnapshotRequest = StaticRequest | { kind: "explorer" }
type LeftPreview = {
  opening: boolean
  pane: LeftSnapshotPane | null
  interaction: ReturnType<typeof createLeftExplorerInteraction>
  viewerClock: boolean
  program?: readonly [string, string]
}

const LEFT_SNAPSHOT_MESSAGES = {
  changes: { readFailed: "変更ファイルを取得できません。", openFailed: "左に変更一覧を開けませんでした。" },
  subagents: { readFailed: "サブエージェント一覧を取得できません。", openFailed: "左にサブエージェント一覧を開けませんでした。" },
  folder: { readFailed: "フォルダの一覧を取得できません。", openFailed: "左にフォルダ一覧を開けませんでした。" },
  explorer: { readFailed: "探索一覧を取得できません。", openFailed: "左に探索一覧を開けませんでした。" },
} as const

async function isRailPlaced($: EngineInterface): Promise<boolean> {
  const panes = await $.ui.panes()
  return panes.some((pane) => pane.id === PANE_ID && pane.isPlaced)
}

async function openLocalDiff($: EngineInterface): Promise<void> {
  try {
    await $.command.run({ command: "diff" })
  } catch {
    $.ui.toast("差分を直接開けません。プロンプトで /diff を実行してください。")
  }
}

async function openWorkspaceTerminal($: EngineInterface, isCurrent: () => boolean): Promise<void> {
  if (!isCurrent()) {
    return
  }
  const cwd = await $.session.cwd().catch(() => null)
  if (!isCurrent()) {
    return
  }
  if (cwd && await createTmuxTerminal($).open(cwd)) {
    return
  }
  if (isCurrent()) {
    $.ui.toast("tmux のペインを開けませんでした。")
  }
}

async function readLeftSnapshot($: EngineInterface, sources: SummarySources, request: StaticRequest, cwd: string): Promise<string | null> {
  if (request.kind === "folder") {
    const contents = await readFolderContents(request.folder, createWorktreeFileSources($)).catch(() => null)
    return contents ? renderFolderSnapshot(contents, LEFT_PANE_COLUMNS) : null
  }
  if (request.kind === "subagents") {
    const agents = await sources.subagents().catch(() => null)
    return agents ? renderSubagentSnapshot(agents, LEFT_PANE_COLUMNS) : null
  }
  const files = await readChangedFileLines((args, cwd) => $.process.run(["git", "--no-optional-locks", ...args], {
    cwd,
    timeoutMs: 2500,
  }), cwd)
  return files ? renderChangeSnapshot(files, LEFT_PANE_COLUMNS) : null
}

async function openLeftSnapshot($: EngineInterface, preview: LeftPreview, request: LeftSnapshotRequest, isCurrent: () => boolean): Promise<void> {
  if (!isCurrent()) {
    return
  }
  const sources = createSummarySources($)
  const scope = await readScope(sources)
  if (!isCurrent()) {
    return
  }
  if (!scope.cwd) {
    $.ui.toast("作業フォルダを取得できません。")
    return
  }
  if (request.kind !== "changes" && !scope.id) {
    $.ui.toast("現在のセッションを確認できません。")
    return
  }
  if (request.kind === "folder" && !SessionScope.equals(scope, request.folder.scope)) {
    return
  }
  // 同じ作業フォルダでも、別セッションに切り替わった一覧は渡さない。
  const isCurrentScope = async () => {
    if (!isCurrent()) {
      return false
    }
    const current = await readScope(sources)
    return isCurrent() && SessionScope.equals(scope, current)
  }
  const explorer = request.kind === "explorer" ? await readLeftExplorer(scope.cwd, sources, createWorktreeFileSources($)) : null
  const changed = request.kind === "changes" && preview.viewerClock && scope.id ? await readChangedExplorer($, scope.cwd) : null
  const location = explorer ? ExplorerLocation.root(explorer) : changed
  const prepared = preview.viewerClock && location ? preview.interaction.prepare(location) : null
  const program = prepared ? preview.program ?? await readViewerProgram($, scope.cwd) : null
  const interactive = program && prepared ? { program, frame: prepared.frame } : undefined
  if (program) {
    preview.program = program
  }
  let text: string | null = null
  if (interactive) {
    text = ""
  } else if (explorer) {
    text = renderExplorerSnapshot(explorer, LEFT_PANE_COLUMNS)
  } else if (request.kind !== "explorer") {
    text = await readLeftSnapshot($, sources, request, scope.cwd)
  }
  if (!(await isCurrentScope())) {
    return
  }
  if (text === null) {
    $.ui.toast(LEFT_SNAPSHOT_MESSAGES[request.kind].readFailed)
    return
  }
  const result = await createTmuxTerminal($).openLeftSnapshot({
    cwd: scope.cwd,
    text,
    previous: preview.pane,
    interactive,
    isCurrent: isCurrentScope,
  })
  if (result.kind === "shown") {
    preview.pane = result.pane
    if (prepared && program && result.pane.viewerWindow && await isCurrentScope()) {
      preview.interaction.activate(result.pane, scope, prepared)
      return
    }
    preview.interaction.stop($)
    return
  }
  if (result.kind === "unavailable" && result.pane) {
    preview.pane = result.pane
  }
  if (!isCurrent() || result.kind === "cancelled") {
    return
  }
  const messages = {
    "too-narrow": `左に開くには、今の tmux ペインに ${LEFT_PANE_MIN_COLUMNS} 列以上必要です。`,
    zoomed: "tmux のズームを解除してから開いてください。",
    unavailable: LEFT_SNAPSHOT_MESSAGES[request.kind].openFailed,
  }
  $.ui.toast(messages[result.kind])
}

async function readChangedExplorer($: EngineInterface, cwd: string): Promise<ExplorerLocation | null> {
  try {
    const files = createWorktreeFileSources($)
    const root = await files.worktreeRoot(cwd)
    const entries = root ? await readExplorerChanges(root, files) : null
    return root && entries ? ExplorerLocation.changes(root, entries) : null
  } catch {
    return null
  }
}

async function showLeftSnapshot($: EngineInterface, preview: LeftPreview, request: LeftSnapshotRequest, isCurrent: () => boolean): Promise<void> {
  if (preview.opening || !isCurrent()) {
    return
  }
  preview.opening = true
  try {
    await openLeftSnapshot($, preview, request, isCurrent)
  } finally {
    preview.opening = false
  }
}

async function runSideChat($: EngineInterface, question: SideQuestion, isCurrent: () => boolean): Promise<void> {
  // 回答が開いている間、Esc で右ペインごと閉じずにキーを本編側へ返す。
  await $.ui.open(PANE_OPTIONS).catch(() => {})
  if (!isCurrent()) {
    return
  }
  try {
    await $.command.run({ command: "btw", args: question.text })
  } finally {
    if (isCurrent()) {
      await $.ui.open(PANE_CLOSE_ON_ESCAPE).catch(() => {})
    }
  }
}

function dispatch($: EngineInterface, state: RailState, event: RailEvent): void {
  // データの取得不可は各セクションで扱う。UI の切断で会話を止めない。
  void state.dispatch(event, {
    sources: createSummarySources($),
    files: createWorktreeFileSources($),
    isPanePlaced: () => isRailPlaced($),
    terminalAvailable: createTmuxTerminal($).available,
    sendSideQuestion: (question) => runSideChat($, question, () => event.kind === "side-chat-control" && state.pane() === event.pane),
    redraw: () => $.ui.invalidate("ui.render"),
  }).catch(() => {})
}

export function register(on: On): void {
  const state = createRailSummaryState()
  const leftPreview: LeftPreview = { opening: false, pane: null, interaction: createLeftExplorerInteraction(), viewerClock: false }
  let interactiveTerminal = false

  const isSideChatVisible = () => state.tab() === "overview" && state.sideChat().kind !== "closed"

  on("session.start", async ($, event, next) => {
    interactiveTerminal = event.isInteractive && event.surface === "terminal"
    if (!interactiveTerminal) {
      return next(event)
    }

    await $.command.register({
      name: COMMAND,
      description: "セッションのペインを開閉する",
      immediate: true,
      isTerminalOnly: true,
    })
    if (!leftPreview.viewerClock && typeof $.clock?.every === "function") {
      try {
        const timer = $.clock.every(350, () => {
          const canRead = () => !!state.pane() && !leftPreview.opening && !isSideChatVisible()
          return leftPreview.interaction.poll($, canRead).catch(() => {})
        })
        leftPreview.viewerClock = true
        void Promise.resolve(timer).catch(() => { leftPreview.viewerClock = false })
      } catch {
        // タイマー非対応でも従来の読み取り専用一覧を使える。
      }
    }
    return next(event)
  })

  on("command.run", { command: COMMAND }, async ($) => {
    // モジュール内のフラグではなく、実際に残っているペインを確認する。
    const panes = await $.ui.panes()
    if (panes.some((pane) => pane.id === PANE_ID)) {
      await $.ui.close({ id: PANE_ID })
      leftPreview.interaction.stop($)
      dispatch($, state, { kind: "pane-closed" })
      return {}
    }

    const opening = state.beginOpening()
    const pane = await $.ui.open(PANE_CLOSE_ON_ESCAPE)
    const placement = pane.isPlaced ? "placed" : "unplaced"
    dispatch($, state, { kind: "pane-placement-finished", opening, placement })
    if (!pane.isPlaced) {
      return { text: `セッションペインはまだ表示されていません（${pane.reason}）。` }
    }

    return {}
  })

  on("ui.close", ($, event, next) => {
    if (event.id === PANE_ID) {
      leftPreview.interaction.stop($)
      dispatch($, state, { kind: "pane-closed" })
    }
    return next(event)
  })

  on("session.end", ($, event, next) => {
    leftPreview.interaction.stop($)
    dispatch($, state, SessionEvent.sessionEnded())
    return next(event)
  })

  on("turn.start", async ($, event, next) => {
    const result = await next(event)
    if (event.agentId !== undefined) {
      dispatch($, state, SessionEvent.turnStarted(TurnOrigin.fromAgentId(event.agentId)))
    }
    return result
  })

  on("turn.complete", async ($, event, next) => {
    const result = await next(event)
    const origin = TurnOrigin.fromAgentId(event.agentId)
    dispatch($, state, SessionEvent.turnCompleted(origin))
    leftPreview.interaction.noteAgentChange()
    return result
  })

  on("classic.Stop", ($, event, next) => {
    if (interactiveTerminal && event.agent_id === undefined) {
      dispatch($, state, {
        kind: "background-tasks-reported",
        report: { sessionId: event.session_id, tasks: event.background_tasks },
      })
    }
    return next(event)
  })

  on("ui.render", { component: "Pane" }, ($, event, next) => {
    if (event.requestId !== PANE_ID || event.surface !== "terminal") {
      return next(event)
    }

    const placement = event.props.placement === "dock" ? "dock" : "inline"
    const layout = { placement, columns: event.props.bodyColumns } as const
    const snapshot = state.snapshot()
    const pane = state.pane()
    const ui = $.ui.resolve(event)
    if (!pane) {
      return renderRailPane(ui, layout, snapshot)
    }
    const terminalAvailable = state.canOpenTerminal()
    const canOpenLeft = placement === "dock" && terminalAvailable
    const isCurrentTab = (tab: RailTab) => state.pane() === pane && state.tab() === tab
    const openLeftFolder = async (tree: symbol, path: string) => {
      const folder = state.fileFolder(tree, path)
      if (!folder) {
        return
      }
      const isCurrentFolder = () => isCurrentTab("files") && state.fileFolder(tree, path)?.filter === folder.filter
      await showLeftSnapshot($, leftPreview, { kind: "folder", folder }, isCurrentFolder)
    }
    const tabs = {
      active: state.tab(),
      select: (tab: RailTab) => {
        leftPreview.interaction.clearDetail($)
        dispatch($, state, { kind: "tab-selected", pane, tab })
      },
      subagents: {
        snapshot: state.subagents(),
        dispatch: (action: SubagentAction) => dispatch($, state, { kind: "subagent-control", pane, action }),
        openLeftSnapshot: canOpenLeft ? () => showLeftSnapshot($, leftPreview, { kind: "subagents" }, () => isCurrentTab("subagents")) : undefined,
      },
      files: {
        snapshot: state.files(),
        dispatch: (action: FileTabAction) => dispatch($, state, { kind: "file-control", pane, action }),
        openLeftFolder: canOpenLeft ? openLeftFolder : undefined,
      },
      backgroundTasks: state.backgroundTasks(),
    }
    const isCurrentOverview = () => isCurrentTab("overview")
    const openTerminal = terminalAvailable ? () => openWorkspaceTerminal($, isCurrentOverview) : undefined
    const openLeftExplorer = canOpenLeft ? () => showLeftSnapshot($, leftPreview, { kind: "explorer" }, isCurrentOverview) : undefined
    const sideChat = {
      snapshot: state.sideChat(),
      dispatch: (action: SideChatAction) => {
        if (!isCurrentOverview()) {
          return
        }
        dispatch($, state, { kind: "side-chat-control", pane, action })
        if (action.kind === "open") {
          void $.ui.focus({ requestId: PANE_ID, key: SIDE_CHAT_INPUT_KEY }).catch(() => {})
        }
      },
    }
    const detail = leftPreview.interaction.detail(snapshot.kind === "ready" ? snapshot.summary.scope : undefined)
    const explorerDetail = detail ? {
      ...detail,
      selectFileView: (kind: typeof detail.fileView.kind) => leftPreview.interaction.selectFileView(
        $, detail.detail, kind, () => state.pane() === pane && !isSideChatVisible(),
      ),
      close: () => leftPreview.interaction.clearDetail($),
    } : undefined
    const overview = { tabs, openTerminal, openLeftExplorer, sideChat, explorerDetail }
    if (snapshot.kind !== "ready") {
      return renderRailPane(ui, layout, snapshot, overview)
    }
    const { scope, worktree } = snapshot.summary
    const canOpenChangedFiles = worktree.kind === "ready" && canOpenLeft
    return renderRailPane(ui, layout, snapshot, {
      ...overview,
      context: {
        snapshot: state.context(),
        dispatch: (action) => dispatch($, state, { kind: "context-control", pane, scope, action }),
      },
      changes: {
        pullRequest: state.pullRequest(),
        openLocalDiff: worktree.kind === "ready" ? () => openLocalDiff($) : undefined,
        openChangedFiles: canOpenChangedFiles ? () => showLeftSnapshot($, leftPreview, { kind: "changes" }, isCurrentOverview) : undefined,
      },
    })
  })
}
