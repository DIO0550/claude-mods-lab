import type { Subagent } from "../../domain/subagent/subagent.ts"
import { renderLeftSnapshot } from "../left-snapshot/left-snapshot.ts"
import { SUBAGENT_STATUS } from "./subagent-status.ts"

export function renderSubagentSnapshot(agents: readonly Subagent[], columns: number): string {
  return renderLeftSnapshot({
    title: "サブエージェント",
    empty: "サブエージェントはいません",
    lines: agents.map((agent) => `${SUBAGENT_STATUS[agent.status].label} ${agent.name}`),
  }, columns)
}
