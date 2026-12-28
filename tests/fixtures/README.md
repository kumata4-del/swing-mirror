# 実際の打席と投球の骨格

公開されている映像から MediaPipe で取り出した骨格の点です。映像そのものは入れていません。`truth` は映像を 1 コマずつ見て決めた局面の範囲です。

| ファイル | 元の映像 | 作者 | ライセンス |
|---|---|---|---|
| `left-chest-30fps.json` | [MCarpenter hits ball 2015.ogv](https://commons.wikimedia.org/wiki/File:MCarpenter_hits_ball_2015.ogv) | Johnmaxmena2 | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) |
| `right-back-24fps.json` | [Hiroshima toyo carp 2010 number 38.ogv](https://commons.wikimedia.org/wiki/File:Hiroshima_toyo_carp_2010_number_38.ogv) | Nesnad | [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/) |
| `pitch-right-chest-30fps.json` | [Matt Belisle of the St.Louis Cardinals 2015.webm](https://commons.wikimedia.org/wiki/File:Matt_Belisle_of_the_St.Louis_Cardinals_2015.webm) | Johnmaxmena2 | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) |
| `pitch-right-chest-24fps.json` | [Hiroshima toyo carp 2010 number 18.ogv](https://commons.wikimedia.org/wiki/File:Hiroshima_toyo_carp_2010_number_18.ogv) | Nesnad | [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/) |
| `pitch-left-back-30fps.json` | [Kyle Harrison vs. Rockies 2023.mpg](https://commons.wikimedia.org/wiki/File:Kyle_Harrison_vs._Rockies_2023.mpg) | HRVdriveblue4449 | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |

名前に `-full` が付く 2 つは、同じ映像をいまのモデル（`pose_landmarker_full`）で読んだものです。付かない 2 つは前のモデル（lite）で読んだもので、欠けや外れが多いので、荒れた入力の試験に使います。名前が `pitch-right-` と `pitch-left-` で始まる 3 つは実際の投球で、どれもいまのモデルで読んだものです。

`pitch-drawn-60fps.json` だけは実際の投球でなく、内蔵のお手本を描いた動画（`tools/make_videos.ts`）をいまのモデルで読んだものです。着地の前後で、モデルが体の前と後ろを取り違えています。`truth` は描いた動きの正しい時刻です。

ほかのどのファイルも、元の映像と同じライセンスで使えます。
