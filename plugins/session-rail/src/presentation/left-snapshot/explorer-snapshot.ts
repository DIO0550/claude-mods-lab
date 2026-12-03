import type { LeftExplorer } from "../../application/read-left-explorer/read-left-explorer.ts"
import { folderSnapshotLines } from "../file-tab/folder-snapshot.ts"
import { subagentSnapshotLines } from "../subagent-tab/subagent-snapshot.ts"
import { renderLeftSnapshot } from "./left-snapshot.ts"

const SECTION_LIMIT = 5

export function renderExplorerSnapshot({ agents, entries }: Pick<LeftExplorer, "agents" | "entries">, columns: number): string {
  return renderLeftSnapshot({
    title: "探索",
    sections: [
      {
        label: "サブエージェント",
        lines: agents ? subagentSnapshotLines(agents) : [],
        empty: agents ? "サブエージェントはいません" : "一覧を取得できません",
        limit: SECTION_LIMIT,
      },
      {
        label: "フォルダ ./",
        lines: entries ? folderSnapshotLines(entries) : [],
        empty: entries ? "空のフォルダ" : "worktree を取得できません",
        limit: SECTION_LIMIT,
      },
    ],
  }, columns)
}
