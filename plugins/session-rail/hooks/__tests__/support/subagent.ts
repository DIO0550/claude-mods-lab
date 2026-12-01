import type { AgentInfo } from "claude-code"
import { CWD } from "./rail-harness.ts"

export function agent(id: string, overrides: Partial<AgentInfo> = {}): AgentInfo {
  return {
    id, type: "Explore", description: "更新処理の確認", label: "差分を比較しています", kind: "local_agent",
    status: "running", taskStatus: "running", startTime: 0, cwd: CWD, tokenCount: 0, tokenSamples: [], hasRow: true,
    ...overrides,
  }
}
