import type { Elements } from "claude-code"
import type { SideChatAction, SideChatSnapshot } from "../../application/side-chat-state/side-chat-state.ts"

export const SIDE_CHAT_INPUT_KEY = "session-rail-side-chat-question"
export const SIDE_CHAT_LABEL = "サイドチャット (/btw)"

export function renderSideChat(
  { Box, Button, Input, Text }: Pick<Elements["terminal"], "Box" | "Button" | "Input" | "Text">,
  snapshot: Exclude<SideChatSnapshot, { kind: "closed" }>,
  dispatch: (action: SideChatAction) => void,
) {
  const heading = Text({ weight: "semibold", children: [SIDE_CHAT_LABEL] })
  if (snapshot.kind === "sending") {
    return Box({ flexDirection: "column", children: [
      heading,
      Text({ dimColor: true, children: ["サイドチャットを開いています…"] }),
    ] })
  }
  const { editor } = snapshot
  return Box({ flexDirection: "column", children: [
    heading,
    Input({
      key: SIDE_CHAT_INPUT_KEY,
      label: "質問",
      placeholder: "本編と別に聞きたいこと",
      value: snapshot.draft,
      autoFocus: true,
      submitLabel: "送信",
      onInput: (value) => dispatch({ kind: "edit", editor, value }),
      onSubmit: (value) => dispatch({ kind: "submit", editor, value }),
    }),
    Button({
      key: "session-rail-side-chat-cancel",
      label: "キャンセル",
      plain: true,
      onPress: () => dispatch({ kind: "cancel", editor }),
    }),
    ...(snapshot.sendFailed ? [Text({ color: "error", children: ["送信できません。再試行するか、本編で /btw 質問 を実行してください。"] })] : []),
  ] })
}
