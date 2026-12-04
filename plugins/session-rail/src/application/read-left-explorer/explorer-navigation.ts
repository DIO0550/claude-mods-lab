import type { Subagent } from "../../domain/subagent/subagent.ts"
import type { FileDiff } from "../../domain/worktree-files/file-diff.ts"
import { FileIndex } from "../../domain/worktree-files/file-index.ts"
import { WorktreePath, type ChangeState, type FilePreview } from "../../domain/worktree-files/worktree-files.ts"
import type { WorktreeFileSources } from "../file-tab-state/file-tab-state.ts"
import type { SummarySources } from "../read-rail-summary/read-rail-summary.ts"
import type { LeftExplorer } from "./read-left-explorer.ts"

export const EXPLORER_PAGE_SIZE = 5
export type ChangedEntry = { path: string; state: ChangeState }
type BaseList = { kind: "folder" } | { kind: "changes"; entries: readonly ChangedEntry[] }
type SearchList = {
  kind: "search"
  query: string
  matches: readonly string[] | null
  partial: boolean
  from: { list: BaseList; offset: number; action?: ExplorerAction }
}
export type ExplorerLocation = LeftExplorer & {
  path: string
  agentsOffset: number
  entriesOffset: number
  list: BaseList | SearchList
}
export type ExplorerAction =
  | { kind: "folder"; path: string }
  | { kind: "file"; path: string }
  | { kind: "agent"; id: string }
  | { kind: "page"; section: "agentsOffset" | "entriesOffset"; offset: number }
export type ExplorerDetail =
  | { kind: "file"; root: string; path: string; value: FilePreview | null }
  | { kind: "agent"; agent: Subagent }
export type ExplorerFileView = { kind: "body" } | { kind: "diff"; value: FileDiff | "loading" | "unavailable" }

export const ExplorerAction = {
  equals(left: ExplorerAction, right: ExplorerAction): boolean {
    if (left.kind === "page" && right.kind === "page") {
      return left.section === right.section && left.offset === right.offset
    }
    if (left.kind === "agent" && right.kind === "agent") {
      return left.id === right.id
    }
    if (left.kind === "file" && right.kind === "file") {
      return left.path === right.path
    }
    return left.kind === "folder" && right.kind === "folder" && left.path === right.path
  },
}

function entryPaths(location: ExplorerLocation): readonly string[] {
  if (location.list.kind === "search") {
    return location.list.matches ?? []
  }
  const entries = location.list.kind === "changes" ? location.list.entries : location.entries
  return entries?.map(({ path }) => path) ?? []
}

function keepPage(offset: number, size: number, selected: number): number {
  const target = selected >= 0 ? selected : Math.min(offset, Math.max(0, size - 1))
  return Math.floor(target / EXPLORER_PAGE_SIZE) * EXPLORER_PAGE_SIZE
}

export const ExplorerLocation = {
  root(explorer: LeftExplorer): ExplorerLocation {
    return { ...explorer, path: "", agentsOffset: 0, entriesOffset: 0, list: { kind: "folder" } }
  },
  changes(root: string, entries: readonly ChangedEntry[]): ExplorerLocation {
    return { root, agents: null, entries: null, path: "", agentsOffset: 0, entriesOffset: 0, list: { kind: "changes", entries } }
  },
  search(location: ExplorerLocation, query: string, index: FileIndex | null, action?: ExplorerAction): ExplorerLocation {
    const { list, entriesOffset } = location
    return {
      ...location,
      entriesOffset: list.kind === "search" && list.query === query ? entriesOffset : 0,
      list: {
        kind: "search", query, matches: index ? FileIndex.find(index, query) : null, partial: index?.partial ?? false,
        from: list.kind === "search" ? list.from : { list, offset: entriesOffset, action },
      },
    }
  },
  leaveSearch(location: ExplorerLocation): ExplorerLocation {
    if (location.list.kind !== "search") {
      return location
    }
    return { ...location, list: location.list.from.list, entriesOffset: location.list.from.offset }
  },
  keepSelection(location: ExplorerLocation, action?: ExplorerAction): ExplorerLocation {
    const paths = entryPaths(location)
    const entry = action?.kind === "file" || action?.kind === "folder" ? paths.indexOf(action.path) : -1
    const agent = action?.kind === "agent" ? location.agents?.findIndex(({ id }) => id === action.id) ?? -1 : -1
    return {
      ...location,
      agentsOffset: keepPage(location.agentsOffset, location.agents?.length ?? 0, agent),
      entriesOffset: keepPage(location.entriesOffset, paths.length, entry),
    }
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
  // 削除済みなどで本文がなくても、同じファイルの差分は切り替えて表示できる。
  return { kind: "file", root, path: action.path, value: await files.preview(root, action.path).catch(() => null) }
}

export async function readExplorerChanges(root: string, files: Pick<WorktreeFileSources, "fileChanges">): Promise<ChangedEntry[] | null> {
  const changes = await files.fileChanges(root)
  if (!changes) {
    return null
  }
  return Array.from(changes.paths, ([path, state]) => ({ path, state }))
    .sort((a, b) => a.path.localeCompare(b.path))
}

export async function reloadExplorerList(
  location: ExplorerLocation,
  root: string | null,
  sources: Pick<SummarySources, "subagents">,
  files: WorktreeFileSources,
): Promise<ExplorerLocation | null> {
  if (location.list.kind === "changes") {
    const changes = root ? await readExplorerChanges(root, files) : null
    return changes ? { ...location, list: { kind: "changes", entries: changes } } : null
  }
  const [agents, entries] = await Promise.all([
    sources.subagents().catch(() => null),
    root ? files.directory(root, location.path).catch(() => null) : null,
  ])
  return { ...location, root, agents: agents ?? location.agents, entries }
}
