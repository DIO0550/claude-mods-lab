import { execFileSync, spawn } from "node:child_process"
import { stdin, stdout } from "node:process"
import { emitKeypressEvents } from "node:readline"
import { drawFrame, moveSelection, readFrame, retainSelection } from "./explorer-view.mjs"

if (process.argv[2] === "--probe") {
  console.log(process.execPath)
  process.exit(0)
}

const socket = /^(\/[^\0]*),[1-9]\d*,\d+$/.exec(process.env.TMUX ?? "")?.[1]
const pane = process.env.TMUX_PANE
if (!socket || !pane || !/^%\d+$/.test(pane) || !stdin.isTTY || !stdout.isTTY) {
  process.exit(1)
}

const frameOption = "@claude-mods-rail-frame"
const choiceOption = "@claude-mods-rail-choice"
const signal = "claude-mods-rail-" + pane.slice(1)
let frame = { revision: 0, lines: ["探索一覧を待っています"], selectable: [] }
let selected
let sequence = 0
let watcher
let editor
let returning = false
let debounce

function command(args) {
  try {
    return execFileSync("tmux", ["-S", socket, ...args], {
      encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 1500, maxBuffer: 32000,
    })
  } catch {
    return null
  }
}

function draw() {
  stdout.write("\x1b[?25l" + drawFrame(frame, selected, stdout.columns || 30, stdout.rows || 24, editor?.query))
}

function shortcut(kind, extra = {}) {
  if (frame.revision) {
    command(["set-option", "-p", "-t", pane, choiceOption, JSON.stringify({
      kind, revision: frame.revision, sequence: ++sequence, row: selected, ...extra,
    })])
  }
}

function openSelected() {
  if (frame.selectable.includes(selected)) {
    command(["set-option", "-p", "-t", pane, choiceOption, [frame.revision, selected, ++sequence].join(":")])
  }
}

function syncQuery() {
  if (!editor || editor.query === frame.query) {
    return
  }
  const { query, sent } = editor
  if (sent?.query !== query || sent?.revision !== frame.revision) {
    editor.sent = { query, revision: frame.revision }
    shortcut("search", { query })
  }
}

function finishSearch() {
  if (!editor) {
    return
  }
  editor.open = false
  if (!frame.selectable.includes(selected)) {
    return
  }
  editor = undefined
  openSelected()
  draw()
}

function editQuery(query) {
  if (query === editor.query) {
    return
  }
  editor.query = query
  editor.open = false
  clearTimeout(debounce)
  debounce = setTimeout(syncQuery, 90)
  draw()
}

function readView() {
  const next = readFrame(command(["show-options", "-p", "-v", "-q", "-t", pane, frameOption]))
  if (next) {
    selected = retainSelection(frame, next, selected)
    frame = next
    if (!frame.revision) {
      editor = undefined
      returning = false
    } else if (returning && frame.query !== undefined) {
      shortcut("browse")
    } else if (editor) {
      // 入力中に古い検索結果が届いても、最後の入力を新しい版で送り直す。
      if (editor.query !== frame.query) {
        syncQuery()
      } else if (editor.open) {
        finishSearch()
      }
    }
    draw()
  }
}

function watch() {
  // stdin のキー入力とは別に、表示が届いたときだけ tmux が起こす。
  watcher = spawn("tmux", ["-S", socket, "wait-for", signal], { stdio: "ignore" })
  watcher.once("error", () => process.exit(1))
  watcher.once("exit", (code) => {
    if (code !== 0) {
      process.exit(0)
    }
    readView()
    watch()
  })
}

process.once("exit", () => {
  watcher?.kill()
  stdout.write("\x1b[?25h")
  stdin.setRawMode(false)
})
process.once("SIGHUP", () => process.exit(0))
process.once("SIGTERM", () => process.exit(0))
emitKeypressEvents(stdin)
stdin.setRawMode(true)
stdin.on("keypress", (value, key) => {
  if (!key) {
    return
  }
  if ((!editor && !key.ctrl && !key.meta && key.name === "q") || (key.ctrl && key.name === "c")) {
    process.exit(0)
  }
  if (!frame.revision) {
    return
  }
  if (key.name === "escape") {
    if (editor || frame.query !== undefined) {
      editor = undefined
      returning = true
      if (frame.query !== undefined) {
        shortcut("browse")
      }
      draw()
    }
    return
  }
  if (key.name === "up" || key.name === "down") {
    selected = moveSelection(frame, selected, key.name === "up" ? -1 : 1)
    draw()
    return
  }
  if (key.name === "return" || key.name === "enter") {
    if (!editor) {
      openSelected()
    } else if (editor.query === frame.query) {
      finishSearch()
    } else {
      editor.open = true
      syncQuery()
    }
    return
  }
  if (editor) {
    if (key.name === "backspace") {
      editQuery([...editor.query].slice(0, -1).join(""))
    } else if (value && !key.ctrl && !key.meta && !/[\p{C}\p{Zl}\p{Zp}]/u.test(value) && editor.query.length + value.length <= 120) {
      editQuery(editor.query + value)
    }
    return
  }
  if (value === "/") {
    returning = false
    editor = { query: frame.query ?? "" }
    syncQuery()
    draw()
  } else if (!key.ctrl && !key.meta && key.name === "r") {
    shortcut("refresh")
  } else if (!key.ctrl && !key.meta && key.name === "y" && frame.selectable.includes(selected)) {
    shortcut("copy")
  }
})
stdout.on("resize", draw)
draw()
readView()
watch()
