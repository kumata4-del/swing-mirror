/** Its message is for the person at the screen: what happened, then what to do. */
export class MediaError extends Error {}

/** What is on show is not the ideal that is kept under its number any more. It can be kept as another one. */
export class Adrift extends MediaError {}

export const trouble = {
  browser: 'このブラウザでは動画を解析できません。最新のChrome、Edge、Safariのどれかで開いてください。',
  file: 'このファイルは動画として開けませんでした。壊れていないMP4、MOV、WebMの動画を選んでください。',
  hevc: 'この動画はHEVCという形式で、このブラウザでは開けません。撮影したスマートフォンでこのページを開くか、カメラの設定を「互換性優先」（H.264）にして撮り直してください。',
  codec: 'この動画の形式は、このブラウザでは開けません。H.264のMP4に変換してから選んでください。',
  decode: '動画の途中で読み取れなくなりました。ファイルが壊れているか、このブラウザが苦手な形式です。別の動画を選ぶか、H.264のMP4に変換してお試しください。',
  nobody: '動画の中に人が見つかりませんでした。全身が大きく映っている動画を選んでください。',
  model: '解析に使うファイルを読み込めませんでした。はじめの1回は通信が必要です。つながる場所でもう一度お試しください。',
  memory: 'メモリが足りず、解析を続けられませんでした。ほかのタブを閉じるか、短く切った動画でお試しください。',
  full: '端末の空きが足りず、保存できませんでした。使わないマイ見本を消すか、短く切った動画でお試しください。',
  store: 'このブラウザでは見本の保存を使えません。プライベートブラウズのときは、ふつうのタブで開いてください。',
  gone: 'この見本は、もう保存されていません。',
  replaced: '別のタブで解析し直された見本なので、ここでの変更は保存していません。',
}

export const isMemory = (e: unknown) => /memory|allocat/i.test(String(e))
