import type { SummarySources } from "../../../read-rail-summary/read-rail-summary.ts"

const sources: SummarySources = {
  sessionId: async () => "session",
  workingDirectory: async () => "/project",
  repository: async () => null,
  context: async () => ({ tokens: 1, window: 100 }),
  contextBreakdown: async () => null,
  worktree: async () => ({ kind: "outside" }),
  pullRequest: async () => ({ kind: "none" }),
  subagents: async () => [],
}

export const mainTurn = { kind: "turn-completed", origin: { kind: "main" } } as const

export const railPorts = {
  sources,
  files: {
    worktreeRoot: async () => null,
    directory: async () => [],
    preview: async () => ({ kind: "not-text" } as const),
    fileChanges: async () => null,
  },
  isPanePlaced: async () => true,
  terminalAvailable: async () => false,
  sendSideQuestion: async () => {},
  redraw: () => {},
}
