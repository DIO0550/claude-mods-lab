import type { Elements } from "claude-code"
import type { SubagentAction, SubagentListSnapshot } from "../../application/subagent-list-state/subagent-list-state.ts"
import type { Subagent } from "../../domain/subagent/subagent.ts"
import { renderRailCard, type PaneLayout } from "../rail-chrome.ts"
import { oneLine } from "../rail-view/rail-view.ts"

export type SubagentTabControls = { snapshot: SubagentListSnapshot; dispatch(action: SubagentAction): void }

const STATUS = {
  pending: { label: "開始待ち", color: "warning" },
  running: { label: "実行中", color: "planMode" },
  waiting: { label: "処理待ち", color: "warning" },
  idle: { label: "待機中", color: "inactive" },
  completed: { label: "完了", color: "success" },
  failed: { label: "失敗", color: "error" },
  killed: { label: "停止", color: "inactive" },
  unknown: { label: "状態不明", color: "inactive" },
} as const

export function presentSubagent(agent: Subagent, expanded: boolean) {
  const indicator = expanded ? "▾" : "▸"
  const name = oneLine(agent.name)
  const status = STATUS[agent.status]
  const title = `${indicator} ${status.label} · ${name}`
  const task = agent.task ? `タスク ${oneLine(agent.task)}` : "タスク未設定"
  const details: string[] = []
  if (expanded) {
    if (agent.type) {
      details.push(`種別 ${oneLine(agent.type)}`)
    }
    if (agent.progress) {
      details.push(`進捗 ${oneLine(agent.progress)}`)
    }
    details.push(`ID ${oneLine(agent.id)}`)
  }
  return { title, nameLabel: `${indicator} ${name}`, status, task, details }
}

export function renderSubagentTab(
  { Box, Button, Text }: Pick<Elements["terminal"], "Box" | "Button" | "Text">,
  { snapshot, dispatch }: SubagentTabControls,
  { placement }: PaneLayout,
) {
  const refresh = Button({ key: "session-rail-subagents-refresh", label: "一覧を更新", plain: true, dimColor: true, onPress: () => dispatch({ kind: "refresh" }) })
  if (snapshot.kind !== "ready") {
    const message = snapshot.kind === "loading" ? "サブエージェントを取得中" : "サブエージェント一覧を取得できません"
    return Box({ flexDirection: "column", children: [Text({ dimColor: true, children: [message] }), refresh] })
  }
  if (snapshot.agents.length === 0) {
    return Box({ flexDirection: "column", children: [Text({ dimColor: true, children: ["サブエージェントはいません"] }), refresh] })
  }

  const rows = snapshot.agents.map((agent) => {
    const expanded = snapshot.expandedId === agent.id
    const row = presentSubagent(agent, expanded)
    const framed = placement === "dock"
    const label = framed ? row.nameLabel : row.title
    const toggle = Button({
      key: `session-rail-subagent-${agent.id}`, label, plain: true,
      ...(framed ? { children: [Text({ wrap: "truncate-middle", children: [label] })] } : {}),
      onPress: () => dispatch({ kind: "toggle-details", agentId: agent.id }),
    })
    if (framed) {
      const { color, label: status } = row.status
      const heading = Box({ flexDirection: "row", gap: 1, justifyContent: "space-between", children: [
        Box({ flexShrink: 1, minWidth: 0, children: [toggle] }),
        Box({ flexShrink: 0, children: [Text({ color, weight: "semibold", children: [`● ${status}`] })] }),
      ] })
      return renderRailCard({ Box }, [
        heading,
        Text({ dimColor: true, wrap: "truncate-middle", children: [row.task] }),
        ...row.details.map((text) => Text({ wrap: "truncate-middle", children: [text] })),
      ], { borderColor: expanded ? "planMode" : "subtle", marginTop: 1 })
    }
    return Box({ flexDirection: "column", children: [
      toggle,
      Text({ dimColor: true, wrap: expanded ? "wrap" : "truncate-middle", children: [row.task] }),
      ...row.details.map((text) => Text({ children: [text] })),
    ] })
  })
  return Box({ flexDirection: "column", children: [
    Text({ weight: "semibold", children: [`サブエージェント ${snapshot.agents.length}件`] }), refresh, ...rows,
  ] })
}
