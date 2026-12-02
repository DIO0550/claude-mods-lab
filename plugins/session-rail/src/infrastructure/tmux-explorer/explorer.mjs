import { execFileSync, spawn } from "node:child_process"
import { stdin, stdout } from "node:process"
import { emitKeypressEvents } from "node:readline"
import { drawFrame, moveSelection, readFrame } from "./explorer-view.mjs"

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
  stdout.write(drawFrame(frame, selected, stdout.columns || 30, stdout.rows || 24))
}

function readView() {
  const next = readFrame(command(["show-options", "-p", "-v", "-q", "-t", pane, frameOption]))
  if (next) {
    selected = next.revision === frame.revision && next.selectable.includes(selected) ? selected : next.selectable[0]
    frame = next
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
  stdin.setRawMode(false)
})
process.once("SIGHUP", () => process.exit(0))
process.once("SIGTERM", () => process.exit(0))
emitKeypressEvents(stdin)
stdin.setRawMode(true)
stdin.on("keypress", (_text, key) => {
  if (key.name === "q" || (key.ctrl && key.name === "c")) {
    process.exit(0)
  }
  if (key.name === "up" || key.name === "down") {
    selected = moveSelection(frame, selected, key.name === "up" ? -1 : 1)
    draw()
  }
  if ((key.name === "return" || key.name === "enter") && frame.selectable.includes(selected)) {
    command(["set-option", "-p", "-t", pane, choiceOption, [frame.revision, selected, ++sequence].join(":")])
  }
})
stdout.on("resize", draw)
draw()
readView()
watch()
