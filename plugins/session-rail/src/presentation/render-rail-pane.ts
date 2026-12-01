import type { BackgroundTaskSnapshot } from "../application/background-task-state/background-task-state.ts"
import type { ContextAction, ContextBreakdownSnapshot } from "../application/context-breakdown-state/context-breakdown-state.ts"
import type { PullRequestSnapshot } from "../application/pull-request-state/pull-request-state.ts"
import type { RailSnapshot, RailTab } from "../application/rail-summary-state/rail-summary-state.ts"
import type { SideChatAction, SideChatSnapshot } from "../application/side-chat-state/side-chat-state.ts"
import { renderBackgroundTaskTab } from "./background-task-tab/background-task-tab.ts"
import { presentContextBreakdown } from "./context-breakdown-view/context-breakdown-view.ts"
import { renderFileTab, type FileTabControls } from "./file-tab/file-tab.ts"
import { presentPullRequest } from "./pull-request-view/pull-request-view.ts"
import { renderRailRule, renderRailTabs, type TerminalElements, type TerminalNode } from "./rail-chrome.ts"
import { presentRail, type ChangesDetail, type ContextDetail, type EnvironmentDetail } from "./rail-view/rail-view.ts"
import { renderSideChat, SIDE_CHAT_LABEL } from "./side-chat/side-chat.ts"
import { renderSubagentTab, type SubagentTabControls } from "./subagent-tab/subagent-tab.ts"

type ContextView = ReturnType<typeof presentContextBreakdown>
type ContextControls = { snapshot: ContextBreakdownSnapshot; dispatch(action: ContextAction): void }
type ChangesControls = {
  pullRequest: PullRequestSnapshot
  openLocalDiff?: () => Promise<void>
  openChangedFiles?: () => Promise<void>
}
type PaneLayout = { placement: "dock" | "inline"; columns: number }
type OverviewControls = {
  context?: ContextControls
  changes?: ChangesControls
  openTerminal?: () => Promise<void>
  sideChat?: { snapshot: SideChatSnapshot; dispatch(action: SideChatAction): void }
}
type RailControls = OverviewControls & {
  tabs: {
    active: RailTab
    select(tab: RailTab): void
    subagents: SubagentTabControls
    files: FileTabControls
    backgroundTasks: BackgroundTaskSnapshot
  }
}

const CATEGORY_COLORS = { used: "#78c98a", buffer: "#e0b45b", free: "#809099", deferred: "#a1a6a6" }

function renderContextDetails(
  { Box, Text, Button }: TerminalElements,
  view: ContextView,
  dispatch: ContextControls["dispatch"],
): TerminalNode[] {
  const rows: TerminalNode[] = []
  if (view.bar.length > 0) {
    rows.push(Box({ flexDirection: "row", children: view.bar.map(({ kind, cells }) =>
      Text({ color: CATEGORY_COLORS[kind], children: ["█".repeat(cells)] }),
    ) }))
  }
  for (const { kind, text } of view.categories) {
    rows.push(Text({ color: CATEGORY_COLORS[kind], wrap: "truncate-middle", children: [text] }))
  }
  if (view.deferred.length > 0) {
    rows.push(Text({ weight: "bold", children: ["遅延読み込み（使用量に含めない）"] }))
    for (const text of view.deferred) {
      rows.push(Text({ color: CATEGORY_COLORS.deferred, wrap: "truncate-middle", children: [text] }))
    }
  }
  for (const group of view.groups) {
    const key = `session-rail-context-${group.kind}`
    rows.push(Button({ key, label: group.label, plain: true, onPress: () => dispatch({ kind: "toggle-group", group: group.kind }) }))
    for (const text of group.lines) {
      rows.push(Text({ wrap: "truncate-middle", children: [text] }))
    }
    if (group.range) {
      rows.push(Text({ dimColor: true, children: [group.range] }))
    }
    if (group.hasPrevious) {
      rows.push(Button({ key: `${key}-prev`, label: "‹ 前の項目", plain: true, onPress: () => dispatch({ kind: "page-group", group: group.kind, direction: -1 }) }))
    }
    if (group.hasNext) {
      rows.push(Button({ key: `${key}-next`, label: "次の項目 ›", plain: true, onPress: () => dispatch({ kind: "page-group", group: group.kind, direction: 1 }) }))
    }
  }
  return rows
}

