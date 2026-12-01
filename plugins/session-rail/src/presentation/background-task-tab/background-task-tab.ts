import type { Elements } from "claude-code"
import type { BackgroundTaskSnapshot } from "../../application/background-task-state/background-task-state.ts"
import type { PaneLayout } from "../rail-chrome.ts"

const KIND_LABELS = { shell: "シェル", monitor: "監視", workflow: "ワークフロー", mcp: "MCP" }
const STATUS_LABELS = { pending: "待機中", running: "実行中" }
const STATUS_COLUMNS = 6
const KIND_COLUMNS = 12
const MIN_ALIGNED_COLUMNS = 32

export function renderBackgroundTaskTab(
  { Box, Text }: Pick<Elements["terminal"], "Box" | "Text">,
  snapshot: BackgroundTaskSnapshot,
  { placement, columns }: PaneLayout,
) {
  const title = Text({ weight: "semibold", children: ["バックグラウンドタスク"] })
  if (snapshot.kind === "not-observed") {
    return Box({ flexDirection: "column", children: [title, Text({ dimColor: true, children: ["応答終了時の一覧をまだ受け取っていません"] })] })
  }
  if (snapshot.kind === "unavailable") {
    return Box({ flexDirection: "column", children: [title, Text({ dimColor: true, children: ["タスク一覧を取得できません"] })] })
  }
  const aligned = placement === "dock" && columns >= MIN_ALIGNED_COLUMNS
  const rows = snapshot.tasks.map((task) => {
    const status = STATUS_LABELS[task.status]
    const kind = KIND_LABELS[task.kind]
    if (!aligned) {
      return Text({ wrap: "truncate-middle", children: [`${status} · ${kind} · ${task.description}`] })
    }
    return Box({ flexDirection: "row", gap: 1, children: [
      Box({ width: STATUS_COLUMNS, flexShrink: 0, children: [
        Text({ color: task.status === "running" ? "planMode" : "warning", weight: "semibold", children: [status] }),
      ] }),
      Box({ width: KIND_COLUMNS, flexShrink: 0, children: [Text({ dimColor: true, children: [kind] })] }),
      Box({ flexGrow: 1, flexShrink: 1, minWidth: 0, children: [
        Text({ wrap: "truncate-end", children: [task.description] }),
      ] }),
    ] })
  })
  if (rows.length === 0) {
    rows.push(Text({ dimColor: true, children: ["対象のタスクはありません"] }))
  }
  return Box({ flexDirection: "column", children: [
    title,
    Text({ dimColor: true, children: ["直近の応答終了時点"] }),
    ...rows,
  ] })
}
