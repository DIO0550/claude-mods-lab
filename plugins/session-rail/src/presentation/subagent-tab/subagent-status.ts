import type { SubagentStatus } from "../../domain/subagent/subagent.ts"

export const SUBAGENT_STATUS = {
  pending: { label: "開始待ち", color: "warning" },
  running: { label: "実行中", color: "planMode" },
  waiting: { label: "処理待ち", color: "warning" },
  idle: { label: "待機中", color: "inactive" },
  completed: { label: "完了", color: "success" },
  failed: { label: "失敗", color: "error" },
  killed: { label: "停止", color: "inactive" },
  unknown: { label: "状態不明", color: "inactive" },
} as const satisfies Record<SubagentStatus, { label: string; color: string }>
