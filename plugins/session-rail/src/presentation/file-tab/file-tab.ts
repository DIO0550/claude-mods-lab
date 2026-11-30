import type { Elements } from "claude-code"
import { DIRECTORY_PAGE_SIZE, type FileTabAction, type FileTabSnapshot } from "../../application/file-tab-state/file-tab-state.ts"
import { FileChanges, type WorktreeEntry } from "../../domain/worktree-files/worktree-files.ts"
import { oneLine } from "../rail-view/rail-view.ts"

type Terminal = Pick<Elements["terminal"], "Box" | "Text" | "Button">
type Node = ReturnType<Terminal[keyof Terminal]>
type Ready = Extract<FileTabSnapshot, { kind: "ready" }>
export type FileTabControls = { snapshot: FileTabSnapshot; dispatch(action: FileTabAction): void }

const MARK = { modified: "M", added: "A", deleted: "D", untracked: "?", conflict: "U" }
const EMPTY_MESSAGE = { loading: "worktree を確認中", outside: "現在の作業先は Git 管理外です", unavailable: "worktree を取得できません" }

export function entryLabel(entry: WorktreeEntry, changes: FileChanges | null | undefined, expanded: boolean): string {
  const name = oneLine(entry.name)
  const state = changes?.paths.get(entry.path)
  if (entry.kind === "dir") {
    const marked = changes && FileChanges.includesEntry(changes, entry)
    return `${expanded ? "▾" : "▸"} ${name}/${marked ? " [変更あり]" : ""}`
  }
  const change = state ? ` [${MARK[state]}]` : ""
  if (entry.kind === "link") {
    return `${name}${change} (リンク)`
  }
  if (entry.kind === "other") {
    return `${name}${change} (プレビュー非対応)`
  }
  return `${expanded ? "▾" : "·"} ${name}${change}`
}

function previewRows({ Text }: Terminal, preview: NonNullable<Ready["preview"]>, indent: string): Node[] {
  if (preview.kind === "loading") {
    return [Text({ children: [`${indent}プレビューを取得中`] })]
  }
  if (preview.kind === "unavailable") {
    return [Text({ children: [`${indent}このファイルを読み取れません`] })]
  }
  if (preview.value.kind === "not-text") {
    return [Text({ children: [`${indent}UTF-8 のテキストのみプレビューできます`] })]
  }
  const { lines, truncated } = preview.value
  const rows = lines.map((line) => Text({ wrap: "truncate-end", children: [`${indent}${oneLine(line.replaceAll("\t", "    "))}`] }))
  if (lines.length === 0) {
    rows.push(Text({ dimColor: true, children: [`${indent}空のファイル`] }))
  }
  if (truncated) {
    rows.push(Text({ dimColor: true, children: [`${indent}先頭部分のみ表示`] }))
  }
  return rows
}

function directoryRows(ui: Terminal, state: Ready, dispatch: FileTabControls["dispatch"], path: string, depth: number): Node[] {
  const directory = state.directories.get(path)
  if (!directory) {
    return []
  }
  const { Button, Text } = ui
  const indent = "  ".repeat(Math.min(depth, 6))
  if (directory.kind === "loading") {
    return [Text({ children: [`${indent}フォルダを取得中`] })]
  }
  if (directory.kind === "unavailable") {
    return [Text({ children: [`${indent}このフォルダを読み取れません`] })]
  }
  if (directory.entries.length === 0) {
    if (state.filter === "changed" && state.changes?.paths.get(path) === "untracked") {
      return [Text({ children: [`${indent}未追跡の内訳は「すべて表示」へ`] })]
    }
    const message = state.filter === "changed" ? "表示できる変更項目はありません" : "空のフォルダ"
    return [Text({ children: [`${indent}${message}`] })]
  }

  const rows: Node[] = []
  const end = Math.min(directory.offset + DIRECTORY_PAGE_SIZE, directory.entries.length)
  if (directory.entries.length > DIRECTORY_PAGE_SIZE) {
    rows.push(Text({ dimColor: true, children: [`${indent}${directory.offset + 1}–${end} / ${directory.entries.length}件`] }))
    const key = `session-rail-files-page-${encodeURIComponent(path)}`
    if (directory.offset > 0) {
      rows.push(Button({ key: `${key}-prev`, label: `${indent}‹ 前の項目`, plain: true, onPress: () => dispatch({ kind: "page", tree: state.id, path, direction: -1 }) }))
    }
    if (end < directory.entries.length) {
      rows.push(Button({ key: `${key}-next`, label: `${indent}次の項目 ›`, plain: true, onPress: () => dispatch({ kind: "page", tree: state.id, path, direction: 1 }) }))
    }
  }
  for (const entry of directory.entries.slice(directory.offset, end)) {
    const preview = state.preview?.path === entry.path ? state.preview : null
    const expanded = state.directories.has(entry.path) || preview !== null
    const label = `${indent}${entryLabel(entry, state.changes, expanded)}`
    if (entry.kind === "dir" || entry.kind === "file") {
      rows.push(Button({
        key: `session-rail-file-entry-${encodeURIComponent(entry.path)}`, label, plain: true,
        onPress: () => dispatch({ kind: "select", tree: state.id, path: entry.path }),
      }))
    }
    if (entry.kind === "link" || entry.kind === "other") {
      rows.push(Text({ wrap: "truncate-middle", children: [label] }))
    }
    if (entry.kind === "dir") {
      rows.push(...directoryRows(ui, state, dispatch, entry.path, depth + 1))
    }
    if (preview) {
      rows.push(...previewRows(ui, preview, `${indent}  `))
    }
  }
  return rows
}

export function renderFileTab(ui: Terminal, { snapshot, dispatch }: FileTabControls, columns: number) {
  const { Box, Button, Text } = ui
  const reload = Button({ key: "session-rail-files-reload", label: "一覧を更新", plain: true, dimColor: true, onPress: () => dispatch({ kind: "reload" }) })
  if (snapshot.kind !== "ready") {
    return Box({ flexDirection: "column", children: [Text({ dimColor: true, children: [EMPTY_MESSAGE[snapshot.kind]] }), reload] })
  }
  const actions: Node[] = [reload]
  if (snapshot.changes) {
    actions.push(Button({
      key: "session-rail-files-filter",
      label: snapshot.filter === "changed" ? "すべて表示" : "変更ありだけ表示",
      plain: true,
      dimColor: snapshot.filter !== "changed",
      onPress: () => dispatch({ kind: "toggle-filter", tree: snapshot.id }),
    }))
  }
  const direction = columns < 30 ? "column" : "row"
  const rows: Node[] = [
    Text({ dimColor: true, wrap: "truncate-middle", children: [oneLine(snapshot.root)] }),
    Box({ flexDirection: direction, gap: direction === "row" ? 2 : 0, children: actions }),
  ]
  if (snapshot.filter === "changed" && snapshot.changes === undefined) {
    rows.push(Text({ dimColor: true, children: ["Git の変更を取得中"] }))
  }
  if (snapshot.changes === null) {
    rows.push(Text({ dimColor: true, children: ["Git の変更印を取得できません"] }))
  }
  rows.push(...directoryRows(ui, snapshot, dispatch, "", 0))
  return Box({ flexDirection: "column", children: rows })
}