function renderContextControls(ui: TerminalElements, controls: ContextControls | undefined, view: ContextView | null): TerminalNode[] {
  if (!controls) {
    return []
  }
  const { Button, Text } = ui
  const { snapshot, dispatch } = controls
  const rows: TerminalNode[] = [Button({
    key: "session-rail-context-toggle",
    label: snapshot.kind === "collapsed" ? "▸ 内訳を表示" : "▾ 内訳を閉じる",
    plain: true,
    dimColor: true,
    onPress: () => dispatch({ kind: "toggle" }),
  })]
  if (snapshot.kind === "loading") {
    rows.push(Text({ dimColor: true, children: ["内訳を取得中"] }))
  }
  if (snapshot.kind === "unavailable") {
    rows.push(Text({ children: ["内訳を取得できません · /context で確認"] }))
  }
  if (view) {
    rows.push(...renderContextDetails(ui, view, dispatch))
  }
  return rows
}

function renderChangesControls(
  { Button, Link, Text }: TerminalElements,
  controls: ChangesControls | undefined,
  placement: "dock" | "inline",
): TerminalNode[] {
  if (!controls) {
    return []
  }
  const rows: TerminalNode[] = []
  if (controls.openLocalDiff) {
    rows.push(Button({ key: "session-rail-local-diff", label: "ローカル差分を開く (/diff)", plain: true, onPress: controls.openLocalDiff }))
  }
  if (controls.openChangedFiles) {
    rows.push(Button({ key: "session-rail-left-changes", label: "左に変更一覧 (tmux)", plain: true, onPress: controls.openChangedFiles }))
  }
  const { pullRequest } = controls
  if (pullRequest.kind === "none" && placement === "dock") {
    rows.push(Text({ dimColor: true, children: ["このブランチに対応する PR はありません"] }))
  }
  if (pullRequest.kind === "unavailable") {
    rows.push(Text({ dimColor: true, children: ["PR を取得できません"] }))
  }
  if (pullRequest.kind !== "found") {
    return rows
  }
  const view = presentPullRequest(pullRequest.request)
  if (placement === "inline") {
    rows.push(Text({ wrap: "truncate-middle", children: [Link({ href: view.url, label: view.compact })] }))
    return rows
  }
  rows.push(
    Text({ wrap: "truncate-end", children: [Link({ href: view.url, label: view.link })] }),
    Text({ wrap: "truncate-end", children: [view.title] }),
    Text({ dimColor: true, wrap: "truncate-end", children: [view.detail] }),
  )
  return rows
}

function renderEnvironment({ Box, Text }: TerminalElements, { name, facts, status }: EnvironmentDetail, columns: number): TerminalNode[] {
  const rows: TerminalNode[] = []
  if (name) {
    rows.push(Text({ weight: "semibold", wrap: "truncate-middle", children: [name] }))
  }
  for (const { label, value } of facts) {
    const caption = Text({ dimColor: true, children: [label] })
    const content = Text({ wrap: "truncate-middle", children: [value] })
    if (columns < 22) {
      rows.push(caption, content)
      continue
    }
    rows.push(Box({ flexDirection: "row", children: [
      Box({ width: 10, flexShrink: 0, children: [caption] }),
      Box({ minWidth: 0, flexShrink: 1, children: [content] }),
    ] }))
  }
  if (status) {
    rows.push(Text({ dimColor: true, children: [status] }))
  }
  return rows
}

function renderContextSummary({ Box, Text }: TerminalElements, context: ContextDetail, columns: number): TerminalNode[] {
  if (context.kind === "status") {
    return [Text({ dimColor: true, children: [context.message] })]
  }
  const width = Math.min(40, columns)
  const used = Math.max(0, Math.min(width, Math.round(width * context.percent / 100)))
  const percent = Text({ weight: "semibold", children: [`${context.percent}%`] })
  const tokens = Text({ dimColor: true, wrap: "truncate-end", children: [context.tokens] })
  return [
    Box({ flexDirection: columns >= 32 ? "row" : "column", justifyContent: "space-between", children: [percent, tokens] }),
    Box({ flexDirection: "row", children: [
      ...(used > 0 ? [Text({ color: "claude", children: ["━".repeat(used)] })] : []),
      ...(used < width ? [Text({ color: "subtle", children: ["━".repeat(width - used)] })] : []),
    ] }),
  ]
}

function renderDockSection(
  { Box, Text }: TerminalElements,
  label: string,
  rows: readonly TerminalNode[],
  lineDiff?: ChangesDetail["lineDiff"],
) {
  const heading = Text({ weight: "semibold", children: [label] })
  if (!lineDiff) {
    return Box({ flexDirection: "column", children: [heading, ...rows] })
  }
  const stats = Text({ wrap: "truncate-end", children: [
    Text({ color: "success", children: [`+${lineDiff.added}`] }),
    Text({ dimColor: true, children: [" / "] }),
    Text({ color: "error", children: [`−${lineDiff.deleted}`] }),
  ] })
  return Box({ flexDirection: "column", children: [
    Box({ flexDirection: "row", justifyContent: "space-between", gap: 1, children: [heading, stats] }),
    ...rows,
  ] })
}

