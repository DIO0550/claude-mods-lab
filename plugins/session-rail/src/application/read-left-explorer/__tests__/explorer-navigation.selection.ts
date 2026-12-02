import assert from "node:assert/strict"
import test from "node:test"
import { ExplorerLocation, readExplorerDetail } from "../explorer-navigation.ts"
import type { WorktreeFileSources } from "../../file-tab-state/file-tab-state.ts"

const location = ExplorerLocation.root({ root: "/repo", agents: [], entries: [] })
const sources = { subagents: async () => [] }

function files(root = "/repo"): WorktreeFileSources {
  return {
    worktreeRoot: async () => root,
    directory: async () => assert.fail("無効なフォルダの内容を読まない"),
    preview: async () => assert.fail("無効なファイルを読まない"),
    fileChanges: async () => null,
  }
}

test("現在の worktree が違えば選択を引き継がない", async () => {
  assert.equal(await ExplorerLocation.move(location, { kind: "folder", path: "src" }, "/repo", files("/other")), null)
  assert.equal(await readExplorerDetail(location, { kind: "file", path: "README.md" }, "/repo", sources, files("/other")), null)
})

test("親ディレクトリへの脱出、絶対パスや .git を読まない", async () => {
  for (const path of ["../other", "/other", "src/../../other", ".git/config"]) {
    assert.equal(await ExplorerLocation.move(location, { kind: "folder", path }, "/repo", files()), null)
    assert.equal(await readExplorerDetail(location, { kind: "file", path }, "/repo", sources, files()), null)
  }
})
