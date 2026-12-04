import type { ExplorerDetail, ExplorerFileView } from "../../application/read-left-explorer/explorer-navigation.ts"
import type { DiffPart } from "../../domain/worktree-files/file-diff.ts"
import { filePreviewRows } from "../file-tab/file-tab.ts"
import { renderRailCard, type PaneLayout, type TerminalElements } from "../rail-chrome.ts"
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
  const back = Button({ key: "session-rail-close-explorer-detail", label: "‹ 元の表示へ", plain: true, onPress: close })
  const content = detail.kind === "file" ? renderFile(ui, detail, controls) : renderAgent(ui, detail.agent)
  if (placement !== "dock") {
    return Box({ flexDirection: "column", children: [back, ...content] })
  }
  return Box({ flexDirection: "column", children: [back, renderRailCard(ui, content, { marginTop: 1 })] })
}

function renderFile(
  ui: TerminalElements,
  detail: Extract<ExplorerDetail, { kind: "file" }>,
  { fileView, selectFileView }: ExplorerDetailControls,
) {
  const { Text, Button, Box } = ui
  const tab = (kind: ExplorerFileView["kind"], label: string) => {
    const selected = kind === fileView.kind
    return Button({
      key: "session-rail-explorer-" + kind, label, dimColor: !selected, plain: true,
      children: [Text({
        backgroundColor: selected ? "claude" : undefined,
        color: selected ? "#171717" : undefined,
        children: [" " + label + " "],
      })],
      onPress: () => selectFileView(kind),
    })
  }
  const content = fileView.kind === "diff" ? renderDiff(ui, fileView.value) : filePreviewRows(ui, detail.value
    ? { kind: "ready", path: detail.path, value: detail.value }
    : { kind: "unavailable", path: detail.path }, "")
  return [
    Text({ wrap: "truncate-middle", weight: "semibold", children: [oneLine(detail.path)] }),
    Box({ flexDirection: "row", gap: 1, children: [tab("body", "本文"), tab("diff", "差分")] }),
    ...content,
  ]
}

function diffPart({ Text }: TerminalElements, title: string, part: DiffPart, plainAdditions = false) {
  let inHunk = plainAdditions
  const rows = [Text({ color: "suggestion", weight: "semibold", children: [title] })]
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
      color: hunk ? "suggestion" : undefined,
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
  if (!hasPatch(staged) && !hasPatch(unstaged)) {
    return info("このファイルに差分はありません")
  }
  return [
    ...(hasPatch(unstaged) ? diffPart(ui, "未ステージ", unstaged) : []),
    ...(hasPatch(staged) ? diffPart(ui, "ステージ済み", staged) : []),
  ]
}

function renderAgent({ Text }: TerminalElements, agent: Extract<ExplorerDetail, { kind: "agent" }>["agent"]) {
  const item = presentSubagent(agent, true)
  return [
    Text({ color: item.status.color, wrap: "truncate-middle", weight: "semibold", children: [item.title] }),
    Text({ wrap: "truncate-middle", children: [item.task] }),
    ...item.details.map((line) => Text({ wrap: "truncate-middle", children: [line] })),
  ]
}
