import type { Elements } from "claude-code"
import type { BackgroundTaskSnapshot } from "../../application/background-task-state/background-task-state.ts"

const KIND_LABELS = { shell: "シェル", monitor: "監視", workflow: "ワークフロー", mcp: "MCP" }
const STATUS_LABELS = { pending: "待機中", running: "実行中" }

export function renderBackgroundTaskTab(
  { Box, Text }: Pick<Elements["terminal"], "Box" | "Text">,
  snapshot: BackgroundTaskSnapshot,
) {
  const title = Text({ weight: "semibold", children: ["バックグラウンドタスク"] })
  if (snapshot.kind === "not-observed") {
    return Box({ flexDirection: "column", children: [title, Text({ dimColor: true, children: ["応答終了時の一覧をまだ受け取っていません"] })] })
  }
  if (snapshot.kind === "unavailable") {
    return Box({ flexDirection: "column", children: [title, Text({ dimColor: true, children: ["タスク一覧を取得できません"] })] })
  }
  const rows = snapshot.tasks.map((task) => Text({
    wrap: "truncate-middle",
    children: [`${STATUS_LABELS[task.status]} · ${KIND_LABELS[task.kind]} · ${task.description}`],
  }))
  if (rows.length === 0) {
    rows.push(Text({ dimColor: true, children: ["対象のタスクはありません"] }))
  }
  return Box({ flexDirection: "column", children: [
    title,
    Text({ dimColor: true, children: ["直近の応答終了時点"] }),
    ...rows,
  ] })
}
