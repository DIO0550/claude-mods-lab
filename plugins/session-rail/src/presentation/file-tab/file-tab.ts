import type { Elements } from "claude-code"
import { DIRECTORY_PAGE_SIZE, type FileTabAction, type FileTabSnapshot } from "../../application/file-tab-state/file-tab-state.ts"
import { FileChanges, type WorktreeEntry } from "../../domain/worktree-files/worktree-files.ts"
import { renderRailCard, type PaneLayout } from "../rail-chrome.ts"
import { oneLine } from "../rail-view/rail-view.ts"

type Terminal = Pick<Elements["terminal"], "Box" | "Text" | "Button">
type Node = ReturnType<Terminal[keyof Terminal]>
type Ready = Extract<FileTabSnapshot, { kind: "ready" }>
export type FileTabControls = {
  snapshot: FileTabSnapshot
  dispatch(action: FileTabAction): void
  openLeftFolder?(tree: symbol, path: string): Promise<void>
}
type FileActions = Omit<FileTabControls, "snapshot">

const MARK = {
  modified: { label: "M", color: "warning" },
  added: { label: "A", color: "success" },
  deleted: { label: "D", color: "error" },
  untracked: { label: "?", color: "suggestion" },
  conflict: { label: "U", color: "error" },
} as const
const CHANGED_DIRECTORY = { label: "変更あり", color: "warning" } as const
const EMPTY_MESSAGE = { loading: "worktree を確認中", outside: "現在の作業先は Git 管理外です", unavailable: "worktree を取得できません" }

function presentEntry(entry: WorktreeEntry, changes: FileChanges | null | undefined, expanded: boolean) {
  const name = oneLine(entry.name)
  if (entry.kind === "dir") {
    const mark = changes && FileChanges.includesEntry(changes, entry) ? CHANGED_DIRECTORY : undefined
    return { title: `${expanded ? "▾" : "▸"} ${name}/`, mark, suffix: "" }
  }
  const state = changes?.paths.get(entry.path)
  const mark = state ? MARK[state] : undefined
  if (entry.kind === "link") {
    return { title: name, mark, suffix: " (リンク)" }
  }
  if (entry.kind === "other") {
    return { title: name, mark, suffix: " (プレビュー非対応)" }
  }
  return { title: `${expanded ? "▾" : "·"} ${name}`, mark, suffix: "" }
}

export function filePreviewRows({ Text }: Terminal, preview: NonNullable<Ready["preview"]>, indent: string): Node[] {
  if (preview.kind === "loading") {
    return [Text({ dimColor: true, wrap: "truncate-end", children: [`${indent}プレビューを取得中`] })]
  }
  if (preview.kind === "unavailable") {
    return [Text({ dimColor: true, wrap: "truncate-end", children: [`${indent}このファイルを読み取れません`] })]
  }
  if (preview.value.kind === "not-text") {
    return [Text({ dimColor: true, wrap: "truncate-end", children: [`${indent}UTF-8 のテキストのみプレビューできます`] })]
  }
  const { lines, truncated } = preview.value
  const rows = lines.map((line) => {
    const content = indent + oneLine(line.replaceAll("\t", "    "))
    // 空文字だと端末が行を作らないため、ファイル中の空行は空白で残す。
    return Text({ wrap: "truncate-end", children: [content || " "] })
  })
  if (lines.length === 0) {
    rows.push(Text({ dimColor: true, children: [`${indent}空のファイル`] }))
  }
  if (truncated) {
    rows.push(Text({ dimColor: true, children: [`${indent}先頭部分のみ表示`] }))
  }
  return rows
}

