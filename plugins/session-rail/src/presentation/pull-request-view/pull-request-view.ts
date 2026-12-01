import type { PullRequest } from "../../domain/pull-request/pull-request.ts"
import { oneLine } from "../rail-view/rail-view.ts"

const PHASE = {
  open: { label: "オープン", color: "planMode" },
  draft: { label: "ドラフト", color: "inactive" },
  merged: { label: "マージ済み", color: "merged" },
  closed: { label: "クローズ済み", color: "error" },
} as const
const CHECKS = {
  success: { label: "CI 成功", color: "success" },
  failure: { label: "CI 失敗", color: "error" },
  running: { label: "CI 実行中", color: "warning" },
  none: { label: "CI チェックなし", color: "inactive" },
  skipped: { label: "CI スキップ", color: "inactive" },
  unavailable: { label: "CI 取得不可", color: "inactive" },
} as const

export function presentPullRequest(request: PullRequest) {
  const { number, url, additions, deletions, phase, ci } = request
  return {
    url,
    id: `PR #${number}`,
    title: oneLine(request.title),
    phase: PHASE[phase],
    lineDiff: { added: additions, deleted: deletions },
    checks: CHECKS[ci],
  }
}
