import { renderLeftSnapshot } from "../left-snapshot/left-snapshot.ts"

export function renderChangeSnapshot(lines: readonly string[], columns: number): string {
  return renderLeftSnapshot({ title: "変更ファイル", sections: [{ empty: "変更なし", lines }] }, columns)
}
