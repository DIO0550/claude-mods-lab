import type { Color } from "claude-code"
import type { BackgroundTaskSnapshot } from "../application/background-task-state/background-task-state.ts"
import type { ContextAction, ContextBreakdownSnapshot } from "../application/context-breakdown-state/context-breakdown-state.ts"
import type { PullRequestSnapshot } from "../application/pull-request-state/pull-request-state.ts"
import type { RailSnapshot, RailTab } from "../application/rail-summary-state/rail-summary-state.ts"
import type { SideChatAction, SideChatSnapshot } from "../application/side-chat-state/side-chat-state.ts"
import { renderBackgroundTaskTab } from "./background-task-tab/background-task-tab.ts"
import { presentContextBreakdown } from "./context-breakdown-view/context-breakdown-view.ts"
import { renderFileTab, type FileTabControls } from "./file-tab/file-tab.ts"
import { renderExplorerDetail, type ExplorerDetailControls } from "./left-snapshot/explorer-detail.ts"
import { presentPullRequest } from "./pull-request-view/pull-request-view.ts"
import { RAIL_CARD_INSET, renderRailCard, renderRailRule, renderRailTabs, type PaneLayout, type TerminalElements, type TerminalNode } from "./rail-chrome.ts"
import { presentRail, type ContextDetail, type EnvironmentDetail, type LineDiff } from "./rail-view/rail-view.ts"
import { renderSideChat, SIDE_CHAT_LABEL } from "./side-chat/side-chat.ts"
import { renderSubagentTab, type SubagentTabControls } from "./subagent-tab/subagent-tab.ts"