function directoryRows(ui: Terminal, state: Ready, actions: FileActions, path: string, depth: number, { placement, columns }: PaneLayout): Node[] {
  const directory = state.directories.get(path)
  if (!directory) {
    return []
  }
  const framed = placement === "dock"
  const { Box, Button, Text } = ui
  const indent = "  ".repeat(Math.min(depth, 6))
  if (directory.kind === "loading") {
    return [Text({ dimColor: true, children: [`${indent}フォルダを取得中`] })]
  }
  if (directory.kind === "unavailable") {
    return [Text({ dimColor: true, children: [`${indent}このフォルダを読み取れません`] })]
  }
  const { dispatch, openLeftFolder } = actions
  const rows: Node[] = []
  if (openLeftFolder) {
    const label = path ? "左に一覧 (tmux)" : "左にフォルダ一覧 (tmux)"
    rows.push(Button({
      key: `session-rail-left-folder-${encodeURIComponent(path)}`, label: `${indent}${label}`, plain: true, dimColor: true,
      onPress: () => openLeftFolder(state.id, path),
    }))
  }
  if (directory.entries.length === 0) {
    if (state.filter === "changed" && state.changes?.untrackedFolders.has(path)) {
      return [...rows, Text({ dimColor: true, children: [`${indent}未追跡の内訳は「すべて表示」へ`] })]
    }
    const message = state.filter === "changed" ? "表示できる変更項目はありません" : "空のフォルダ"
    return [...rows, Text({ dimColor: true, children: [`${indent}${message}`] })]
  }

  const end = Math.min(directory.offset + DIRECTORY_PAGE_SIZE, directory.entries.length)
  if (directory.entries.length > DIRECTORY_PAGE_SIZE) {
    rows.push(Text({ dimColor: true, children: [`${indent}${directory.offset + 1}–${end} / ${directory.entries.length}件`] }))
    const key = `session-rail-files-page-${encodeURIComponent(path)}`
    const pageButtons: Node[] = []
    if (directory.offset > 0) {
      pageButtons.push(Button({ key: `${key}-prev`, label: "‹ 前の項目", plain: true, dimColor: true, onPress: () => dispatch({ kind: "page", tree: state.id, path, direction: -1 }) }))
    }
    if (end < directory.entries.length) {
      pageButtons.push(Button({ key: `${key}-next`, label: "次の項目 ›", plain: true, dimColor: true, onPress: () => dispatch({ kind: "page", tree: state.id, path, direction: 1 }) }))
    }
    if (pageButtons.length > 0) {
      rows.push(Box({ flexDirection: "row", gap: 2, marginLeft: indent.length, children: pageButtons }))
    }
  }
  for (const entry of directory.entries.slice(directory.offset, end)) {
    const preview = state.preview?.path === entry.path ? state.preview : null
    const expanded = state.directories.has(entry.path) || preview !== null
    const { title, mark, suffix } = presentEntry(entry, state.changes, expanded)
    const markLabel = mark ? ` [${mark.label}]` : ""
    const label = `${indent}${title}${markLabel}${suffix}`
    const children = mark ? [`${indent}${title}`, Text({ color: mark.color, children: [markLabel] }), suffix] : [label]
    if (entry.kind === "dir" || entry.kind === "file") {
      rows.push(Button({
        key: `session-rail-file-entry-${encodeURIComponent(entry.path)}`, label,
        children: [Text({ wrap: "truncate-middle", children })], plain: true,
        onPress: () => dispatch({ kind: "select", tree: state.id, path: entry.path }),
      }))
    }
    if (entry.kind === "link" || entry.kind === "other") {
      rows.push(Text({ wrap: "truncate-middle", children }))
    }
    if (entry.kind === "dir") {
      rows.push(...directoryRows(ui, state, actions, entry.path, depth + 1, { placement, columns }))
    }
    if (!preview) {
      continue
    }
    if (!framed) {
      rows.push(...filePreviewRows(ui, preview, `${indent}  `))
      continue
    }
    rows.push(renderRailCard(ui, [
      Text({ dimColor: true, wrap: "truncate-end", children: ["プレビュー · 読み取り専用"] }),
      ...filePreviewRows(ui, preview, ""),
    ], { marginLeft: Math.min(indent.length, Math.max(0, columns - 16)) }))
  }
  return rows
}

export function renderFileTab(ui: Terminal, controls: FileTabControls, layout: PaneLayout) {
  const { Box, Button, Text } = ui
  const { columns } = layout
  const { snapshot, dispatch } = controls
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
  rows.push(...directoryRows(ui, snapshot, controls, "", 0, layout))
  return Box({ flexDirection: "column", children: rows })
}
