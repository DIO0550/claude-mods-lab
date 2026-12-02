import type { Subagent } from "../../domain/subagent/subagent.ts"
import { renderLeftSnapshot } from "../left-snapshot/left-snapshot.ts"
import { SUBAGENT_STATUS } from "./subagent-status.ts"

export function subagentSnapshotLines(agents: readonly Subagent[]): string[] {
  return agents.map((agent) => `${SUBAGENT_STATUS[agent.status].label} ${agent.name}`)
}

export function renderSubagentSnapshot(agents: readonly Subagent[], columns: number): string {
  return renderLeftSnapshot({
    title: "サブエージェント",
    sections: [{ empty: "サブエージェントはいません", lines: subagentSnapshotLines(agents) }],
  }, columns)
}
