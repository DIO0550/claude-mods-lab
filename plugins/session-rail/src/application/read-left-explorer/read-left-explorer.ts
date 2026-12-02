import type { Subagent } from "../../domain/subagent/subagent.ts"
import type { WorktreeEntry } from "../../domain/worktree-files/worktree-files.ts"
import type { WorktreeFileSources } from "../file-tab-state/file-tab-state.ts"
import type { SummarySources } from "../read-rail-summary/read-rail-summary.ts"

export type LeftExplorer = {
  agents: readonly Subagent[] | null
  entries: readonly WorktreeEntry[] | null
  root: string | null
}

type FileSources = Pick<WorktreeFileSources, "worktreeRoot" | "directory">

async function readRootEntries(cwd: string, files: FileSources): Promise<{ root: string; entries: readonly WorktreeEntry[] } | null> {
  const root = await files.worktreeRoot(cwd)
  return root ? { root, entries: await files.directory(root, "") } : null
}

export async function readLeftExplorer(
  cwd: string,
  sources: Pick<SummarySources, "subagents">,
  files: FileSources,
): Promise<LeftExplorer | null> {
  const [agents, folder] = await Promise.all([
    sources.subagents().catch(() => null),
    readRootEntries(cwd, files).catch(() => null),
  ])
  if (agents === null && folder === null) {
    return null
  }
  return { agents, entries: folder?.entries ?? null, root: folder?.root ?? null }
}
