import assert from "node:assert/strict"
import test from "node:test"
import { readLeftExplorer } from "../read-left-explorer.ts"

test("作業フォルダの worktree 直下だけを読む", async () => {
  const file = { name: "index.ts", path: "index.ts", kind: "file" } as const
  const result = await readLeftExplorer("/worktree/src", { subagents: async () => [] }, {
    worktreeRoot: async (cwd) => {
      assert.equal(cwd, "/worktree/src")
      return "/worktree"
    },
    directory: async (root, relative) => {
      assert.equal(root, "/worktree")
      assert.equal(relative, "")
      return [file]
    },
  })
  assert.deepEqual(result, { agents: [], entries: [file], root: "/worktree" })
})

test("Git 管理外ではフォルダを読まず、取れなかったセクションと空の一覧を区別する", async () => {
  const files = {
    worktreeRoot: async () => null,
    directory: async () => assert.fail("Git 管理外ではフォルダを読まない"),
  }
  assert.deepEqual(await readLeftExplorer("/work", { subagents: async () => [] }, files), { agents: [], entries: null, root: null })
  assert.equal(await readLeftExplorer("/work", { subagents: async () => { throw new Error("no list") } }, files), null)
})
