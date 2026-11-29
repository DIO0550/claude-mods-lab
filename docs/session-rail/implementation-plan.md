# session-rail 設計・仕様メモ

Claude Code CLI で会話を続けながら、現在セッションの環境・コンテキスト・変更・サブエージェント・ファイル・バックグラウンド作業を確認する Mod（`plugins/session-rail`、起動コマンド `/rail`）の設計メモ。画面モックは [design.html](design.html)。

## 範囲

- **実装済み**: `/rail` の開閉と `dock` / `inline` 配置、「概要」タブ（環境・コンテキスト使用量と内訳・ローカル差分・`/diff` 起動・PR と CI・tmux でのターミナル起動・サイドチャット）、「サブエージェント」タブ、「ファイル」タブ（閲覧・プレビュー・変更フィルタ・閲覧位置復元）、「タスク」タブ
- **試作**: [tmux 左ペインの変更一覧](#tmux-左ペインの変更一覧)。Mod 単体では左右に分けられないため、左は tmux、会話と概要は既存の Claude Code 画面を使う。
- **対象外**: Claude Desktop 本体の変更、別セッションへの切り替え、埋め込みブラウザ／ターミナル、自前エディタ

## 構成

| パス | 役割 |
| --- | --- |
| `plugins/session-rail/.claude-plugin/plugin.json` | Mod のメタデータ |
| `plugins/session-rail/hooks/hooks.json` | hooks モジュールのエントリ指定 |
| `plugins/session-rail/hooks/register.ts` | ホストのイベント登録と各層の接続 |
| `plugins/session-rail/src/domain/` | セッションイベント、コンテキスト使用量・内訳、worktree、ローカル差分、PR、サブエージェント、ファイル、タスクの型と判断ロジック |
| `plugins/session-rail/src/application/` | 状態管理とデータ取得の制御（`SummarySources` などの抽象ポート経由で取得） |
| `plugins/session-rail/src/infrastructure/claude-code/` | Claude Code API・tmux ターミナルとの接続 |
| `plugins/session-rail/src/infrastructure/git/` | worktree 検出と Git コマンド出力の解析 |
| `plugins/session-rail/src/infrastructure/github/` | `gh` 経由の PR / CI 取得 |
| `plugins/session-rail/src/presentation/` | `dock` / `inline` それぞれの表示組み立て |

`domain` は外部 API や描画に依存せず、`application` は `domain` と取得口インターフェースのみに依存する。`ui.render` は現在のスナップショットを描画するだけで、描画中に Git や `gh` を起動しない。

### ペインの状態遷移

```mermaid
stateDiagram-v2
    state "閉じている" as Closed
    state "配置待ち" as Opening
    state "右に表示" as Dock
    state "入力欄上に表示" as Inline
    [*] --> Closed
    Closed --> Opening : /rail
    Opening --> Dock : dock
    Opening --> Inline : inline
    Opening --> Closed : 中断・配置不可
    Dock --> Inline : 表示条件の変化
    Inline --> Dock : 表示条件の変化
    Dock --> Closed : 閉じる
    Inline --> Closed : 閉じる
```

ペインの配置待ちとデータ取得待ちは別に追跡し、配置前にターン完了が届いても配置成功後の初回取得は取り消さない。各セクション（環境・コンテキスト・ローカル差分・PR）は個別に状態を持ち、どれか一つが失敗しても他は表示する。

## データと振る舞い

### 更新タイミング

- ペインを開いたら先に環境・コンテキスト・ローカル差分を表示し、PR は後から差し込む。
- 表示中はメインターン完了時に再取得する。サブエージェントタブ表示中はサブエージェントの開始・完了でも一覧を更新する。
- セッション ID・worktree・ブランチの組が取得途中で変わったら、古い結果は破棄する。
- ペインを閉じたら作業情報の自動取得を止め、進行中の取得結果も破棄する。応答終了時のタスク報告だけは、次に開くときのためメモリに保持する。Git や `gh` が使えない場所でも `/rail` は開ける。

### 各項目の仕様

- **環境**
  - `$.session.cwd()` から実際の Git worktree を検出する（メインのチェックアウトには置き換えない）。detached HEAD のコミット ID 短縮は表示層で行う。
- **ターミナル（tmux）**
  - `/rail` を開いたときに起動元の tmux ペインを確認し、利用できる場合のみ概要に「ターミナルを下に開く (tmux)」を表示する。
  - ボタンを押した時点の作業フォルダで元のペインの下にシェルを分割起動し、アクティブなペインは元のまま維持する。別サーバーへの接続や入力欄へのコマンド書き込みはしない。
- **サイドチャット**
  - 概要に専用の質問欄を開く。本編の入力欄は読み書きせず、空の質問やキャンセルでは送信しない。
  - Enter で質問を `$.command.run({ command: "btw", args })` に渡す。回答表示は組み込みの `/btw` に任せる。本編が応答中ならターン終了後に実行される。
  - 呼び出しに失敗したときは質問を欄に残し、再試行か手動実行を案内する。
- **ローカル差分**
  - 現在の worktree で `HEAD` との差分行数を集計し、未追跡ファイルは件数を分ける。バイナリなど行数が出ない変更は推測しない。
  - ローカル差分と PR 差分は別々に扱う。コミットするとローカル差分だけが変わり、PR 側は再取得で更新する。
  - 「ローカル差分を開く」は組み込みの `/diff` を呼び、直接起動できない場合は手動実行を案内する。
- **PR と CI**
  - 現在の worktree で `gh pr view --json` を実行し、応答後に worktree とブランチを再確認してから表示する。Git 管理外や detached HEAD では問い合わせない。
  - 「PR なし」と未認証・通信失敗による「取得不可」を区別する。
  - CI はチェックランとコミットステータスから実行中・成功・失敗・チェックなし・スキップ・取得不可を判別し、未知の応答を成功扱いにしない。
- **コンテキスト**
  - 折りたたみ時は `$.session.usage()` の合計を表示する。初回応答前などは `0%` ではなく「未計測」とする。
  - 内訳を開いたときだけ `$.session.usage({ breakdown: "summary" })` のローカル推計を取得する（開いている間はメインターン完了でも更新）。
  - 展開時の合計・各行・色バーの分母は推計の `rawMaxTokens` で揃える。`used`・`buffer`・`free` を色分けし、`deferred` は別枠にして使用量やバーに含めない。
  - 非対応バージョンや取得失敗時は通常表示を残し、`/context` を案内する。
- **サブエージェント**
  - `$.agent.list()` が返す現在セッションのサブエージェントのみ表示し、エージェントチームのメンバーは混ぜない。
  - 読み取り専用とし、行の展開や選択で会話の入力先を変えない。
- **ファイル**
  - 現在の worktree を起点に、開いたフォルダの直下のみ 20 件ずつ表示する。`.git` は除外し、シンボリックリンクはたどらない。
  - プレビューは UTF-8 テキストの先頭（最大 4 KiB・40 行）まで。Git 状態が取得できなくても閲覧できる。
  - 「変更ありだけ表示」はページ分けの前に変更のある項目とその親フォルダで絞り込む。未追跡フォルダは `.gitignore` に従って配下を補う。削除済みファイルは実ファイル一覧に載せず `/diff` で確認する。
  - 同じセッション・worktree でタブを往復するときは閲覧位置と絞り込みを復元し、フォルダ一覧と選択中ファイルを再取得する。ペインを閉じるか「一覧を更新」でリセットする。
- **バックグラウンドタスク**
  - `classic.Stop` の `background_tasks` のうち、現セッション ID に対応するシェル、監視、ワークフロー、MCP タスクの待機中・実行中の項目を表示する。セッション終了時に破棄する。
  - 組み込みの `/tasks` は呼ばず、別の Claude セッションやサブエージェントは表示しない。説明と状態だけを表示し、コマンドや出力の詳細、タスクの停止は扱わない。
  - 一覧は応答終了時点のもので、常時監視は行わない。初回報告前、一覧が渡されない場合、報告に対象タスクがない場合を区別する。組織設定によりフックが実行されない環境では未取得のままになる。

## 実機確認の記録

Claude Code 2.1.332（Linux 擬似端末）で、メインとは別の Git worktree に未コミット変更を置いた状態で確認した。

| 表示モード | 端末幅 | ペインの位置 |
| --- | ---: | --- |
| fullscreen | 158 列 | 会話の右 |
| fullscreen | 82 列 | 入力欄の上 |
| classic | 158 列 | 入力欄の上 |

- 各条件で `/rail` を開き、キーボードでファイルプレビューまで操作できた。
- 概要タブ表示中にファイルを編集して戻ると、新しい内容と Git 変更マークが反映された。
- `Esc` で閉じたあと、プロンプトに入力復帰できた。
- 未確認: 実際のモデルを使った送信、macOS の通常ターミナル、tmux。

### サイドチャット

同じ 3 条件で、組み込みの回答を閉じたあとも本編の下書きが残ることを確認した。回答はローカルのテストサーバーから返し、次の本編リクエストにサイドチャットの質問と回答が混ざらないことも確認した。

右ペインのフォーカスが残る場合は、最初の Esc でペインを閉じずにキーを返し、次の Esc で回答を閉じた。本編の応答中に送ったサイド質問は、ターン終了後に実行された。

### バックグラウンドタスク

同じ 3 条件で、Claude Code に無害な待機用シェルをバックグラウンド実行させた。応答終了後にタスク名と「実行中」を表示し、シェルの終了通知に続く応答が終わると一覧から消えることを確認した。モデル応答はローカルのテストサーバーから返した。

## 左右同時表示の検討

**Mod 単体では左に探索、右に概要を常駐させられない。** 端末の Mods API には左右を指定する引数がなく、別 ID で複数のペインを開いても、Claude Code は同じ場所のタブとして扱う。現行の `/rail` のタブ構成は維持する。

### 複数ペインの確認結果

Claude Code 2.1.332 を Linux の擬似端末で動かし、検証用 Mod のコマンドから別 ID のペインを 2 つ開いた。どの条件でも `$.ui.panes()` は 2 件を配置済み（`isPlaced`）と返したが、表示中（`isShown`）は 1 件だけだった。手前を閉じると、もう一方の内容が同じ場所に現れた。

| 表示モード | Claude Code が受け取る端末幅 | 表示場所 |
| --- | ---: | --- |
| fullscreen | 110、127、158 列 | 右（`dock`） |
| fullscreen | 82、109 列 | 入力欄上（`inline`） |
| classic | 158 列 | 入力欄上（`inline`） |

開いたまま 127 列から 109 列に縮めると入力欄上へ移り、110 列に戻すと右に戻った。この境目は今回のバージョンで確認したもので、Mod がユーザー操作なしにペインを開くときの条件とは別。

### tmux 左ペインの変更一覧

右の概要に「左に変更一覧 (tmux)」を追加した。開始時点の作業フォルダから Git の変更を読み、もう一度作業フォルダが同じことを確認して表示する。現セッションの worktree にあるステージ済み・未ステージ・未追跡の変更が対象で、ファイル本文は読まない。最大 10 件を表示し、長いパスは前後を残して省略する。

元の tmux ペインを指定し、ズーム中でないことと 141 列以上あることを確認してから、左に幅 30 列の空ペインを作る。境界 1 列を引いても Claude Code 側に 110 列残すための幅。Git の表示用テキストは `split-window -I` の標準入力へ渡す。左でシェルを起動せず、元のペインにキーを送らない。

一覧の自動更新や、右で `/rail` を閉じたときの左ペインの自動終了は行わない。左は tmux のプレフィックスキー → `x` で閉じる。サブエージェントや全ファイルの探索は、引き続き `/rail` のタブを使う。

Claude Code 2.1.332 の擬似端末では、tmux をテスト用プロセスに置き換え、141 列で変更一覧を渡し、140 列では分割しないことを確認した。実 tmux が使える環境で次を実行すると、専用の一時サーバーで左の内容と幅、元ペインのフォーカスを確認できる。今回の Linux 検証環境ではソケット作成が拒否され、このテストの分割までは進まなかった。

```sh
SESSION_RAIL_TMUX_SMOKE=1 node --test plugins/session-rail/src/infrastructure/claude-code/__tests__/tmux-terminal.live.ts
```

### tmux で配置だけを試す

tmux には左側にペインを作る指定がある。左は別の端末、中央と右は同じ Claude Code 画面とし、右側は既存の `/rail` を使う。表示の広さを確かめるだけなら、左に仮のシェルを開けばよい。

tmux のペインが 1 つだけの作業用ウィンドウで、リポジトリのルートから実行する。

```sh
tmux split-window -h -b -d -l 30 -t "$TMUX_PANE"
claude --plugin-dir ./plugins/session-rail --settings '{"tui":"fullscreen"}'
```

元のペインで `/rail` を開き、右に表示されるか確認する。例では左が 30 列なので、境界 1 列も引くと、全体が 141 列のとき Claude Code 側には 110 列残る。試し終えたら左のシェルだけを `exit` で閉じる。今回の Linux 検証環境では tmux 用ソケットを作成できず、分割後のフォーカスや表示は未確認。

左にサブエージェントも載せる場合は、同じ worktree でも別の Claude セッションが存在し得るため、worktree のパスだけでは関連付けない。元の Mod からセッション ID に結びつけた必要最小限の状態を渡す方法を、対象を決めてから設計する。別の Claude Code を起動して状態を代用する案は採らない。

## 参考

- [Claude Code Mods 作成ガイド](https://code.claude.com/docs/en/plugins/mods/create)
- [Mods UI ガイド](https://code.claude.com/docs/en/plugins/mods/interface)
- [tmux のペイン分割](https://man.openbsd.org/tmux#split-window)
- [Mods API リファレンス](https://code.claude.com/docs/en/plugins/mods/reference)
- [応答終了時の Stop フック](https://code.claude.com/docs/en/hooks#stop-input)
- [公開型定義 (`claude-code.d.ts`)](https://github.com/anthropics/claude-code/blob/main/mods/types/claude-code.d.ts)
- [Mods テストガイド](https://code.claude.com/docs/en/plugins/mods/test)
- [GitHub CLI `gh pr view`](https://cli.github.com/manual/gh_pr_view)