type ContextView = ReturnType<typeof presentContextBreakdown>
type ContextControls = { snapshot: ContextBreakdownSnapshot; dispatch(action: ContextAction): void }
type ChangesControls = {
  pullRequest: PullRequestSnapshot
  openLocalDiff?: () => Promise<void>
  openChangedFiles?: () => Promise<void>
}
type OverviewControls = {
  context?: ContextControls
  changes?: ChangesControls
  openTerminal?: () => Promise<void>
  openLeftExplorer?: () => Promise<void>
  explorerDetail?: ExplorerDetailControls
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

const SECTION_COLORS = { environment: "suggestion", context: "planMode", changes: "warning" } as const
const CATEGORY_COLORS = { used: SECTION_COLORS.context, buffer: "warning", free: "inactive", deferred: "inactive" } as const
const CONTEXT_CATEGORIES = [["used", "使用"], ["buffer", "予約"], ["free", "空き"]] as const

function diffRuns({ Text }: TerminalElements, { added, deleted }: LineDiff) {
  return [
    Text({ color: "text", backgroundColor: "diffAdded", weight: "semibold", children: [`+${added}`] }),
    Text({ dimColor: true, children: [" / "] }),
    Text({ color: "text", backgroundColor: "diffRemoved", weight: "semibold", children: [`−${deleted}`] }),
  ]
}

function renderContextCategories(
  { Box, Text }: TerminalElements,
  categories: ContextView["categories"],
  grouped: boolean,
) {
  if (!grouped) {
    return categories.map(({ kind, text }) => Text({ color: CATEGORY_COLORS[kind], wrap: "truncate-middle", children: [text] }))
  }
  return CONTEXT_CATEGORIES.flatMap(([kind, label]) => categories.filter((category) => category.kind === kind).map(({ text }, index) =>
    Box({ flexDirection: "row", gap: 1, children: [
      Box({ width: 4, flexShrink: 0, children: [
        ...(index === 0 ? [Text({ color: CATEGORY_COLORS[kind], weight: "semibold", children: [label] })] : []),
      ] }),
      Box({ flexGrow: 1, flexShrink: 1, minWidth: 0, children: [
        Text({ wrap: "truncate-middle", children: [text] }),
      ] }),
    ] }),
  ))
}

function renderContextDetails(
  { Box, Text, Button }: TerminalElements,
  view: ContextView,
  dispatch: ContextControls["dispatch"],
  categories: TerminalNode[],
): TerminalNode[] {
  const rows: TerminalNode[] = []
  if (view.bar.length > 0) {
    rows.push(Box({ flexDirection: "row", children: view.bar.map(({ kind, cells }) =>
      Text({ color: CATEGORY_COLORS[kind], children: ["█".repeat(cells)] }),
    ) }))
  }
  rows.push(...categories)
  if (view.deferred.length > 0) {
    rows.push(Text({ weight: "bold", wrap: "truncate-end", children: ["遅延読み込み（使用量に含めない）"] }))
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

function renderContextControls(
  ui: TerminalElements,
  controls: ContextControls | undefined,
  view: ContextView | null,
  grouped: boolean,
): TerminalNode[] {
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
    rows.push(...renderContextDetails(ui, view, dispatch, renderContextCategories(ui, view.categories, grouped)))
  }
  return rows
}

function renderPullRequestRows(
  ui: TerminalElements,
  pullRequest: PullRequestSnapshot | undefined,
  { placement, columns }: PaneLayout,
): TerminalNode[] {
  if (!pullRequest) {
    return []
  }
  const { Box, Link, Text } = ui
  if (pullRequest.kind === "none" && placement === "dock") {
    return [Text({ dimColor: true, wrap: "truncate-end", children: ["このブランチにPRはありません"] })]
  }
  if (pullRequest.kind === "unavailable") {
    return [Text({ dimColor: true, children: ["PR を取得できません"] })]
  }
  if (pullRequest.kind !== "found") {
    return []
  }
  const view = presentPullRequest(pullRequest.request)
  const id = Text({ color: "suggestion", weight: "semibold", underline: true, children: [view.id] })
  // 非対応端末が補う URL は次の行に折り返し、番号の行だけを表示する。
  const number = Box({ width: view.id.length, height: 1, flexShrink: 0, overflow: "hidden", children: [
    Text({ wrap: "wrap", children: [Link({ href: view.url, children: [id] })] }),
  ] })
  const checks = Text({ color: view.checks.color, children: [view.checks.label] })
  const stats = diffRuns(ui, view.lineDiff)
  if (placement === "inline") {
    return [Box({ flexDirection: "row", gap: 1, children: [
      number,
      Text({ wrap: "truncate-end", children: ["· ", ...stats, " · ", checks] }),
    ] })]
  }
  const phase = Text({ color: view.phase.color, children: [view.phase.label] })
  return [
    renderRailRule(ui, columns),
    Box({ flexDirection: "row", gap: 1, justifyContent: "space-between", children: [number, phase] }),
    Text({ wrap: "truncate-end", children: [view.title] }),
    Box({ flexDirection: "row", gap: 1, justifyContent: "space-between", children: [
      Text({ wrap: "truncate-end", children: ["PR差分 ", ...stats] }), checks,
    ] }),
  ]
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
      Box({ width: 9, flexShrink: 0, children: [caption] }),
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
  const percent = Text({ color: SECTION_COLORS.context, weight: "semibold", children: [`${context.percent}%`] })
  const tokens = Text({ dimColor: true, wrap: "truncate-end", children: [context.tokens] })
  return [
    Box({ flexDirection: columns >= 32 ? "row" : "column", justifyContent: "space-between", children: [percent, tokens] }),
    Box({ flexDirection: "row", children: [
      ...(used > 0 ? [Text({ color: CATEGORY_COLORS.used, children: ["━".repeat(used)] })] : []),
      ...(used < width ? [Text({ color: "subtle", children: ["━".repeat(width - used)] })] : []),
    ] }),
  ]
}

function renderOverviewCard(
  ui: TerminalElements,
  label: string,
  color: Color,
  rows: TerminalNode[],
) {
  return renderRailCard(ui, [ui.Text({ color, weight: "semibold", children: [label] }), ...rows])
}

function renderLocalDiff(
  ui: TerminalElements,
  { placement, columns }: PaneLayout,
  openLocalDiff: ChangesControls["openLocalDiff"],
  lineDiff: LineDiff | undefined,
): TerminalNode[] {
  const { Box, Button, Text } = ui
  const dock = placement === "dock"
  const action = openLocalDiff ? Button({
    key: "session-rail-local-diff", label: dock ? "ローカル差分 (/diff)" : "ローカル差分を開く (/diff)",
    plain: true, onPress: openLocalDiff,
  }) : null
  if (!dock) {
    return action ? [action] : []
  }
  const title = action ?? Text({ children: ["ローカル差分"] })
  if (!lineDiff) {
    return [title]
  }
  const stats = Text({ wrap: "truncate-end", children: diffRuns(ui, lineDiff) })
  if (columns < 32) {
    return [title, stats]
  }
  return [Box({ flexDirection: "row", gap: 1, justifyContent: "space-between", children: [title, stats] })]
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
  const dock = placement === "dock"
  const bodyColumns = dock ? Math.max(0, columns - RAIL_CARD_INSET) : columns
  const bodyLayout = { placement, columns: bodyColumns }
  const contextControls = controls?.context
  const view = contextControls?.snapshot.kind === "ready" ? presentContextBreakdown(contextControls.snapshot, bodyColumns) : null
  const contextRows = renderContextControls(ui, contextControls, view, dock)
  const prRows = renderPullRequestRows(ui, controls?.changes?.pullRequest, bodyLayout)
  const { lineDiff } = changes.detail
  const diffRows = renderLocalDiff(ui, bodyLayout, controls?.changes?.openLocalDiff, lineDiff)
  const actions: TerminalNode[] = []
  if (dock && controls?.openLeftExplorer) {
    actions.push(Button({
      key: "session-rail-left-explorer",
      label: "左に探索一覧 (tmux)",
      plain: true,
      onPress: controls.openLeftExplorer,
    }))
  }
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

  if (!dock) {
    function summary(label: string, color: Color, ...values: (string | TerminalNode)[]) {
      return Text({ wrap: "truncate-middle", children: [Text({ color, children: [label] }), "  ", ...values] })
    }
    const lines = lineDiff ? [...diffRuns(ui, lineDiff), ` · 未追跡 ${lineDiff.untracked}件`] : [changes.compact]
    const rows = [
      summary(environment.label, SECTION_COLORS.environment, environment.compact),
      summary(context.label, SECTION_COLORS.context, view?.overview ?? context.compact),
      summary(changes.label, SECTION_COLORS.changes, ...lines),
    ]
    return Box({ flexDirection: "column", children: [...rows, ...actions, ...diffRows, ...prRows, ...contextRows] })
  }

  const contextSummary = view
    ? [Text({ color: SECTION_COLORS.context, wrap: "truncate-end", children: [view.compactOverview] })]
    : renderContextSummary(ui, context.detail, bodyColumns)
  const changesSummary = [...diffRows, Text({ dimColor: true, wrap: "truncate-end", children: [changes.detail.summary] })]
  if (changes.detail.note) {
    changesSummary.push(Text({ dimColor: true, wrap: "truncate-end", children: [changes.detail.note] }))
  }
  const openChangedFiles = controls?.changes?.openChangedFiles
  if (openChangedFiles) {
    changesSummary.push(Button({
      key: "session-rail-left-changes",
      label: "左に変更一覧 (tmux)",
      plain: true,
      onPress: openChangedFiles,
    }))
  }
  return Box({ flexDirection: "column", gap: 1, children: [
    renderOverviewCard(ui, environment.label, SECTION_COLORS.environment, renderEnvironment(ui, environment.detail, bodyColumns)),
    renderOverviewCard(ui, context.label, SECTION_COLORS.context, [...contextSummary, ...contextRows]),
    renderOverviewCard(ui, changes.label, SECTION_COLORS.changes, [...changesSummary, ...prRows]),
    ...(actions.length > 0 ? [Box({ flexDirection: "column", children: actions })] : []),
  ] })
}

function renderTabBody(ui: TerminalElements, layout: PaneLayout, snapshot: RailSnapshot, controls?: RailControls) {
  if (controls?.explorerDetail && (controls.sideChat?.snapshot.kind ?? "closed") === "closed") {
    return renderExplorerDetail(ui, controls.explorerDetail, layout)
  }
  const tabs = controls?.tabs
  switch (tabs?.active) {
    case "files":
      return renderFileTab(ui, tabs.files, layout)
    case "subagents":
      return renderSubagentTab(ui, tabs.subagents, layout)
    case "tasks":
      return renderBackgroundTaskTab(ui, tabs.backgroundTasks, layout)
    default:
      return renderOverview(ui, layout, snapshot, controls)
  }
}

export function renderRailPane(ui: TerminalElements, layout: PaneLayout, snapshot: RailSnapshot, controls?: RailControls) {
  const { Box, Text } = ui
  const paddingX = layout.columns >= 20 ? 1 : 0
  const content = { ...layout, columns: Math.max(0, layout.columns - paddingX * 2) }
  const dock = layout.placement === "dock"
  const showingOverview = !controls?.explorerDetail && (controls?.tabs.active ?? "overview") === "overview" && (controls?.sideChat?.snapshot.kind ?? "closed") === "closed"
  const rows: TerminalNode[] = []
  if (dock) {
    rows.push(Box({ paddingX, marginBottom: 1, children: [Text({ weight: "semibold", children: ["セッション"] })] }))
  }
  if (controls) {
    // タブラベルの左右に余白があるので、外側の余白は重ねない。
    rows.push(renderRailTabs(ui, layout.columns, controls.tabs))
  }
  // インラインはホストの枠があり、操作ボタンを初期表示の行数に収める。
  rows.push(Box({ flexDirection: "column", paddingX, children: [
    ...(dock && !showingOverview ? [renderRailRule(ui, content.columns)] : []),
    renderTabBody(ui, content, snapshot, controls),
  ] }))
  return Box({ flexDirection: "column", children: rows })
}
