import assert from "node:assert/strict"
import { setImmediate } from "node:timers/promises"
import type { FsEntry } from "claude-code"
import { CWD, ROOT, type harness } from "./rail-harness.ts"

export function entry(name: string, kind: FsEntry["kind"] = "file", isLink = false): FsEntry {
  return { name, kind, isLink, size: 0, mtimeMs: 0 }
}

export function withFiles<Rail extends ReturnType<typeof harness>>(rail: Rail) {
  const { api } = rail
  const folders = new Map([
    [ROOT, [entry("README.md"), entry("src", "dir"), entry(".git"), entry("linked-dir", "other", true)]],
    [CWD, [entry("index.ts"), entry("binary.dat"), entry("nested", "dir")]],
  ])
  const detects: string[] = []
  const listed: string[] = []
  const statuses: string[] = []
  const reads: { path: string; length?: number }[] = []
  api.vcs.detect = async ({ path }) => {
    detects.push(path)
    return { vcs: "git", root: ROOT, mainRoot: "/workspace/project", revision: null, branch: "feature/rail", defaultBranch: "main", remote: null }
  }
  api.vcs.status = async ({ path }) => {
    statuses.push(path)
    return { changes: [{ path: "src/index.ts", state: "modified" }], unpublished: 0 }
  }
  api.fs.stat = async (path, options) => {
    assert.deepEqual(options, { resolve: true })
    return { ...entry("", folders.has(path) ? "dir" : "file"), realPath: path }
  }
  api.fs.list = async (path) => {
    listed.push(path)
    return folders.get(path) ?? []
  }
  api.fs.read = async (path, { as, offset, length }) => {
    assert.equal(as, "bytes")
    assert.equal(offset, 0)
    reads.push({ path, length })
    return { base64: Buffer.from(path.endsWith(".dat") ? "\0binary" : "hello 日本語\n\n\tsecond line\n").toString("base64") }
  }

  return {
    ...rail, detects, folders, listed, statuses, reads,
    async open() {
      await rail.fire("command.run", {})
      await setImmediate()
    },
    async press(key: string, placement: "dock" | "inline" = "dock") {
      await (await rail.buttonPress(key, placement))()
      await setImmediate()
    },
  }
}
