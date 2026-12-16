import type { ExplorerDetail, ExplorerFileView } from "../../application/read-left-explorer/explorer-navigation.ts"
import type { DiffPart } from "../../domain/worktree-files/file-diff.ts"
import { filePreviewRows } from "../file-tab/file-tab.ts"
import { renderRailCard, renderTabLabel, type PaneLayout, type TerminalElements } from "../rail-chrome.ts"
import { oneLine } from "../rail-view/rail-view.ts"
import { presentSubagent } from "../subagent-tab/subagent-tab.ts"

export type ExplorerDetailControls = {
  detail: ExplorerDetail
  fileView: ExplorerFileView
  selectFileView(kind: ExplorerFileView["kind"]): Promise<void>
  close(): void
}

export function renderExplorerDetail(ui: TerminalElements, controls: ExplorerDetailControls, { placement }: PaneLayout) {
  const { detail, close } = controls
  const { Box, Button } = ui
  const dock = placement === "dock"
  const back = Button({ key: "session-rail-close-explorer-detail", label: "‹ 元の表示へ", plain: true, onPress: close })
  const content = detail.kind === "file" ? renderFile(ui, detail, controls, dock) : renderAgent(ui, detail.agent, dock)
  if (!dock) {
    return Box({ flexDirection: "column", children: [back, ...content] })
  }
  return Box({ flexDirection: "column", children: [back, renderRailCard(ui, content, { marginTop: 1 })] })
}

function renderFile(
  ui: TerminalElements,
  detail: Extract<ExplorerDetail, { kind: "file" }>,
  { fileView, selectFileView }: ExplorerDetailControls,
  dock: boolean,
) {
  const { Text, Button, Box } = ui
  const tab = (kind: ExplorerFileView["kind"], label: string) => {
    const selected = kind === fileView.kind
    return Button({
      key: "session-rail-explorer-" + kind, label, dimColor: !selected, plain: true,
      children: [renderTabLabel(ui, label, selected)],
      onPress: () => selectFileView(kind),
    })
  }
  const content = fileView.kind === "diff" ? renderDiff(ui, fileView.value) : filePreviewRows(ui, detail.value
    ? { kind: "ready", path: detail.path, value: detail.value }
    : { kind: "unavailable", path: detail.path }, "")
  return [
    Text({ wrap: "truncate-middle", weight: "semibold", children: [oneLine(detail.path)] }),
    Box({ flexDirection: "row", gap: 1, marginTop: dock ? 1 : 0, children: [tab("body", "本文"), tab("diff", "差分")] }),
    Box({ flexDirection: "column", marginTop: dock ? 1 : 0, children: content }),
  ]
}

function diffPart({ Box, Text }: TerminalElements, title: string, part: DiffPart, plainAdditions = false, spaced = false) {
  let inHunk = plainAdditions
  const heading = Text({ color: "suggestion", weight: "semibold", children: [title] })
  const rows = [spaced ? Box({ marginTop: 1, children: [heading] }) : heading]
  for (const line of part.lines) {
    const hunk = line.startsWith("@@")
    if (hunk) {
      inHunk = true
    }
    const added = inHunk && line.startsWith("+")
    const removed = inHunk && line.startsWith("-")
    const backgroundColor = added ? "diffAdded" : undefined
    rows.push(Text({
      wrap: "truncate-end",
      color: hunk ? "suggestion" : (added || removed) ? "text" : undefined,
      backgroundColor: removed ? "diffRemoved" : backgroundColor,
      dimColor: !inHunk,
      children: [oneLine(line.replaceAll("\t", "    ")) || " "],
    }))
  }
  if (part.truncated) {
    rows.push(Text({ dimColor: true, children: ["先頭部分のみ表示"] }))
  }
  return rows
}

function renderDiff(ui: TerminalElements, value: Extract<ExplorerFileView, { kind: "diff" }>["value"]) {
  const { Text } = ui
  const info = (message: string) => [Text({ dimColor: true, children: [message] })]
  if (value === "loading") {
    return info("差分を取得中")
  }
  if (value === "unavailable") {
    return info("差分を取得できません")
  }
  if (value.kind === "untracked") {
    if (!value.content) {
      return info("未追跡 · テキスト差分なし")
    }
    return diffPart(ui, "未追跡", value.content, true)
  }
  const { staged, unstaged } = value
  const hasPatch = (part: DiffPart) => part.lines.length > 0 || part.truncated
  const hasUnstaged = hasPatch(unstaged)
  const hasStaged = hasPatch(staged)
  if (!hasStaged && !hasUnstaged) {
    return info("このファイルに差分はありません")
  }
  return [
    ...(hasUnstaged ? diffPart(ui, "未ステージ", unstaged) : []),
    ...(hasStaged ? diffPart(ui, "ステージ済み", staged, false, hasUnstaged) : []),
  ]
}

function renderAgent({ Box, Text }: TerminalElements, agent: Extract<ExplorerDetail, { kind: "agent" }>["agent"], dock: boolean) {
  const item = presentSubagent(agent, true)
  const name = oneLine(agent.name)
  const heading = dock ? Box({ flexDirection: "row", gap: 1, justifyContent: "space-between", children: [
    Box({ flexShrink: 1, minWidth: 0, children: [Text({ weight: "semibold", wrap: "truncate-middle", children: [name] })] }),
    Box({ flexShrink: 0, children: [Text({ color: item.status.color, weight: "semibold", children: [`● ${item.status.label}`] })] }),
  ] }) : Text({ color: item.status.color, wrap: "truncate-middle", weight: "semibold", children: [`${item.status.label} · ${name}`] })
  return [
    heading,
    Text({ dimColor: true, wrap: "wrap", children: [item.task] }),
    ...item.details.map((line) => Text({ wrap: "wrap", children: [line] })),
  ]
}
