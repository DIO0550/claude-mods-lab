import assert from "node:assert/strict"
import test from "node:test"
import { SideQuestion } from "../side-question.ts"

test("空白だけの入力はサイド質問として扱わない", () => {
  assert.equal(SideQuestion.fromInput(""), null)
  assert.equal(SideQuestion.fromInput(" \n　\t"), null)
})

test("質問の前後だけを整え、途中の改行や記号は残す", () => {
  assert.deepEqual(SideQuestion.fromInput("　この挙動は？\n一行目の `/diff` について  "), {
    text: "この挙動は？\n一行目の `/diff` について",
  })
})
