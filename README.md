# SwingMirror

お手本と自分のバッティング動画を、インパクトを 0.00 秒にそろえて見比べ、直すところを 3 つ教える Web アプリです。
骨格の解析も比較もブラウザの中で終わります。動画はどこにも送られません。API キーも登録も要りません。

## 使い方

1. 開くとデモが動き出します。上のタブで 3 種類（体の突っ込み、ドアスイング、頭のブレ）を切り替えられます。
2. 「自分」の「動画を選ぶ」から、自分のスイングを入れます。MP4 / MOV / WebM に対応し、ドラッグ＆ドロップもできます。お手本の動画が無ければ、内蔵のお手本と比べます。
3. 2 人の体の向きが画面の中で逆なら、自動で左右を反転します。「反転」でいつでも戻せます。
4. インパクトがずれていたら「ずれを直す」を押し、1 コマずつ動かすか、正しいコマを出して「このコマをインパクトに」を押します。
5. 「重ねる」で 2 人を重ね、「レポートを保存」で 1 枚の画像にします。

キーボードでは、スペースで再生、← → でコマ送り、1〜5 で局面へ移動します。

### うまく解析できる撮り方

- 打者の胸側の真横にスマホを置き、動かさずに撮る。背中側からでも解析できますが、手元が隠れるぶん精度が落ちます。
- 頭から足先まで、いつも画面に入れる。
- 60 fps 以上で撮る。30 fps ではインパクトが 1 コマ（約 0.03 秒）ずれることがあります。
- 1 本に 1 スイング。複数入っているときや、スロー動画の速さを読み違えたときは、「ずれを直す」の「場所と速さを選び直す」で直せます。

1 台のカメラでは奥行きが推定になるので、腰と胸の回転は目安です。

## 公開する（GitHub Pages）

`docs/` にビルド済みのサイトが入っています。リポジトリを push し、Settings の Pages で Source を「Deploy from a branch」、場所を `main` の `/docs` にすると公開されます。

## 開発

```
npm ci
npm run dev          手元で開く
npm test             単体テスト
npm run build        docs/ を作り直す
python tests/browser.py pc,tate,yoko play     実 Chrome での試験（操作のすべて。files にすると動画 2 本の解析）
```

Node.js 24 以上。実 Chrome の試験には Python の `playwright` と、Google Chrome、`ffmpeg` が要ります。
画面の文言を変えて新しい漢字を使ったら、`tools/make_fonts.py` で書体を作り直します（足りない文字は `npm test` が知らせます）。

| 場所 | 中身 |
|---|---|
| `src/core/` | 骨格の補間と平滑化、反転、同期、点数 |
| `src/media/` | 動画の読み込みと骨格の取り出し |
| `src/view/` | 並べる、重ねる、レポートの描画 |
| `src/ui/`、`src/main.ts` | 画面と操作 |
| `src/sports/batting/` | バッティングだけのこと（局面、指標、助言、デモ） |

種目を足すときは、`src/types.ts` の `Sport` を満たすフォルダを `src/sports/` に作り、`src/sports/index.ts` に 1 行加えます。ほかの場所は種目を知りません。
仕様は `SPEC.md`、判断の理由は `DECISIONS.md` にあります。

## 使っているもの

- [MediaPipe Pose Landmarker](https://ai.google.dev/edge/mediapipe/solutions/vision/pose_landmarker)（Apache-2.0）。`public/mediapipe/` に同梱
- [Mediabunny](https://mediabunny.dev/)（MPL-2.0）。改変せずに使用
- IBM Plex Sans JP、Barlow Condensed（SIL OFL 1.1）。使う文字だけに絞って同梱

ライセンス全文は `public/licenses.txt` にあります。検査に使う実際の打席の骨格データの出典は `tests/fixtures/README.md` に書きました。
