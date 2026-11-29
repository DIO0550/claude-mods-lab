export type BackgroundTaskKind = "shell" | "monitor" | "workflow" | "mcp"
export type BackgroundTaskStatus = "pending" | "running"

export type BackgroundTaskObservation = {
  id: string
  type: string
  status: string
  description: string
}

export type BackgroundTask = {
  readonly id: string
  readonly kind: BackgroundTaskKind
  readonly status: BackgroundTaskStatus
  readonly description: string
}

function readKind(type: string): BackgroundTaskKind | null {
  switch (type.trim().toLowerCase()) {
    case "shell":
      return "shell"
    case "monitor":
      return "monitor"
    case "workflow":
      return "workflow"
    case "mcp task":
      return "mcp"
    default:
      return null
  }
}

function oneLine(text: string): string {
  return text.replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim()
}

export const BackgroundTask = {
  fromObservation(observation: BackgroundTaskObservation): BackgroundTask | null {
    const kind = readKind(observation.type)
    const id = oneLine(observation.id)
    const { status } = observation
    // 別セッション、サブエージェント、未知の種類はここでは扱わない。
    if (!kind || !id || (status !== "pending" && status !== "running")) {
      return null
    }
    return { id, kind, status, description: oneLine(observation.description) || id }
  },
}
