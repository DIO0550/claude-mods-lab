import { SideQuestion } from "../../domain/side-question.ts"

export type SideChatSnapshot =
  | { kind: "closed" }
  | { kind: "editing"; editor: symbol; draft: string; sendFailed: boolean }
  | { kind: "sending" }

export type SideChatAction =
  | { kind: "open" }
  | { kind: "edit"; editor: symbol; value: string }
  | { kind: "cancel"; editor: symbol }
  | { kind: "submit"; editor: symbol; value: string }

type SideChatPorts = {
  sendSideQuestion(question: SideQuestion): Promise<void>
  redraw(): void
}

export function createSideChatState() {
  let snapshot: SideChatSnapshot = { kind: "closed" }

  function clear(): void {
    snapshot = { kind: "closed" }
  }

  async function dispatch(action: SideChatAction, ports: SideChatPorts): Promise<void> {
    if (action.kind === "open") {
      if (snapshot.kind !== "closed") {
        return
      }
      snapshot = { kind: "editing", editor: Symbol(), draft: "", sendFailed: false }
      ports.redraw()
      return
    }
    const editing = snapshot
    if (editing.kind !== "editing" || editing.editor !== action.editor) {
      return
    }
    if (action.kind === "edit") {
      // 別の要因でペインが再描画されても、入力中の質問を残す。
      snapshot = { ...editing, draft: action.value }
      return
    }
    if (action.kind === "cancel") {
      clear()
      ports.redraw()
      return
    }

    const question = SideQuestion.fromInput(action.value)
    if (!question) {
      return
    }
    const request = { kind: "sending" } as const
    snapshot = request
    ports.redraw()
    const sent = await ports.sendSideQuestion(question).then(() => true, () => false)
    if (snapshot !== request) {
      return
    }
    snapshot = sent ? { kind: "closed" } : { ...editing, draft: action.value, sendFailed: true }
    ports.redraw()
  }

  return { clear, dispatch, snapshot: () => snapshot }
}
