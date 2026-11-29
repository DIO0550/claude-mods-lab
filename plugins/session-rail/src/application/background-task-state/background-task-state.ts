import { BackgroundTask, type BackgroundTaskObservation } from "../../domain/background-task/background-task.ts"

export type BackgroundTaskSnapshot =
  | { kind: "not-observed" }
  | { kind: "unavailable" }
  | { kind: "ready"; tasks: readonly BackgroundTask[] }

export type BackgroundTaskReport = {
  sessionId: string
  tasks?: readonly BackgroundTaskObservation[]
}

type BackgroundTaskPorts = {
  sessionId(): Promise<string | null>
  redraw(): void
}

export function createBackgroundTaskState() {
  let snapshot: BackgroundTaskSnapshot = { kind: "not-observed" }
  let session = Symbol()
  let nextReport = 0
  let acceptedReport = 0

  function clear(): void {
    snapshot = { kind: "not-observed" }
    session = Symbol()
    nextReport = 0
    acceptedReport = 0
  }

  async function observe(report: BackgroundTaskReport, ports: BackgroundTaskPorts): Promise<void> {
    const observedSession = session
    const order = ++nextReport
    const currentId = await ports.sessionId().catch(() => null)
    if (session !== observedSession || currentId !== report.sessionId || order < acceptedReport) {
      return
    }
    acceptedReport = order
    if (!report.tasks) {
      snapshot = { kind: "unavailable" }
      ports.redraw()
      return
    }
    const tasks = report.tasks.flatMap((entry) => {
      const task = BackgroundTask.fromObservation(entry)
      return task ? [task] : []
    })
    snapshot = { kind: "ready", tasks }
    ports.redraw()
  }

  return { clear, observe, snapshot: () => snapshot }
}
