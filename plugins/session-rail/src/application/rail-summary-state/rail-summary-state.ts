import type { SessionEvent } from "../../domain/session-event.ts"
import { SessionScope, type RailSummary } from "../../domain/session-summary.ts"
import type { SideQuestion } from "../../domain/side-question.ts"
import { createBackgroundTaskState, type BackgroundTaskReport } from "../background-task-state/background-task-state.ts"
import { createContextBreakdownState, type ContextAction } from "../context-breakdown-state/context-breakdown-state.ts"
import { createFileTabState, type FileTabAction, type WorktreeFileSources } from "../file-tab-state/file-tab-state.ts"
import { createPullRequestState } from "../pull-request-state/pull-request-state.ts"
import { readRailSummary, readScope, type SummarySources } from "../read-rail-summary/read-rail-summary.ts"
import { createSideChatState, type SideChatAction } from "../side-chat-state/side-chat-state.ts"
import { createSubagentListState, type SubagentAction } from "../subagent-list-state/subagent-list-state.ts"

export type RailSnapshot =
  | { kind: "pending" }
  | { kind: "ready"; summary: RailSummary }

export type RailTab = "overview" | "subagents" | "files" | "tasks"

type PaneOpening = { readonly kind: "pane-opening" }

type PaneEvent =
  | { kind: "pane-placement-finished"; opening: PaneOpening; placement: "placed" | "unplaced" }
  | { kind: "pane-closed" }
  | { kind: "context-control"; pane: PaneOpening; scope: SessionScope; action: ContextAction }
  | { kind: "tab-selected"; pane: PaneOpening; tab: RailTab }
  | { kind: "subagent-control"; pane: PaneOpening; action: SubagentAction }
  | { kind: "file-control"; pane: PaneOpening; action: FileTabAction }
  | { kind: "side-chat-control"; pane: PaneOpening; action: SideChatAction }

export type RailEvent = SessionEvent | PaneEvent | { kind: "background-tasks-reported"; report: BackgroundTaskReport }

type RailPorts = {
  sources: SummarySources
  files: WorktreeFileSources
  isPanePlaced(): Promise<boolean>
  terminalAvailable(): Promise<boolean>
  sendSideQuestion(question: SideQuestion): Promise<void>
  redraw(): void
}