function renderOverview(
  ui: TerminalElements,
  { placement, columns }: PaneLayout,
  snapshot: RailSnapshot,
  controls?: OverviewControls,
) {
  const { Box, Button, Text } = ui
  const sideChat = controls?.sideChat
  if (sideChat && sideChat.snapshot.kind !== "closed") {
    return renderSideChat(ui, sideChat.snapshot, sideChat.dispatch)
  }
  const [environment, context, changes] = presentRail(snapshot)
  const contextControls = controls?.context
  const view = contextControls?.snapshot.kind === "ready" ? presentContextBreakdown(contextControls.snapshot, columns) : null
  const contextRows = renderContextControls(ui, contextControls, view)
  const changesRows = renderChangesControls(ui, controls?.changes, placement)
  const actions: TerminalNode[] = []
  if (controls?.openTerminal) {
    actions.push(Button({
      key: "session-rail-open-terminal",
      label: "ターミナルを下に開く (tmux)",
      plain: true,
      onPress: controls.openTerminal,
    }))
  }
  if (sideChat) {
    actions.push(Button({
      key: "session-rail-open-side-chat",
      label: SIDE_CHAT_LABEL,
      plain: true,
      onPress: () => sideChat.dispatch({ kind: "open" }),
    }))
  }

  if (placement === "inline") {
    const sections = [environment, { ...context, compact: view?.overview ?? context.compact }, changes]
    const rows = sections.map(({ label, compact }) =>
      Text({ wrap: "truncate-middle", children: [`${label}  ${compact}`] }),
    )
    return Box({ flexDirection: "column", children: [...rows, ...actions, ...changesRows, ...contextRows] })
  }

  const contextSummary = view ? [Text({ wrap: "truncate-end", children: [view.overview] })] : renderContextSummary(ui, context.detail, columns)
  const changesSummary = [Text({ wrap: "truncate-end", children: [changes.detail.summary] })]
  if (changes.detail.note) {
    changesSummary.push(Text({ dimColor: true, wrap: "truncate-end", children: [changes.detail.note] }))
  }
  return Box({ flexDirection: "column", children: [
    renderDockSection(ui, environment.label, renderEnvironment(ui, environment.detail, columns)),
    renderRailRule(ui, columns),
    renderDockSection(ui, context.label, [...contextSummary, ...contextRows]),
    renderRailRule(ui, columns),
    renderDockSection(ui, changes.label, [...changesSummary, ...changesRows], changes.detail.lineDiff),
    ...(actions.length > 0 ? [renderRailRule(ui, columns), renderDockSection(ui, "操作", actions)] : []),
  ] })
}

function renderTabBody(ui: TerminalElements, layout: PaneLayout, snapshot: RailSnapshot, controls?: RailControls) {
  const tabs = controls?.tabs
  switch (tabs?.active) {
    case "files":
      return renderFileTab(ui, tabs.files, layout.columns)
    case "subagents":
      return renderSubagentTab(ui, tabs.subagents)
    case "tasks":
      return renderBackgroundTaskTab(ui, tabs.backgroundTasks)
    default:
      return renderOverview(ui, layout, snapshot, controls)
  }
}

export function renderRailPane(ui: TerminalElements, layout: PaneLayout, snapshot: RailSnapshot, controls?: RailControls) {
  const { Box, Text } = ui
  const paddingX = layout.columns >= 20 ? 1 : 0
  const content = { ...layout, columns: Math.max(0, layout.columns - paddingX * 2) }
  const dock = layout.placement === "dock"
  const rows: TerminalNode[] = []
  if (dock) {
    rows.push(Box({ paddingX, children: [Text({ weight: "semibold", children: ["セッション"] })] }))
  }
  if (controls) {
    // タブラベルの左右に余白があるので、外側の余白は重ねない。
    rows.push(renderRailTabs(ui, layout.columns, controls.tabs))
  }
  // インラインはホストの枠があり、操作ボタンを初期表示の行数に収める。
  rows.push(Box({ flexDirection: "column", paddingX, children: [
    ...(dock ? [renderRailRule(ui, content.columns)] : []),
    renderTabBody(ui, content, snapshot, controls),
  ] }))
  return Box({ flexDirection: "column", children: rows })
}
