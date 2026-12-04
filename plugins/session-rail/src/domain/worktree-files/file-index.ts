export type FileIndex = { paths: readonly string[]; partial: boolean }

export const FileIndex = {
  find({ paths }: FileIndex, query: string): readonly string[] {
    const terms = query.toLowerCase().trim().split(/\s+/u)
    const exact: string[] = []
    const names: string[] = []
    const fullPaths: string[] = []
    for (const path of paths) {
      const full = path.toLowerCase()
      const name = full.slice(full.lastIndexOf("/") + 1)
      if (terms.length === 1 && name === terms[0]) {
        exact.push(path)
      } else if (terms.every((term) => name.includes(term))) {
        names.push(path)
      } else if (terms.every((term) => full.includes(term))) {
        fullPaths.push(path)
      }
    }
    return [...exact, ...names, ...fullPaths]
  },
}