export function createRailSummaryState() {
  let snapshot: RailSnapshot = { kind: "pending" }
  let tab: RailTab = "overview"
  const context = createContextBreakdownState()
  const pullRequest = createPullRequestState()
  const subagents = createSubagentListState()
  const files = createFileTabState()
  const backgroundTasks = createBackgroundTaskState()
  const sideChat = createSideChatState()
  // 配置と取得は別々に完了する。ターン終了で配置待ちの操作を取り消さない。
  let pane: PaneOpening | undefined
  let paneOpening: PaneOpening | undefined
  let refreshing: symbol | undefined
  let canOpenTerminal = false

  function clear(): void {
    snapshot = { kind: "pending" }
    tab = "overview"
    pane = undefined
    paneOpening = undefined
    refreshing = undefined
    canOpenTerminal = false
    context.collapse()
    pullRequest.clear()
    subagents.clear()
    files.clear()
    sideChat.clear()
  }

  function beginOpening(): PaneOpening {
    clear()
    const opening = { kind: "pane-opening" } as const
    pane = opening
    paneOpening = opening
    return opening
  }

  async function checkTerminal(opening: PaneOpening, ports: RailPorts): Promise<void> {
    const available = await ports.terminalAvailable().catch(() => false)
    if (pane !== opening || !available) {
      return
    }
    canOpenTerminal = true
    ports.redraw()
  }

  async function refresh(ports: RailPorts, trigger: "pane-placed" | "main-turn-completed"): Promise<void> {
    const request = Symbol()
    refreshing = request
    if (trigger === "main-turn-completed") {
      const placed = await ports.isPanePlaced()
      if (!placed || refreshing !== request) {
        return
      }
    }

    pullRequest.clear()
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const nextSummary = await readRailSummary(ports.sources)
      if (refreshing !== request) {
        return
      }
      const activeScope = await readScope(ports.sources)
      if (refreshing !== request) {
        return
      }
      if (SessionScope.equals(nextSummary.scope, activeScope)) {
        if (snapshot.kind === "ready" && !SessionScope.equals(snapshot.summary.scope, nextSummary.scope)) {
          context.collapse()
        }
        snapshot = { kind: "ready", summary: nextSummary }
        const checkingPullRequest = pullRequest.refresh(nextSummary, ports)
        if (tab === "overview" && context.snapshot().kind !== "collapsed") {
          await Promise.all([context.refresh(nextSummary.scope, ports), checkingPullRequest])
          return
        }
        ports.redraw()
        return checkingPullRequest
      }

      // 作業先が変わったら前の値を消し、現在の作業先を一度読み直す。
      snapshot = { kind: "pending" }
      context.collapse()
      ports.redraw()
    }
  }

  async function refreshVisible(ports: RailPorts, visible: "subagents" | "files"): Promise<void> {
    const active = pane
    if (!active || tab !== visible) {
      return
    }
    const placed = await ports.isPanePlaced()
    if (!placed || pane !== active || tab !== visible) {
      return
    }
    if (visible === "files") {
      return files.refresh(ports)
    }
    return subagents.refresh(ports)
  }

  async function dispatch(event: RailEvent, ports: RailPorts): Promise<void> {
    switch (event.kind) {
      case "pane-placement-finished":
        if (event.opening !== paneOpening) {
          return
        }
        paneOpening = undefined
        if (event.placement === "unplaced") {
          return
        }
        await Promise.all([refresh(ports, "pane-placed"), checkTerminal(event.opening, ports)])
        return
      case "pane-closed":
        clear()
        return
      case "context-control":
        if (event.pane !== pane || tab !== "overview" || snapshot.kind !== "ready" || !SessionScope.equals(event.scope, snapshot.summary.scope)) {
          return
        }
        return context.dispatch(event.action, event.scope, ports)
      case "tab-selected":
        if (event.pane !== pane || tab === event.tab) {
          return
        }
        if (tab === "files") {
          files.suspend()
        }
        tab = event.tab
        if (tab === "subagents") {
          return subagents.refresh(ports)
        }
        subagents.clear()
        if (tab === "files") {
          ports.redraw()
          return files.refresh(ports)
        }
        if (tab === "tasks") {
          ports.redraw()
          return
        }
        if (snapshot.kind === "ready" && context.snapshot().kind !== "collapsed") {
          return context.refresh(snapshot.summary.scope, ports)
        }
        ports.redraw()
        return
      case "subagent-control":
        if (event.pane !== pane || tab !== "subagents") {
          return
        }
        return subagents.dispatch(event.action, ports)
      case "file-control":
        if (event.pane !== pane || tab !== "files") {
          return
        }
        return files.dispatch(event.action, ports)
      case "side-chat-control":
        if (event.pane !== pane || tab !== "overview") {
          return
        }
        return sideChat.dispatch(event.action, ports)
      case "background-tasks-reported":
        return backgroundTasks.observe(event.report, {
          sessionId: ports.sources.sessionId,
          redraw: () => {
            if (pane && tab === "tasks") {
              ports.redraw()
            }
          },
        })
      case "session-ended":
        clear()
        backgroundTasks.clear()
        ports.redraw()
        return
      case "turn-started":
        if (event.origin.kind === "subagent") {
          return refreshVisible(ports, "subagents")
        }
        return
      case "turn-completed":
        if (event.origin.kind !== "main") {
          return refreshVisible(ports, "subagents")
        }
        await Promise.all([refresh(ports, "main-turn-completed"), refreshVisible(ports, "subagents"), refreshVisible(ports, "files")])
        return
    }
  }

  return {
    beginOpening, dispatch, snapshot: () => snapshot, pane: () => pane, tab: () => tab,
    context: context.snapshot, pullRequest: pullRequest.snapshot, subagents: subagents.snapshot,
    files: files.snapshot, fileFolder: files.openedFolder,
    sideChat: sideChat.snapshot, backgroundTasks: backgroundTasks.snapshot,
    canOpenTerminal: () => canOpenTerminal,
  }
}
