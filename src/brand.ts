/** The name people see: in the head of the page, in its title, on the report and in the name of its file. To give the app another one, change this line, run tools/make_fonts.py and tools/make_cards.ts, and build. */
export const BRAND = 'FormMirror'

/** Where the site is published. Links shared elsewhere need whole addresses for their picture. */
export const SITE = 'https://kumata4-del.github.io/swing-mirror/'

/** One page for every sport, the same but for what it opens with and what a shared link says. The first is the front page. */
export const PAGES = [
  { sport: 'batting', file: 'index.html', card: 'card.jpg', title: `${BRAND} お手本と比べて直すバッティング`, about: 'お手本と自分のスイング動画をインパクトでそろえて比べ、直すところを3つ教えます。動画は端末の外に出ません。' },
  { sport: 'pitching', file: 'pitching.html', card: 'card-pitching.jpg', title: `${BRAND} お手本と比べて直すピッチング`, about: 'お手本と自分の投球動画をリリースでそろえて比べ、直すところを3つ教えます。動画は端末の外に出ません。' },
]
