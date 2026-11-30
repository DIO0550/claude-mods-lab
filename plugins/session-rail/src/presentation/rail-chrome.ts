import type { Elements } from "claude-code"
import type { RailTab } from "../application/rail-summary-state/rail-summary-state.ts"

export type TerminalElements = Pick<Elements["terminal"], "Box" | "Text" | "Button" | "Link" | "Input">
export type TerminalNode = ReturnType<TerminalElements[keyof TerminalElements]>

const TABS = {
  overview: "概要",
  subagents: "サブエージェント",
  files: "ファイル",
  tasks: "タスク",
} satisfies Record<RailTab, string>

const TAB_GAP = 2
// 全角 17 文字と 3 つの間隔。2 段の場合は左の列を 10 セルで揃える。
const TAB_ROW_COLUMNS = 40
const TAB_GRID_COLUMNS = 26

export function renderRailTabs(
  { Box, Button, Text }: TerminalElements,
  columns: number,
  { active, select }: { active: RailTab; select(tab: RailTab): void },
) {
  function tab(id: RailTab) {
    const label = TABS[id]
    const selected = active === id
    return Button({
      key: `session-rail-tab-${id}`,
      label,
      plain: true,
      dimColor: !selected,
      ...(selected ? { children: [Text({ weight: "semibold", color: "claude", underline: true, children: [label] })] } : {}),
      onPress: () => select(id),
    })
  }

  const overview = tab("overview")
  const subagents = tab("subagents")
  const files = tab("files")
  const tasks = tab("tasks")
  if (columns >= TAB_ROW_COLUMNS) {
    return Box({ flexDirection: "row", gap: TAB_GAP, children: [overview, subagents, files, tasks] })
  }
  if (columns >= TAB_GRID_COLUMNS) {
    const row = (first: TerminalNode, second: TerminalNode) => Box({
      flexDirection: "row",
      children: [Box({ width: 10, children: [first] }), second],
    })
    return Box({ flexDirection: "column", children: [row(overview, subagents), row(files, tasks)] })
  }
  return Box({ flexDirection: "column", children: [overview, subagents, files, tasks] })
}

export function renderRailRule({ Text }: TerminalElements, columns: number) {
  return Text({ color: "subtle", wrap: "clip", children: ["─".repeat(columns)] })
}
