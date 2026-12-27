# 実際の打席の骨格

公開されている映像から MediaPipe で取り出した骨格の点です。映像そのものは入れていません。`truth` は映像を 1 コマずつ見て決めた局面の範囲です。

| ファイル | 元の映像 | 作者 | ライセンス |
|---|---|---|---|
| `left-chest-30fps.json` | [MCarpenter hits ball 2015.ogv](https://commons.wikimedia.org/wiki/File:MCarpenter_hits_ball_2015.ogv) | Johnmaxmena2 | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) |
| `right-back-24fps.json` | [Hiroshima toyo carp 2010 number 38.ogv](https://commons.wikimedia.org/wiki/File:Hiroshima_toyo_carp_2010_number_38.ogv) | Nesnad | [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/) |

名前に `-full` が付く 2 つは、同じ映像をいまのモデル（`pose_landmarker_full`）で読んだものです。付かない 2 つは前のモデル（lite）で読んだもので、欠けや外れが多いので、荒れた入力の試験に使います。

どのファイルも、元の映像と同じライセンスで使えます。
