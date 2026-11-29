import assert from "node:assert/strict"
import test from "node:test"
import { createBackgroundTaskState } from "../background-task-state.ts"

const tasks = [{ id: "shell-1", type: "shell", status: "running", description: "テスト" }]
const ports = { sessionId: async () => "this-session", redraw: () => {} }

test("別セッションの報告を適用せず、取得不可と空の一覧を区別する", async () => {
  const state = createBackgroundTaskState()
  await state.observe({ sessionId: "other-session", tasks }, ports)
  assert.deepEqual(state.snapshot(), { kind: "not-observed" })
  await state.observe({ sessionId: "this-session" }, ports)
  assert.deepEqual(state.snapshot(), { kind: "unavailable" })
  await state.observe({ sessionId: "this-session", tasks: [] }, ports)
  assert.deepEqual(state.snapshot(), { kind: "ready", tasks: [] })
})

test("遅れて返った前の報告で、最新の一覧を上書きしない", async () => {
  const state = createBackgroundTaskState()
  const delayed = Promise.withResolvers<string>()
  const older = state.observe({ sessionId: "this-session", tasks }, { ...ports, sessionId: () => delayed.promise })
  await state.observe({ sessionId: "this-session", tasks: [] }, ports)
  delayed.resolve("this-session")
  await older
  assert.deepEqual(state.snapshot(), { kind: "ready", tasks: [] })
})

test("セッション終了後に戻った報告を破棄する", async () => {
  const state = createBackgroundTaskState()
  const delayed = Promise.withResolvers<string>()
  const older = state.observe({ sessionId: "this-session", tasks }, { ...ports, sessionId: () => delayed.promise })
  state.clear()
  delayed.resolve("this-session")
  await older
  assert.deepEqual(state.snapshot(), { kind: "not-observed" })
})
