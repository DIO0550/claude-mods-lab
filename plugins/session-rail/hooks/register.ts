import type { EngineInterface, On } from "claude-code"
import type { FileTabAction } from "../src/application/file-tab-state/file-tab-state.ts"
import { createRailSummaryState, type RailEvent, type RailTab } from "../src/application/rail-summary-state/rail-summary-state.ts"
import type { SubagentAction } from "../src/application/subagent-list-state/subagent-list-state.ts"
import { SessionEvent, TurnOrigin } from "../src/domain/session-event.ts"
import { createSummarySources } from "../src/infrastructure/claude-code/summary-sources.ts"
import { createTmuxTerminal } from "../src/infrastructure/claude-code/tmux-terminal.ts"
import { createWorktreeFileSources } from "../src/infrastructure/claude-code/worktree-file-sources.ts"
import { renderRailPane } from "../src/presentation/render-rail-pane.ts"

const COMMAND = "rail"
const PANE_ID = "claude-mods-lab-session-rail"
const TITLE = "セッション"

type RailState = ReturnType<typeof createRailSummaryState>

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

function dispatch($: EngineInterface, state: RailState, event: RailEvent): void {
  // データの取得不可は各セクションで扱う。UI の切断で会話を止めない。
  void state.dispatch(event, {
    sources: createSummarySources($),
    files: createWorktreeFileSources($),
    isPanePlaced: () => isRailPlaced($),
    terminalAvailable: createTmuxTerminal($).available,
    redraw: () => $.ui.invalidate("ui.render"),
  }).catch(() => {})
}

export function register(on: On): void {
  const state = createRailSummaryState()

  on("session.start", async ($, event, next) => {
    if (!event.isInteractive || event.surface !== "terminal") {
      return next(event)
    }

    await $.command.register({
      name: COMMAND,
      description: "セッションのペインを開閉する",
      immediate: true,
      isTerminalOnly: true,
    })
    return next(event)
  })

  on("command.run", { command: COMMAND }, async ($) => {
    // モジュール内のフラグではなく、実際に残っているペインを確認する。
    const panes = await $.ui.panes()
    if (panes.some((pane) => pane.id === PANE_ID)) {
      await $.ui.close({ id: PANE_ID })
      dispatch($, state, { kind: "pane-closed" })
      return {}
    }

    const opening = state.beginOpening()
    const pane = await $.ui.open({
      id: PANE_ID,
      title: TITLE,
      closeOnEscape: true,
      columns: 42,
      rows: 7,
    })
    const placement = pane.isPlaced ? "placed" : "unplaced"
    dispatch($, state, { kind: "pane-placement-finished", opening, placement })
    if (!pane.isPlaced) {
      return { text: `セッションペインはまだ表示されていません（${pane.reason}）。` }
    }

    return {}
  })

  on("ui.close", ($, event, next) => {
    if (event.id === PANE_ID) {
      dispatch($, state, { kind: "pane-closed" })
    }
    return next(event)
  })

  on("session.end", ($, event, next) => {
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
    return result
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
    const tabs = {
      active: state.tab(),
      select: (tab: RailTab) => dispatch($, state, { kind: "tab-selected", pane, tab }),
      subagents: {
        snapshot: state.subagents(),
        dispatch: (action: SubagentAction) => dispatch($, state, { kind: "subagent-control", pane, action }),
      },
      files: {
        snapshot: state.files(),
        dispatch: (action: FileTabAction) => dispatch($, state, { kind: "file-control", pane, action }),
      },
    }
    const isCurrentOverview = () => state.pane() === pane && state.tab() === "overview"
    const openTerminal = state.canOpenTerminal() ? () => openWorkspaceTerminal($, isCurrentOverview) : undefined
    const overview = { tabs, openTerminal }
    if (snapshot.kind !== "ready") {
      return renderRailPane(ui, layout, snapshot, overview)
    }
    const { scope, worktree } = snapshot.summary
    return renderRailPane(ui, layout, snapshot, {
      ...overview,
      context: {
        snapshot: state.context(),
        dispatch: (action) => dispatch($, state, { kind: "context-control", pane, scope, action }),
      },
      changes: {
        pullRequest: state.pullRequest(),
        openLocalDiff: worktree.kind === "ready" ? () => openLocalDiff($) : undefined,
      },
    })
  })
}
