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

const MAX_LINK_HREF_LENGTH = 2048

function renderContextBar({ Box, Text }: TerminalElements, bar: ContextView["bar"]) {
  return Box({ flexDirection: "row", children: bar.map(({ kind, cells }) =>
    Text({ color: CATEGORY_COLORS[kind], children: ["█".repeat(cells)] }),
  ) })
}

function renderContextDetails(
  ui: TerminalElements,
  view: ContextView,
  dispatch: ContextControls["dispatch"],
  categories: TerminalNode[],
  grouped: boolean,
): TerminalNode[] {
  const { Box, Text, Button } = ui
  const rows: TerminalNode[] = []
  if (!grouped && view.bar.length > 0) {
    rows.push(renderContextBar(ui, view.bar))
  }
  rows.push(...categories)
  if (view.deferred.length > 0) {
    const deferredRows = [
      Text({ weight: "semibold", wrap: "truncate-end", children: ["遅延読み込み（使用量に含めない）"] }),
      ...view.deferred.map((text) => Text({ color: CATEGORY_COLORS.deferred, wrap: "truncate-middle", children: [text] })),
    ]
    if (grouped) {
      rows.push(Box({ flexDirection: "column", marginTop: 1, children: deferredRows }))
    } else {
      rows.push(...deferredRows)
    }
  }
  const groupRows: TerminalNode[] = []
  for (const group of view.groups) {
    const key = `session-rail-context-${group.kind}`
    groupRows.push(Button({ key, label: group.label, plain: true, onPress: () => dispatch({ kind: "toggle-group", group: group.kind }) }))
    const detailRows: TerminalNode[] = group.lines.map((text) => Text({ wrap: "truncate-middle", children: [text] }))
    if (group.range) {
      detailRows.push(Text({ dimColor: true, children: [group.range] }))
    }
    const pageButtons: TerminalNode[] = []
    if (group.hasPrevious) {
      pageButtons.push(Button({ key: `${key}-prev`, label: "‹ 前の項目", plain: true, dimColor: true, onPress: () => dispatch({ kind: "page-group", group: group.kind, direction: -1 }) }))
    }
    if (group.hasNext) {
      pageButtons.push(Button({ key: `${key}-next`, label: "次の項目 ›", plain: true, dimColor: true, onPress: () => dispatch({ kind: "page-group", group: group.kind, direction: 1 }) }))
    }
    if (pageButtons.length > 0) {
      detailRows.push(Box({ flexDirection: "row", gap: 2, children: pageButtons }))
    }
    if (detailRows.length > 0) {
      groupRows.push(Box({ flexDirection: "column", marginLeft: 2, children: detailRows }))
    }
  }
  if (groupRows.length > 0) {
    if (grouped) {
      rows.push(Box({ flexDirection: "column", marginTop: 1, children: groupRows }))
    } else {
      rows.push(...groupRows)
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
    rows.push(...renderContextDetails(ui, view, dispatch, renderContextCategories(ui, view.categories, grouped), grouped))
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
    return [Text({ dimColor: true, wrap: "truncate-end", children: ["PR を取得できません"] })]
  }
  if (pullRequest.kind !== "found") {
    return []
  }
  const view = presentPullRequest(pullRequest.request)
  const hasLink = view.url.length <= MAX_LINK_HREF_LENGTH
  const id = Text({ color: "suggestion", weight: "semibold", underline: hasLink, children: [view.id] })
  // 非対応端末が補う URL は次の行に折り返し、番号の行だけを表示する。
  const number = hasLink ? Box({ width: view.id.length, height: 1, flexShrink: 0, overflow: "hidden", children: [
    Text({ wrap: "wrap", children: [Link({ href: view.url, children: [id] })] }),
  ] }) : Box({ flexShrink: 0, children: [id] })
  const checks = Text({ color: view.checks.color, children: [view.checks.label] })
  const stats = diffRuns(ui, view.lineDiff)
  if (placement === "inline") {
    return [Box({ flexDirection: "row", gap: 1, children: [
      number,
      Box({ flexShrink: 1, minWidth: 0, children: [
        Text({ wrap: "truncate-end", children: ["· ", ...stats, " · ", checks] }),
      ] }),
    ] })]
  }
  const phase = Text({ color: view.phase.color, children: [view.phase.label] })
  const prDiff = Text({ wrap: "truncate-end", children: ["PR差分 ", ...stats] })
  const header = columns < 22
    ? [number, phase]
    : [Box({ flexDirection: "row", gap: 1, justifyContent: "space-between", children: [
      number,
      Box({ flexShrink: 0, children: [phase] }),
    ] })]
  const footer = columns < 34
    ? [prDiff, checks]
    : [Box({ flexDirection: "row", gap: 1, justifyContent: "space-between", children: [
      Box({ flexShrink: 1, minWidth: 0, children: [prDiff] }),
      Box({ flexShrink: 0, children: [checks] }),
    ] })]
  return [
    renderRailRule(ui, columns),
    ...header,
    Text({ wrap: "truncate-end", children: [view.title] }),
    ...footer,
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
  const summaryRow = columns >= 32
    ? Box({ flexDirection: "row", gap: 1, justifyContent: "space-between", children: [
      Box({ flexShrink: 0, children: [percent] }),
      Box({ flexShrink: 1, minWidth: 0, children: [tokens] }),
    ] })
    : Box({ flexDirection: "column", children: [percent, tokens] })
  return [
    summaryRow,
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
  return [Box({ flexDirection: "row", gap: 1, justifyContent: "space-between", children: [
    Box({ flexShrink: 0, children: [title] }),
    Box({ flexShrink: 1, minWidth: 0, children: [stats] }),
  ] })]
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
    ? [
      Text({ color: SECTION_COLORS.context, wrap: "truncate-end", children: [view.compactOverview] }),
      ...(view.bar.length > 0 ? [renderContextBar(ui, view.bar)] : []),
    ]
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

function isSideChatVisible(controls?: RailControls) {
  return (controls?.tabs.active ?? "overview") === "overview" && (controls?.sideChat?.snapshot.kind ?? "closed") !== "closed"
}

function renderTabBody(ui: TerminalElements, layout: PaneLayout, snapshot: RailSnapshot, controls?: RailControls) {
  if (controls?.explorerDetail && !isSideChatVisible(controls)) {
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
  const showingOverview = !controls?.explorerDetail && (controls?.tabs.active ?? "overview") === "overview" && !isSideChatVisible(controls)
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
