import type { Subagent } from "../../domain/subagent/subagent.ts"
import { WorktreePath, type FilePreview } from "../../domain/worktree-files/worktree-files.ts"
import type { WorktreeFileSources } from "../file-tab-state/file-tab-state.ts"
import type { SummarySources } from "../read-rail-summary/read-rail-summary.ts"
import type { LeftExplorer } from "./read-left-explorer.ts"

export type ExplorerLocation = LeftExplorer & { path: string; agentsOffset: number; entriesOffset: number }
export type ExplorerAction =
  | { kind: "folder"; path: string }
  | { kind: "file"; path: string }
  | { kind: "agent"; id: string }
  | { kind: "page"; section: "agentsOffset" | "entriesOffset"; offset: number }
export type ExplorerDetail = { kind: "file"; path: string; value: FilePreview } | { kind: "agent"; agent: Subagent }

export const ExplorerLocation = {
  root(explorer: LeftExplorer): ExplorerLocation {
    return { ...explorer, path: "", agentsOffset: 0, entriesOffset: 0 }
  },
  async move(location: ExplorerLocation, action: Extract<ExplorerAction, { kind: "folder" | "page" }>, cwd: string, files: WorktreeFileSources): Promise<ExplorerLocation | null> {
    if (action.kind === "page") {
      return { ...location, [action.section]: action.offset }
    }
    const { root } = location
    if (!root || !WorktreePath.isRelative(action.path) || await files.worktreeRoot(cwd) !== root) {
      return null
    }
    const entries = await files.directory(root, action.path)
    return { ...location, path: action.path, entries, entriesOffset: 0 }
  },
}

export async function readExplorerDetail(
  location: ExplorerLocation,
  action: Extract<ExplorerAction, { kind: "file" | "agent" }>,
  cwd: string,
  sources: Pick<SummarySources, "subagents">,
  files: WorktreeFileSources,
): Promise<ExplorerDetail | null> {
  if (action.kind === "agent") {
    const agent = (await sources.subagents()).find(({ id }) => id === action.id)
    return agent ? { kind: "agent", agent } : null
  }
  const { root } = location
  if (!root || !action.path || !WorktreePath.isRelative(action.path) || await files.worktreeRoot(cwd) !== root) {
    return null
  }
  return { kind: "file", path: action.path, value: await files.preview(root, action.path) }
}
