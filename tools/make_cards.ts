/** The pictures that links to the site show elsewhere, one for every page: node tools/make_cards.ts */
import { createCanvas, GlobalFonts } from '@napi-rs/canvas'
import { writeFileSync } from 'node:fs'
import { BRAND, PAGES } from '../src/brand.ts'
import { sideOf } from '../src/pair.ts'
import { sports } from '../src/sports/index.ts'
import { COLOR, FONT } from '../src/theme.ts'
import type { Ctx } from '../src/types.ts'
import { drawPanel } from '../src/view/panel.ts'

for (const [file, name] of [['jp-400', 'SM JP'], ['jp-700', 'SM JP'], ['num-600', 'SM Num']]) GlobalFonts.registerFromPath(`src/assets/fonts/${file}.woff2`, name)

for (const { sport: id, card } of PAGES) {
  const sport = sports.find(s => s.id === id)!, [demo] = sport.demos
  const canvas = createCanvas(1200, 630), ctx = canvas.getContext('2d') as unknown as Ctx
  ctx.fillStyle = COLOR.bg
  ctx.fillRect(0, 0, 1200, 630)
  ;([['ideal', demo.ideal()], ['self', demo.self()]] as const).forEach(([role, clip], n) => {
    const side = sideOf(sport, role, { clip, flip: false }), x = 444 + n * 380
    drawPanel(ctx, { x, y: 0, w: 376, h: 630 }, side, side.analysis.phases[sport.anchor], { picture: true, bones: true, tool: true, trace: true, joint: true, level: false, headLine: true }, sport, true)
    write(side.name, x + 16, 40, `700 24px ${FONT}`, COLOR[role])
  })
  write(BRAND, 48, 250, `600 72px ${FONT}`)
  write(sport.label, 48, 312, `700 36px ${FONT}`)
  write('お手本と並べて、', 48, 380, `400 26px ${FONT}`, COLOR.dim)
  write('直すところが3つわかる', 48, 418, `400 26px ${FONT}`, COLOR.dim)
  writeFileSync(`public/${card}`, canvas.toBuffer('image/jpeg', 82))

  function write(text: string, x: number, y: number, font: string, color: string = COLOR.text) {
    ctx.font = font
    ctx.fillStyle = color
    ctx.fillText(text, x, y)
  }
}
