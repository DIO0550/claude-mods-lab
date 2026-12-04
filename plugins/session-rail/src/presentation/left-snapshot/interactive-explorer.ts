import { EXPLORER_PAGE_SIZE as PAGE_SIZE, type ExplorerAction, type ExplorerLocation } from "../../application/read-left-explorer/explorer-navigation.ts"
import { WorktreePath } from "../../domain/worktree-files/worktree-files.ts"
import { folderSnapshotLines } from "../file-tab/folder-snapshot.ts"
import { subagentSnapshotLines } from "../subagent-tab/subagent-snapshot.ts"
import { fitSnapshotLine } from "./left-snapshot.ts"

export type ExplorerRow = { text: string; action?: ExplorerAction }
const CHANGE_MARK = { modified: "M", added: "A", deleted: "D", untracked: "?", conflict: "U" } as const

function pageLinks(section: "agentsOffset" | "entriesOffset", offset: number, total: number): ExplorerRow[] {
  const rows: ExplorerRow[] = []
  if (offset > 0) {
    rows.push({ text: "‹ 前の一覧", action: { kind: "page", section, offset: offset - PAGE_SIZE } })
  }
  if (offset + PAGE_SIZE < total) {
    rows.push({ text: "次の一覧 ›", action: { kind: "page", section, offset: offset + PAGE_SIZE } })
  }
  return rows
}

function listRows(location: ExplorerLocation): ExplorerRow[] {
  const { list, entriesOffset } = location
  if (list.kind === "search") {
    const rows: ExplorerRow[] = [{ text: "ファイル検索" }]
    if (!list.matches) {
      return [...rows, { text: "検索一覧を取得できません" }]
    }
    rows.push({ text: list.partial ? `${list.matches.length} 件 · 一部のみ` : `${list.matches.length} 件` })
    for (const path of list.matches.slice(entriesOffset, entriesOffset + PAGE_SIZE)) {
      rows.push({ text: path, action: { kind: "file", path } })
    }
    return [...rows, ...pageLinks("entriesOffset", entriesOffset, list.matches.length)]
  }
  if (list.kind === "changes") {
    const rows: ExplorerRow[] = [{ text: "変更ファイル" }]
    if (!list.entries.length) {
      return [...rows, { text: "変更ファイルはありません" }]
    }
    for (const { path, state } of list.entries.slice(entriesOffset, entriesOffset + PAGE_SIZE)) {
      rows.push({ text: `${CHANGE_MARK[state]} ${path}`, action: { kind: "file", path } })
    }
    return [...rows, ...pageLinks("entriesOffset", entriesOffset, list.entries.length)]
  }
  const { agents, entries, path, agentsOffset } = location
  const rows: ExplorerRow[] = [{ text: "探索" }, { text: "" }, { text: "サブエージェント" }]
  if (!agents?.length) {
    rows.push({ text: agents ? "サブエージェントはいません" : "一覧を取得できません" })
  } else {
    for (const agent of agents.slice(agentsOffset, agentsOffset + PAGE_SIZE)) {
      rows.push({ text: subagentSnapshotLines([agent])[0], action: { kind: "agent", id: agent.id } })
    }
    rows.push(...pageLinks("agentsOffset", agentsOffset, agents.length))
  }
  rows.push({ text: "" }, { text: path ? `フォルダ ./${path}/` : "フォルダ ./" })
  if (path) {
    rows.push({ text: "../ 上のフォルダ", action: { kind: "folder", path: WorktreePath.parent(path) } })
  }
  if (!entries?.length) {
    rows.push({ text: entries ? "空のフォルダ" : "worktree を取得できません" })
  } else {
    for (const entry of entries.slice(entriesOffset, entriesOffset + PAGE_SIZE)) {
      const text = folderSnapshotLines([entry])[0]
      if (entry.kind === "file") {
        rows.push({ text, action: { kind: "file", path: entry.path } })
        continue
      }
      if (entry.kind === "dir") {
        rows.push({ text, action: { kind: "folder", path: entry.path } })
        continue
      }
      rows.push({ text })
    }
    rows.push(...pageLinks("entriesOffset", entriesOffset, entries.length))
  }
  return rows
}

export function presentInteractiveExplorer(location: ExplorerLocation, columns: number): ExplorerRow[] {
  return listRows(location).map((row) => ({ ...row, text: fitSnapshotLine(row.text, row.action ? columns - 2 : columns) }))
}
