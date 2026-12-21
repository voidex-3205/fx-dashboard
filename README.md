# 為替ダッシュボード（fx-dashboard）

[![テスト](https://github.com/voidex-3205/fx-dashboard/actions/workflows/test.yml/badge.svg)](https://github.com/voidex-3205/fx-dashboard/actions/workflows/test.yml)

主要通貨の対円レート、チャート、為替ニュースを 1 画面で見る PWA。ビルド不要の静的ファイルだけで動く。

## 主な機能

- 主要 8 通貨の対円レートと前日比（クリックでチャートを切り替え）
- 通貨換算（ECB 参照レートによる概算。ウォッチリストと同じ全通貨。結果をワンクリックでコピー。金額一覧に出す通貨を選べる）
- ウォッチリスト（任意の通貨ペア。ドラッグで並べ替え）
- レートアラート（レート指定・前日比）。追加・編集・削除、発動履歴と通知。通知しない時間帯と、同時の発動をまとめる設定。対応ブラウザでは、ページを閉じていても定期的に確認（下記）
- チャート：単体（移動平均 25/75 日・ボリンジャーバンド・RSI）／比較（始点 = 100。全通貨から同時に 8 通貨まで）。拡大・移動、数値の表表示（画面読み上げ向け）、CSV 保存
- 為替ニュース：取得元を自動で切り替え、通貨で絞り込み（全通貨）、キーワード保存、既読表示
- 表示状態を URL の `#` 以降に保存（例: `#pair=EURUSD&p=1Y&bb=1`。換算は `&conv=JPYNZD&amt=5000`）
- テーマ（自動・ライト・ダーク）、セクションの折りたたみ、設定の書き出し・読み込み（JSON）
- ホーム画面に追加でき、オフラインでも前回のデータを表示

## データの取得元

| 用途 | 取得元 | 備考 |
|---|---|---|
| レート | [Frankfurter API](https://frankfurter.dev/) | 欧州中央銀行（ECB）の参照レート。営業日の 16:00（中央ヨーロッパ時間）ごろに 1 日 1 回更新（[ECB](https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html)） |
| ニュース | Bing ニュース → Google ニュース → Yahoo!ニュース（経済）の RSS | [rss2json](https://rss2json.com/) 経由で取得。3 つとも rss2json を通すので、rss2json が止まると全部取れなくなる（そのときは保存済みの記事を表示し、3 つのサイトの検索結果へのリンクも出す。保存済みの記事がなければリンクだけ）。2026-12 時点で試した公開の CORS プロキシ（allorigins・codetabs・corsproxy.io）は使えなかったため、切り替え先はない |
| チャート描画 | Chart.js 4.6.3、chartjs-plugin-zoom 3.0.2 | `vendor/` に同梱（npm の配布物そのまま。版は `package.json`）。SRI（integrity）付きで読み込む。zoom 3 からパン・ピンチはブラウザの Pointer Events で動くので、hammerjs は使わない |

## ファイル構成

```
fx-dashboard.html          画面
fx-dashboard.css           スタイル
fx-dashboard.webmanifest   PWA の設定
fx-sw.js                   Service Worker（キャッシュ・オフライン・通知クリック）
fx-icons/                  アイコン
vendor/                    同梱ライブラリ（Chart.js・chartjs-plugin-zoom。npm run vendor で node_modules からコピー）
index.html                 fx-dashboard.html へ転送
js/                        JavaScript（ES モジュール）
  theme-boot.js            描画前にテーマを決める（head で同期読み込み。モジュールではない）
  main.js                  入口。初期化・イベント登録・自動更新・テーマ・折りたたみ
  config.js                定数（通貨・期間・ニュースの定番語など）
  util.js                  汎用関数（保存・日付・数値表示・esc・safeUrl・getJSON など）
  pairs.js                 通貨ペアとクロスレート
  state.js                 画面全体の状態
  alert-core.js            アラート判定・通貨ペア・レートの取得（直近 2 営業日、タイムアウト付き）・IndexedDB の保存先（画面と SW で共有。import / export なし）
  sw-core.js               SW のキャッシュ判定（キーの正規化・近い期間の選択・件数の制限・保存の順番。SW とテストで共有。import / export なし）
  bg-sync.js               ページを閉じている間の確認の画面側（写しの保存・発動記録の取り込み・登録）
  indicators.js            移動平均・ボリンジャーバンド・RSI
  schedule.js              ECB の公表時刻の判定（自動更新の間引き）
  alert-rules.js           アラートの条件判定
  validate.js              設定ファイルの形のチェック
  news-utils.js            ニュースの取得元・記事の整形・重複除去・取得できないときの検索リンク
  chart-table.js           チャートの CSV と数値の表（表示中のチャートは chart.js が bindChart で渡す）
  compare-picks.js         比較チャートで比べる通貨の選択欄と線の色
  converter.js             通貨換算（一覧に出す通貨・コピー）と、通貨の選択欄（換算・ウォッチリストで共通）
  alert-hits.js            アラートの判定・保存・通知と通知の設定・発動履歴・ページを閉じている間の確認の取り込み
                           （一覧を描き直す renderAlerts は、呼び出し側から checkAlerts・applyBackgroundHits に渡す）
  chart.js / rates.js / watch.js / alerts.js / news.js / hash.js / settings.js / pwa.js
                           各セクションの処理（rates.js はレート一覧と取得、alerts.js は登録フォーム・編集・一覧の表）
tests/                     テスト（ブラウザで実行）
package.json               テスト・Lint・型チェックの道具（ESLint・TypeScript・Playwright・axe）の版。画面はビルド不要で、npm の依存はない
package-lock.json          上の版の固定（npm ci で入れる）
playwright.config.mjs      E2E テストの設定
eslint.config.mjs          ESLint の設定
tsconfig.json              画面（js/）の型チェックの設定（strictNullChecks・noImplicitAny。tsc は出力しない。検査だけ）
tsconfig.sw.json           Service Worker（fx-sw.js）の型チェックの設定（tsconfig.json を引き継ぎ、lib は webworker）
types/globals.d.ts         型チェック用の宣言（Chart など、<script> で読み込むもの）
types/models.d.ts          共通のデータの型（アラート・レート・通貨ペア・ニュースの記事など。JSDoc から名前で使う）
types/sw.d.ts              SW の型チェック用の宣言（SW だけのメンバー・periodicsync・importScripts で読むもの）
.github/workflows/test.yml テストの自動実行（GitHub Actions）
.github/dependabot.yml     GitHub Actions の版の更新確認（Dependabot）
```

DOM や通信に依存しない関数は `config.js`・`util.js`・`pairs.js`・`alert-core.js`・`sw-core.js`・`indicators.js`・`schedule.js`・`alert-rules.js`・`validate.js`・`news-utils.js`（と `compare-picks.js` の `compareColors`・`chart-table.js` の `csvCell`）に置き、テストから直接読み込めるようにしている。

## ページを閉じている間のアラート確認

[Periodic Background Sync](https://developer.chrome.com/docs/capabilities/periodic-background-sync) で、ページを閉じていても Service Worker がレートを取得してアラートを判定し、通知する。

- 使えるのは Chrome・Edge・Android 版 Chrome だけ。Firefox と Safari（iOS を含む）は未対応（[caniuse](https://caniuse.com/wf-periodic-background-sync)）
- Chrome では、アプリとしてインストールしていて、サイトの利用状況（エンゲージメント）が十分なときに許可される
- 確認の間隔はブラウザが決める（Chrome では最短 12 時間ほど）。ECB のレートは 1 日 1 回なので、この間隔でも十分
- 登録はアラートがあり、通知が許可されているときだけ。アラートが 0 件になると解除する
- 状態はアラート欄の説明文の下に表示される

しくみ：

1. Service Worker は localStorage を読めないので、画面はアラートを保存するたびに写しを IndexedDB（`fx-bg`）に書く
2. `periodicsync` を受けた Service Worker は、写しのアラートを判定し、発動したら通知して、写しの状態と発動記録（`events`）を更新する
3. 画面は開いたとき・タブに戻ったとき・レートを取得したときに発動記録を取り込み、アラートの状態と発動履歴に反映する。取り込み・画面の判定・写しの更新は 1 つのトランザクションで行い、その後で通知するので、Service Worker の判定と重なっても同じアラートを二度知らせない
4. 通知の設定（通知しない時間帯・まとめて通知）も、変更のたびに写し（`notify`）を書く。時間帯の中に発動したものは通知せず、記録だけ残す

判定の処理は `js/alert-core.js` にまとめ、画面（ES モジュール）と Service Worker（`importScripts`）の両方から読み込む。

## ローカルで動かす

ES モジュールと Service Worker を使うため、`file://` では動かない。http で配信して開く。

```
python -m http.server 8000
```

→ http://localhost:8000/fx-dashboard.html （このフォルダで実行した場合）

## テスト

Node.js などは不要。上と同じように http で配信し、ブラウザで `tests/index.html` を開くと実行され、結果が表で表示される（`window.testResults` にも入る）。

- `tests/harness.js` … 小さなテスト実行器（`describe` / `test` / `eq` / `near` / `ok` / `throws`）
- `tests/unit-tests.js` … 単体テストの入口（`tests/unit/` の各ファイルを読み込むだけ）
- `tests/unit/` … 単体テストの本体。`basics.js`（util・pairs・indicators・schedule）・`alerts.js`・`settings.js`（validate・hash）・`news.js`・`chart.js`・`sw-core.js` に分けている
- `tests/*.spec.mjs` … 画面の E2E テスト（`@playwright/test`。`npx playwright test` で実行）。レートとニュースの API を固定データに置き換え、時計も固定する。テストごとに新しいブラウザのコンテキストで始まる。判定は `expect` で、条件を満たすまで待つ。失敗したときは `test-results/` にトレースが残る（`npx playwright show-trace <ファイル>` で見られる）
  - `e2e.spec.mjs` … 表示・換算・アラートの追加と削除・ニュースの自動更新（折りたたみ中は止まる）・ニュースを取得できないときのリンク・`#` からの状態の復元・比較チャート・取得が重なったときの順番・保存分の表示
  - `actions.spec.mjs` … 利用者の操作。設定の書き出しと読み込み（壊れたファイルも）・アラートの編集と追加できない条件・前日比アラートの発動と発動履歴の消去・達成したアラートの再設定・通知しない時間帯・ウォッチリストの追加と削除とドラッグでの並べ替え・ニュースの通貨の絞り込みとキーワードと既読・チャートの CSV 保存・Ctrl＋ホイールの拡大とドラッグでの移動と拡大リセット・比較する通貨を外したとき・換算の入れ替え・テーマ
    - 自動で確かめていないもの：PWA の更新バナーとインストール（E2E では SW を止めている）、裏での定期確認（periodicSync）、通知の表示、Clipboard API が使えないときのコピー
  - `a11y.spec.mjs` … アクセシビリティとキーボード操作。 `@axe-core/playwright` で、ライトとダークの両方を、最初の表示・アラートや表を開いた状態・比較チャート・アラート発動のお知らせと更新のバナー・編集中の行・スマホ幅（375px）・すべて折りたたんだ状態で調べ、違反が 1 件でもあれば失敗する。キーボード操作も、Tab でページを一周してどの停止点でもフォーカスの印が見えること・見えない要素に止まらないこと、Enter での開閉・Escape での編集の取り消し、欄を描き直してもフォーカスが外れないことなどを確かめる。選択中のカード・期間・単体／比較の `aria-pressed` と、換算結果・エラーなどを読み上げソフトに伝える欄（live region）、「自動更新」の名前と短い説明も確かめる。幅 320px（1280px の画面を 400% に拡大したときと同じ）で横スクロールが出ないことも確かめる（WCAG 1.4.10 リフロー）
    - 画面読み上げソフトでの実際の聞こえ方は自動では確かめられないので、`docs/screen-reader-check.md` の手順で人が NVDA で確かめる。画面やラベルを変えたら、その手順書も合わせて直す
  - `e2e-fixtures.mjs` … 共通の準備（固定データ・`open()`・API の置き換えとコンソールエラーの確認をする `useMockApis()`）。各 spec の先頭で `useMockApis()` を呼ぶ
- `tests/run-local.ps1` … 下記の CI と同じテストを手元で一度に実行する（Windows の PowerShell）
- `tests/check-sw.py` … `fx-sw.js` の `SHELL` の漏れ、`VERSION` の上げ忘れ、同梱ライブラリの `integrity` のずれ、`fx-dashboard.html` の `modulepreload` と `js/main.js` からたどれるモジュールのずれを調べる（Python 3 の標準ライブラリだけで動く）
- `tests/sync-vendor.mjs` … `vendor/` のライブラリを `package-lock.json` の版にそろえる。`npm run vendor` で node_modules からコピーして `integrity` を書き換え、`npm run test:vendor`（`--check`）で中身と `integrity` が合っているか、使わないファイルが残っていないかを調べる

`tests/` は Service Worker の対象外なので、常に最新のファイルで実行される。

### 自動実行（CI）

push と pull request のたびに GitHub Actions（`.github/workflows/test.yml`）が次を実行する。どれかが失敗するとジョブが失敗する。結果は上のバッジと GitHub の Actions タブで確認できる。

1. `tests/check-sw.py`：push なら直前の commit、pull request なら基準のブランチと比べて、画面のファイルが変わったのに `VERSION` が同じなら失敗する。`js/` のファイルが `SHELL` から漏れていても失敗する。
   `tests/sync-vendor.mjs --check`：`vendor/` が `package-lock.json` の版の配布物と違うか、`integrity` が合わなければ失敗する。
2. Lint：`npx eslint .`（設定は `eslint.config.mjs`。未定義の変数・使っていない変数・import 漏れなど）。
   型チェック：`npx tsc -p .`（画面。設定は `tsconfig.json`。`js/` のすべて）と `npx tsc -p tsconfig.sw.json`（`fx-sw.js`）。`npm run typecheck` で 2 つを実行する。JSDoc の型注釈で検査し、出力はしないので、画面はビルド不要のまま。`strict` のうち有効なのは `strictNullChecks` と `noImplicitAny`（暗黙の any の禁止）。型が決まらない外部の値（JSON・Chart.js など）は `any` と明示する。共通のデータの型は `types/models.d.ts` にあり、`/** @param {FxAlert} a */` のように使う。DOM の要素の型は `/** @type {HTMLInputElement} */ (式)` の形で付ける。`$()` は any を返す。
3. 単体テスト：Ubuntu 上で `python3 -m http.server` を起動し、Playwright のヘッドレス Chromium で `tests/index.html` を開いて、`tests/run-headless.mjs` が結果を判定する（失敗したテストかコンソールエラーがあれば失敗）。
4. E2E テスト：`npx playwright test`（`tests/*.spec.mjs`）が `fx-dashboard.html` を開いて操作する。失敗したときは、レポートとトレースを Actions の成果物（`playwright-report`、7 日間）に保存する。

ESLint・TypeScript・Playwright などの版は `package.json` と `package-lock.json` で固定し、CI は `npm ci` で入れる。

手元で同じことをするなら、Python 3 と Node.js を入れたうえで、このフォルダで次を実行する：

```
npm ci
npx playwright install chromium
```

あとは `tests/run-local.ps1` が、ポート 8000 で静的サーバーを立て、1〜4（型チェックを含む）を順に実行する（SW の検査は直前の commit と比べる。ポートは `-Port` で変えられる。入っている版が `package-lock.json` と違えば止まる）：

```
powershell -ExecutionPolicy Bypass -File tests/run-local.ps1
```

E2E テストだけなら `npx playwright test` でもよい（静的サーバーは自動で起動する）。

## 公開（更新）するとき

Service Worker は画面のファイルを **版（`fx-sw.js` の `VERSION`）ごとにまとめてキャッシュ** し、同じ版の間はキャッシュだけを返す（1 ファイルずつ入れ替えると新旧のモジュールが混ざって動かなくなるため）。

1. HTML・CSS・`js/` のどれかを変えたら、`fx-sw.js` の `VERSION` を上げる（例: `v10` → `v11`）。**上げないと利用者に届かない。**
2. `js/` にファイルを足したり消したりしたら、`fx-sw.js` の `SHELL` の一覧も合わせる（漏れるとオフラインで動かない）。画面のモジュールなら `fx-dashboard.html` の `<link rel="modulepreload">` も合わせる（import を 1 段ずつたどらず、並行して読み込むため）。
3. ライブラリのバージョンを変えるときは、`npm install -D -E chart.js@<版> chartjs-plugin-zoom@<版>`（Dependabot の PR ならそのブランチで `npm ci`）のあと `npm run vendor` を実行する。`vendor/` のファイルと `fx-dashboard.html` の `integrity` が差し替わる。ライブラリを足したり消したりするときは、`tests/sync-vendor.mjs` の `LIBS` と `fx-sw.js` の `LIBS`、HTML の `<script>` も合わせる。`vendor/` は改行を変換しない設定（`.gitattributes`）にしてある（変換されるとハッシュが合わなくなる）。
4. 通信先や読み込み元を増やしたら、`fx-dashboard.html` の Content-Security-Policy（`<meta>`）にも足す。インラインの `<script>` と `style="…"` 属性は CSP で止まるので使わない（色などは JS で `element.style` に入れる）。

1 と 2 の漏れ、3 の `integrity` のずれは CI（`tests/check-sw.py`）が検出する。push の前に手元で `python tests/check-sw.py HEAD` を実行しても確かめられる。

利用者の画面では、新しい版の Service Worker に切り替わると「新しいバージョンがあります」と表示され、［再読み込み］で反映される。ホーム画面から開きっぱなしの場合も、タブに戻ったとき（前回の確認から 1 時間以上たっていれば）更新を確かめる。

レートとニュースのデータは `fx-data-v2` に別に保存しており、`VERSION` を上げても消えない。

## 依存の更新

- GitHub Actions（`actions/checkout` など）と npm（`package.json` の ESLint・`@eslint/js`・`globals`・TypeScript・Playwright・`@axe-core/playwright`）は、Dependabot（`.github/dependabot.yml`）が毎週確かめ、新しい版があれば pull request を作る。CI が通ればマージする。
- `playwright` と `@playwright/test` は同じ版にそろえる（Dependabot は 1 つの pull request にまとめる）。手で上げるときは `npm install -D -E playwright@<版> @playwright/test@<版>` で、`package-lock.json` も一緒にコミットする。
- `vendor/` のライブラリ（`chart.js`・`chartjs-plugin-zoom`）も Dependabot が 1 つの pull request にまとめて上げる。ただし `package.json` しか変わらないので、CI の `vendor/` の検査で落ちる。そのブランチで「公開（更新）するとき」の 3 の手順を行い、`fx-sw.js` の `VERSION` を上げてコミットする。

## 設定の保存

設定は `localStorage` に `fx:` で始まるキーで保存する。ニュースのキャッシュは `fx:news:<検索語>`（定番・保存したキーワード・表示中の語の分だけ残す）。
