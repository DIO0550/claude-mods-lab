import type { ExplorerDetail } from "../../application/read-left-explorer/explorer-navigation.ts"
import { filePreviewRows } from "../file-tab/file-tab.ts"
import { renderRailCard, type PaneLayout, type TerminalElements } from "../rail-chrome.ts"
import { oneLine } from "../rail-view/rail-view.ts"
import { presentSubagent } from "../subagent-tab/subagent-tab.ts"

export type ExplorerDetailControls = { detail: ExplorerDetail; close(): void }

export function renderExplorerDetail(ui: TerminalElements, { detail, close }: ExplorerDetailControls, { placement }: PaneLayout) {
  const { Box, Button, Text } = ui
  const back = Button({ key: "session-rail-close-explorer-detail", label: "‹ 元の表示へ", plain: true, onPress: close })
  const content = detail.kind === "file" ? [
    Text({ wrap: "truncate-middle", weight: "semibold", children: [oneLine(detail.path)] }),
    Text({ dimColor: true, children: ["プレビュー · 読み取り専用"] }),
    ...filePreviewRows(ui, { ...detail, kind: "ready" }, ""),
  ] : renderAgent(ui, detail.agent)
  if (placement !== "dock") {
    return Box({ flexDirection: "column", children: [back, ...content] })
  }
  return Box({ flexDirection: "column", children: [back, renderRailCard(ui, content, { marginTop: 1 })] })
}

function renderAgent({ Text }: TerminalElements, agent: Extract<ExplorerDetail, { kind: "agent" }>["agent"]) {
  const item = presentSubagent(agent, true)
  return [
    Text({ color: item.status.color, wrap: "truncate-middle", weight: "semibold", children: [item.title] }),
    Text({ wrap: "truncate-middle", children: [item.task] }),
    ...item.details.map((line) => Text({ wrap: "truncate-middle", children: [line] })),
  ]
}
