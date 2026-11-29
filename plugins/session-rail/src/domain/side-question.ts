export type SideQuestion = { readonly text: string }

export const SideQuestion = {
  fromInput(input: string): SideQuestion | null {
    const text = input.trim()
    return text.length > 0 ? { text } : null
  },
}
