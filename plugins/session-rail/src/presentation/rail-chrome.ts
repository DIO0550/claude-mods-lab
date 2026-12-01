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

// 全角 17 文字と、各ラベルの左右 1 セルずつ。
const TAB_ROW_COLUMNS = 42
const GRID_FIRST_COLUMN = 10
const TAB_GRID_COLUMNS = GRID_FIRST_COLUMN + 18

export function renderRailTabs(
  { Box, Button, Text }: TerminalElements,
  columns: number,
  { active, select }: { active: RailTab; select(tab: RailTab): void },
) {
  function tabLabel(label: string, selected: boolean) {
    if (!selected) {
      return ` ${label} `
    }
    return Text({
      backgroundColor: "subtle",
      color: "text",
      weight: "semibold",
      children: [" ", Text({ underline: true, children: [label] }), " "],
    })
  }

  function tab(id: RailTab) {
    const label = TABS[id]
    const selected = active === id
    return Button({
      key: `session-rail-tab-${id}`,
      label,
      plain: true,
      dimColor: !selected,
      children: [tabLabel(label, selected)],
      onPress: () => select(id),
    })
  }

  const overview = tab("overview")
  const subagents = tab("subagents")
  const files = tab("files")
  const tasks = tab("tasks")
  if (columns >= TAB_ROW_COLUMNS) {
    return Box({ flexDirection: "row", children: [overview, subagents, files, tasks] })
  }
  if (columns >= TAB_GRID_COLUMNS) {
    const row = (first: TerminalNode, second: TerminalNode) => Box({
      flexDirection: "row",
      children: [Box({ width: GRID_FIRST_COLUMN, children: [first] }), second],
    })
    return Box({ flexDirection: "column", children: [row(overview, subagents), row(files, tasks)] })
  }
  return Box({ flexDirection: "column", children: [overview, subagents, files, tasks] })
}

export function renderRailRule({ Text }: TerminalElements, columns: number) {
  return Text({ color: "subtle", wrap: "clip", children: ["─".repeat(columns)] })
}
