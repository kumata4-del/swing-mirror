"""The built site in real Chrome. All three screen sizes, or some of them:

    python tests/browser.py pc,tate,yoko play      python tests/browser.py pc files

play: demos, player, both views, layers, mirror, hand-made sync, report. files: two uploaded videos, bad files, offline.
models: a video as the ideal, its name, kept, back after a reload with one press, removed, no room, no storage.
pitch: the other sport, from its address to its report.
tabs: one kept ideal in two tabs of the browser, changed and removed in either.
--shots DIR keeps pictures to look at. Needs: pip install playwright, Google Chrome, ffmpeg, npm run build.
"""
import base64
import pathlib
import re
import struct
import subprocess
import sys
import tempfile
import time

from chrome import ROOT, VIEWS, chrome, open_page, site

OVERFLOW = """() => {
  const W = innerWidth, bad = []
  if (document.documentElement.scrollWidth > W) bad.push(`page ${document.documentElement.scrollWidth} > ${W}`)
  for (const e of document.querySelectorAll('body *')) {
    const r = e.getBoundingClientRect(), s = getComputedStyle(e)
    if (!r.width || !r.height || e.closest('svg[hidden]') || (s.position === 'absolute' && r.width <= 1)) continue
    const name = `${e.tagName}.${e.className?.baseVal ?? e.className} "${e.textContent.trim().slice(0, 16)}"`
    // The row of kept ideals scrolls sideways, and long names end in dots.
    const row = e.closest('#shelf')
    if ((r.right > W + 1 || r.left < -1) && (!row || row === e)) bad.push(`out ${name} ${Math.round(r.left)}-${Math.round(r.right)}`)
    if (e.clientWidth && e.scrollWidth > e.clientWidth + 1 && s.overflowX !== 'visible' && row !== e && s.textOverflow !== 'ellipsis') bad.push(`cut ${name}`)
    if (e.matches('button, select, a.button, #layers label') && (r.height < 35.5 || r.width < 35.5)) bad.push(`small ${name} ${Math.round(r.width)}x${Math.round(r.height)}`)
  }
  // The head of the page keeps the height the rest of it counts on.
  const head = document.querySelector('.top'), end = head.getBoundingClientRect().bottom
  for (const e of head.children) if (e.getBoundingClientRect().bottom > end + 1) bad.push(`below the head: ${e.id || e.className}`)
  // The ground is at 92 % of a picture, the ankles a little above it. No name may lie on them.
  for (const pane of document.querySelectorAll('.pane:not(.both)')) {
    const [name, picture] = ['figcaption', 'canvas'].map(e => pane.querySelector(e).getBoundingClientRect())
    if (name.height && name.bottom > picture.top + 0.85 * picture.height && name.top < picture.bottom) bad.push(`on the feet: ${pane.className} name ${Math.round(name.top)}-${Math.round(name.bottom)}, picture ${Math.round(picture.top)}-${Math.round(picture.bottom)}`)
  }
  return bad
}"""

BRAND = re.search(r"BRAND = '(.+?)'", (ROOT / "src/brand.ts").read_text("utf-8"))[1]

# How much of a canvas is teal and orange, where the middle of each colour is (0 to 1 from the left), and a 24 by 24 miniature.
# It reads a copy: reading the canvas itself would make Chrome complain and paint it without the graphics card from then on.
LOOK = """canvas => {
  const { width: w, height: h } = canvas, copy = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true })
  copy.drawImage(canvas, 0, 0)
  const d = copy.getImageData(0, 0, w, h).data
  const small = new Array(576).fill(0), cell = w * h / 576
  let ideal = 0, self = 0, ix = 0, sx = 0
  for (let i = 0, n = 0; i < d.length; i += 4, n++) {
    const r = d[i], g = d[i + 1], b = d[i + 2], x = n % w
    small[((n / w * 24 / h) | 0) * 24 + ((x * 24 / w) | 0)] += (r + g + b) / cell
    if (g > r + 70 && b > r + 60) { ideal++; ix += x }
    if (r > b + 110 && r > g + 60) { self++; sx += x }
  }
  return { ideal, self, idealX: ix / ideal / w, selfX: sx / self / w, small }
}"""

# Everything the first element of that kind shares even a part of a pixel with, or that it is missing or cut off.
COVERED = """which => {
  const seen = e => e.getClientRects().length > 0, note = document.querySelector(which)
  if (!seen(note) || !note.textContent) return ['not there']
  const a = note.getBoundingClientRect(), s = document.querySelector('.stage').getBoundingClientRect()
  const cut = a.left < s.left || a.right > s.right || a.top < s.top || a.bottom > s.bottom || note.scrollWidth > note.clientWidth
  const over = [...document.querySelectorAll('canvas, figcaption b, .file, .when, .why, .notice, button, label, input, .busy, .result')].filter(e => e !== note && seen(e)).filter(e => {
    const b = e.getBoundingClientRect()
    return b.width && b.height && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
  }).map(e => `${e.tagName} ${e.className} "${e.textContent.trim().slice(0, 16)}"`)
  return cut ? ['cut off', ...over] : over
}"""

# Resolves once the page has not scrolled for 20 frames: a finger that lets go leaves it gliding.
STILL = """() => new Promise(done => {
  let y = scrollY, n = 0
  const look = () => {
    n = scrollY === y ? n + 1 : 0
    y = scrollY
    n < 20 ? requestAnimationFrame(look) : done(y)
  }
  requestAnimationFrame(look)
})"""

# How much of the middle of a small picture is bright: the uniform and the skin before a dark room.
FACE = """async e => {
  await e.decode()
  const c = new OffscreenCanvas(48, 48).getContext('2d')
  c.drawImage(e, 24, 24, 48, 48, 0, 0, 48, 48)
  const d = c.getImageData(0, 0, 48, 48).data
  return d.filter((v, i) => i % 4 === 0 && v + d[i + 1] + d[i + 2] > 330).length / 2304
}"""

# Files dropped on the picture of the ideal.
DROP = """files => {
  const dataTransfer = new DataTransfer()
  for (const [name, data] of files) dataTransfer.items.add(new File([Uint8Array.from(atob(data), c => c.charCodeAt(0))], name))
  document.querySelector('.pane.ideal canvas').dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }))
}"""


# Nothing is being analysed any more, and that shows a video of one's own is in. A message for the person stops the check at once.
DONE = """which => {
  const bad = [...document.querySelectorAll('.pane [role=alert]')].find(e => e.getClientRects().length)
  if (bad) throw Error(bad.textContent)
  return [...document.querySelectorAll('.busy')].every(b => b.hidden) && !!document.querySelector(which)
}"""
MINE, IDEAL = "#sets button:last-child:not([hidden])", ".pane.ideal.own"


def same(a, b):
    """The graphics card does not paint the same picture twice to the last bit."""
    return max(abs(p - q) for p, q in zip(a["small"], b["small"])) < 3


def counts(look):
    return {k: v for k, v in look.items() if k != "small"}


class Test:
    def __init__(self, page, view, shots):
        self.page, self.view, self.shots = page, view, shots
        self.failed = []

    def check(self, name, ok, detail=""):
        print("ok  " if ok else "FAIL", name, detail if detail != "" else "")
        if not ok:
            self.failed.append(name)

    def shot(self, name, full=False):
        if self.shots:
            self.page.screenshot(path=self.shots / f"{self.view}_{name}.png", full_page=full)

    def fits(self, name):
        bad = self.page.evaluate(OVERFLOW)
        self.check(f"fits: {name}", not bad, bad[:6] if bad else "")

    def settle(self):
        """Two frames: one for the click to reach the canvas, one for it to be painted."""
        self.page.evaluate("() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))")

    def look(self, role):
        """A batter of the demos is painted finer once he has stood still for 0.15 s."""
        self.page.wait_for_timeout(300)
        self.settle()
        return self.page.locator(f"#panes .pane.{role} canvas").evaluate(LOOK)

    def t(self):
        self.settle()
        return float(self.page.input_value("#seek"))

    def phase(self, name):
        self.page.click(f"#phases button:has-text('{name}')")

    def titles(self):
        return self.page.locator("#result h3").all_inner_texts()

    def total(self):
        return int(re.sub(r"\D", "", self.page.inner_text(".total .num")))

    def scores(self):
        return self.page.locator(".metrics .score").all_inner_texts()


def pace(s: Test, label):
    """How fast it plays at that speed, by the page's own clock."""
    page = s.page
    page.click(f"#speed button:has-text('{label}')")
    page.evaluate("() => { const s = document.getElementById('seek'); s.value = -0.75; s.dispatchEvent(new Event('input')) }")
    page.click("#play")
    moved, passed = page.evaluate("""() => new Promise(done => {
      const seek = document.getElementById('seek'); let t0 = 0, v0 = 0
      const step = now => { if (!t0) { t0 = now; v0 = +seek.value } else if (now - t0 > 500) return done([+seek.value - v0, (now - t0) / 1000]); requestAnimationFrame(step) }
      requestAnimationFrame(() => requestAnimationFrame(step)) })""")
    page.click("#play")
    return moved / passed


def play(s: Test):
    page = s.page
    page.wait_for_selector("#result h3")
    s.settle()
    s.check("starts playing by itself", page.get_attribute("#play", "aria-label") == "一時停止")

    film = page.locator("#film")
    s.check("how to film is said where a video is chosen", all(w in film.inner_text() for w in ("撮影のコツ", "胸側の真横〜やや前寄り", "後ろ斜めは精度低下", "60fps以上", "走り出しは短め")) and film.bounding_box()["height"] < (45 if s.view == "tate" else 25), (film.inner_text(), film.bounding_box()))

    # Speeds, measured against the page's own clock.
    for label, speed in (("0.1x", 0.1), ("0.25x", 0.25), ("0.5x", 0.5), ("1.0x", 1.0)):
        moved = pace(s, label)
        s.check(f"plays at {label}", abs(moved - speed) < 0.12 * speed + 0.03, f"{moved:.3f}")
    still = s.t()
    page.wait_for_timeout(120)
    s.check("pause stands still", s.t() == still)

    page.evaluate("() => { const s = document.getElementById('seek'); s.value = 0.36; s.dispatchEvent(new Event('input')) }")
    page.click("#play")
    page.wait_for_timeout(300)
    s.check("loop starts again", s.t() < 0.3 and page.get_attribute("#play", "aria-label") == "一時停止", s.t())
    page.click("#play")
    page.click("#loop")
    page.evaluate("() => { const s = document.getElementById('seek'); s.value = 0.36; s.dispatchEvent(new Event('input')) }")
    page.click("#play")
    page.wait_for_timeout(300)
    s.check("without loop it stops at the end", s.t() == 0.4 and page.get_attribute("#play", "aria-label") == "再生", s.t())
    page.click("#loop")
    page.click("#speed button:has-text('0.25x')")

    # The bar answers to a press anywhere on it.
    box = page.locator("#time").bounding_box()
    page.mouse.click(box["x"] + box["width"] / 4, box["y"] + box["height"] / 2)
    s.check("press on the time bar", abs(s.t() + 0.5) < 0.02, s.t())

    for name in ("構え", "トップ", "着地", "フォロー", "インパクト"):
        s.phase(name)
        s.settle()
        s.check(f"jump to {name}", page.get_attribute(f"#phases button:has-text('{name}')", "aria-pressed") == "true", page.locator(".when").all_inner_texts())
        s.shot(f"phase_{name}")
    s.check("contact is 0.00", s.t() == 0)
    page.click("#next")
    one = s.t()
    s.check("one frame on", 0 < one <= 0.05, one)
    page.click("#back")
    s.check("one frame back is contact again", s.t() == 0 and page.get_attribute("#phases button:has-text('インパクト')", "aria-pressed") == "true")
    page.keyboard.press("ArrowRight")
    s.check("right arrow steps", s.t() == one, s.t())
    page.keyboard.press("ArrowLeft")
    page.keyboard.press("ArrowLeft")
    s.check("left arrow steps", abs(s.t() + one) < 0.001, s.t())
    page.keyboard.press("4")
    s.check("number key jumps", s.t() == 0)
    s.phase("インパクト")
    s.settle()
    page.keyboard.press("Space")
    page.wait_for_timeout(120)
    s.check("space plays after a press with the mouse", s.t() > 0 and page.get_attribute("#play", "aria-label") == "一時停止", s.t())
    if s.view == "tate":
        swipe(s)
    page.keyboard.press("4")
    s.fits("side by side")

    # The three demos: the fault each one is named after comes first.
    first = {"体の突っ込み": ("lunge", "頭が前へ"), "ドアスイング": ("door", "遠回り"), "頭のブレ": ("bob", "頭の上下")}
    for tab, (name, words) in first.items():
        page.click(f"#sets button:has-text('{tab}')")
        page.keyboard.press("4")
        s.settle()
        titles = s.titles()
        s.check(f"demo {tab}", len(titles) == 3 and re.search(words, titles[0]) and 0 < s.total() < 90, f"{s.total()} {titles} {s.scores()}")
        s.check(f"demo {tab} has no warnings", page.locator(".notes").count() == 0, page.locator(".notes li").all_inner_texts())
        s.check(f"demo {tab} is in the address", f"demo={name}" in page.url, page.url)
        s.fits(tab)
        s.shot(f"demo_{tab}")
        s.shot(f"demo_{tab}_full", full=True)
    page.click("#sets button >> nth=0")
    page.keyboard.press("4")

    # Layers.
    if page.is_visible(".layers-open"):
        page.click(".layers-open")
        s.fits("layers open")
        s.shot("layers")
    before = s.look("self")
    for i, name in enumerate(("映像", "骨格", "バットヘッド軌道", "グリップ軌道", "頭の基準線")):
        box = page.locator("#layers input").nth(i)
        box.uncheck()
        off = s.look("self")
        box.check()
        s.check(f"layer {name}", not same(off, before) and same(s.look("self"), before))
    if page.is_visible(".layers-open"):
        page.keyboard.press("Escape")
    else:
        s.settle()
        page.keyboard.press("Space")
        s.check("space plays after a press on a checkbox", page.get_attribute("#play", "aria-label") == "一時停止")
        page.keyboard.press("4")

    # Mirror: the picture turns, the numbers stay.
    numbers = page.inner_text(".metrics")
    page.click(".pane.self .tools button >> nth=0")
    turned = s.look("self")
    s.check("mirror turns the picture", abs(turned["selfX"] + before["selfX"] - 1) < 0.02, f"{before['selfX']:.3f} -> {turned['selfX']:.3f}")
    s.check("mirror leaves the numbers", page.inner_text(".metrics") == numbers)
    s.shot("mirror")
    page.click(".pane.self .tools button >> nth=0")
    s.check("mirror back", same(s.look("self"), before))

    # Overlay.
    page.click("[data-view=overlay]")
    s.fits("overlay")
    both = s.look("both")
    s.check("overlay shows both", both["ideal"] > 300 and both["self"] > 300, counts(both))
    s.shot("overlay")
    mix = page.locator(".mix input")
    mix.fill("0")
    only = s.look("both")
    s.check("slider to the ideal", only["self"] < both["self"] / 4 and only["ideal"] > 300, counts(only))
    mix.fill("1")
    only = s.look("both")
    s.check("slider to the athlete", only["ideal"] < both["ideal"] / 4 and only["self"] > 300, counts(only))
    mix.fill("0.5")
    page.click(".blend button:has-text('位置を合わせる')")
    s.settle()
    s.fits("shift open")
    s.shot("shift")
    page.locator(".shift input").nth(0).fill("10")
    moved = s.look("both")
    s.check("shift moves the athlete", moved["selfX"] > both["selfX"] + 0.01, f"{both['selfX']:.3f} -> {moved['selfX']:.3f}")
    page.click(".shift button")
    s.check("shift back", same(s.look("both"), both))
    page.locator(".shift input").nth(0).fill("10")
    page.keyboard.press("Escape")
    page.click("#sets button >> nth=1")
    page.click("#sets button >> nth=0")
    page.keyboard.press("4")
    s.check("a shift does not stay for another pair", same(s.look("both"), both))
    s.check("view is in the address", "view=overlay" in page.url)

    # Sync by hand.
    page.click("#tune")
    s.settle()
    s.fits("tuning")
    s.check("on a phone the filming tips leave their room to the small pictures while tuning", page.locator("#film").is_visible() == (s.view == "pc"))
    s.shot("tune")
    tune = page.locator(".pane.self .tune button")
    auto = page.locator(".pane.self .tune button:has-text('自動に戻す')")
    s.check("nothing to undo at first", not auto.is_visible())
    tune.nth(0).click()
    s.check("one frame earlier", "−1コマ" in auto.inner_text(), auto.inner_text())
    tune.nth(1).click()
    s.check("and back", not auto.is_visible())
    tune.nth(1).click()
    s.check("one frame later", "＋1コマ" in auto.inner_text(), auto.inner_text())
    auto.click()
    s.check("automatic again", not auto.is_visible() and page.inner_text(".metrics") == numbers)
    # From a phase each side steps on from the frame it shows. "This frame becomes contact" tells which one that is.
    for role in ("ideal", "self"):
        here, undo = (page.locator(f".pane.{role} .tune button{which}") for which in (" >> nth=2", ":has-text('自動に戻す')"))
        at = []
        for key in (None, "#next", "#back"):
            s.phase("構え")
            if key:
                page.click(key)
            here.click()
            at.append(int(re.search(r"[−＋]\d+", undo.inner_text())[0].replace("−", "-").replace("＋", "+")))
            undo.click()
        s.check(f"steps from a phase go on from there: {role}", [n - at[0] for n in at] == [0, 1, -1], at)
    # Nothing comes before the first frame or after the last, so neither can be contact. The buttons say so instead of taking the next one.
    why = page.locator(".pane.self .why")
    for phase, key, back, inner, step in (("構え", "back", "next", "−134", 0), ("フォロー", "next", "back", "＋74", 1)):
        s.phase(phase)
        # The last press comes before the button is painted as off.
        page.evaluate("key => { for (let n = 0; n < 99; n++) document.getElementById(key).click(); document.querySelectorAll('.pane.self .tune button')[2].click() }", key)
        s.settle()
        covered = page.evaluate(COVERED, ".pane.self .why")
        s.check(f"the end of the footage cannot be contact: {phase}", tune.nth(2).is_disabled() and why.inner_text() == "最初と最後のコマは選べません" and not auto.is_visible() and not covered, (why.inner_text(), covered))
        s.fits(f"at the end of the footage: {phase}")
        s.shot(f"end_{phase}")
        page.click(f"#{back}")
        s.settle()
        s.check("one frame further in it can", tune.nth(2).is_enabled() and why.inner_text() == "")
        tune.nth(2).click()
        s.settle()
        s.check("and is taken as it is, with no step left to the end", inner in auto.inner_text() and tune.nth(step).is_disabled() and why.inner_text() != "", auto.inner_text())
        auto.click()
    s.check("automatic after the ends", not auto.is_visible() and page.inner_text(".metrics") == numbers)
    for _ in range(3):
        page.click("#next")
    tune.nth(2).click()
    s.settle()
    s.check("this frame becomes contact, and the numbers follow", "＋" in auto.inner_text() and s.t() == 0 and page.inner_text(".metrics") != numbers, auto.inner_text())
    s.fits("tuned by hand")
    s.shot("tuned")
    # Long after the ball the hands come back, and the batter seems to face the other way.
    mirrored = page.locator(".pane.self .tools [aria-pressed=true]")
    page.evaluate("() => { const s = document.getElementById('seek'); s.value = 0.3; s.dispatchEvent(new Event('input')) }")
    tune.nth(2).click()
    turned = mirrored.count()
    s.check("a moment that is no swing is pointed out", "振る動き" in page.inner_text(".notes"))
    s.fits("with a notice")
    s.shot("notice")
    auto.click()
    s.check("a batter turned by a wrong contact is turned back", (turned, mirrored.count(), page.locator(".notes").count()) == (1, 0, 0), (turned, mirrored.count()))
    page.click("#tune")

    # A card leads to its phase.
    page.keyboard.press("1")
    page.locator("#result .advice button").first.click()
    s.settle()
    pressed = page.locator("#phases [aria-pressed=true]").inner_text()
    s.check("card jumps to its phase", pressed in page.locator("#result .advice button").first.inner_text(), pressed)

    report(s, "report")

    if s.view == "pc":
        for size in ((1280, 552), (1096, 700), (1024, 768), (667, 375), (412, 400), (360, 740), (320, 568)):
            page.set_viewport_size(dict(zip(("width", "height"), size)))
            for mode in ("overlay", "side"):
                page.click(f"[data-view={mode}]")
                s.settle()
                s.fits(f"{mode} at {size[0]}x{size[1]}")
                s.shot(f"{mode}_{size[0]}x{size[1]}")


def swipe(s: Test):
    """A finger that starts on the time bar: upwards it scrolls the page, sideways it moves the time."""
    page, send = s.page, s.page.context.new_cdp_session(s.page).send
    for name, dx, dy, playing in (("up", 0, -12, True), ("sideways", 12, 0, False)):
        page.evaluate("scrollTo(0, 0)")
        top, box = page.evaluate(STILL), page.locator("#time").bounding_box()
        x, y = box["x"] + box["width"] / 4, box["y"] + box["height"] / 2
        send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": x, "y": y}]})
        for i in range(1, 9):
            send("Input.dispatchTouchEvent", {"type": "touchMove", "touchPoints": [{"x": x + i * dx, "y": y + i * dy}]})
        send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
        moved = page.evaluate(STILL) - top
        finger = -0.8 + 1.2 * (x + 8 * dx - box["x"]) / box["width"]
        s.check(f"a swipe {name}", (page.get_attribute("#play", "aria-label") == "一時停止") == playing and (moved > 20 if playing else moved == 0 and abs(s.t() - finger) < 0.02), (moved, s.t()))
    page.evaluate("scrollTo(0, 0)")
    page.evaluate(STILL)


def report(s: Test, name):
    page = s.page
    page.click("text=レポートを保存")
    page.wait_for_selector("dialog img")
    page.wait_for_function("() => document.querySelector('dialog img').complete")
    s.fits("report dialog")
    s.shot(name + "_dialog")
    with page.expect_download() as info:
        page.click("dialog a[download]")
    data = pathlib.Path(info.value.path()).read_bytes()
    size = struct.unpack(">II", data[16:24])
    s.check("report is a 1600x900 PNG", data[:4] == b"\x89PNG" and size == (1600, 900) and re.fullmatch(re.escape(BRAND.lower()) + r"-\d{4}-\d\d-\d\d\.png", info.value.suggested_filename), (size, len(data), info.value.suggested_filename))
    if s.shots:
        (s.shots / f"{s.view}_{name}.png").write_bytes(data)
    page.click("dialog button:has-text('閉じる')")
    s.settle()
    s.check("dialog closes", page.locator("dialog").count() == 0)


def pitch(s: Test, videos: pathlib.Path):
    """The other sport: the way to it and back, its demos, its layers, the release by hand, two videos, an ideal of its own and the report."""
    page = s.page
    page.wait_for_selector("#result h3")
    root = page.url.split("?")[0]
    chosen = lambda: page.locator("#sport [aria-pressed=true]").inner_text()
    kept = page.locator(".model .pick")
    auto = page.locator(".pane.self .tune button:has-text('自動に戻す')")
    numbers = lambda: page.inner_text(".metrics")

    # One press there and one back, and each sport is as it was left.
    page.click("#sets button:has-text('ドアスイング')")
    page.keyboard.press("4")
    s.settle()
    swing = numbers()
    s.check("the page opens with batting", (chosen(), page.title()) == ("バッティング", f"{BRAND} お手本と比べて直すバッティング"), page.title())
    s.fits("batting")
    s.shot("batting")
    page.click("#sport button:has-text('ピッチング')")
    page.keyboard.press("5")
    s.settle()
    s.check("pitching has filming tips of its own", "カメラを止めて" in page.inner_text("#film") and "スイング" not in page.inner_text("#film"), page.inner_text("#film"))
    s.check("one press leads to pitching", (chosen(), page.title(), "sport=pitching" in page.url, s.t()) == ("ピッチング", f"{BRAND} お手本と比べて直すピッチング", True, 0), page.url)
    page.click("#sets button:has-text('前脚の壁')")
    page.click("#sport button:has-text('バッティング')")
    page.keyboard.press("4")
    s.settle()
    s.check("and one press back, to what was open there", (chosen(), page.locator("#sets [aria-pressed=true]").inner_text(), numbers(), "sport=" in page.url) == ("バッティング", "ドアスイング", swing, False), page.url)
    page.click("#sport button:has-text('ピッチング')")
    s.check("the same in the other direction", page.locator("#sets [aria-pressed=true]").inner_text() == "前脚の壁")

    # The addresses that open with pitching.
    for address, demo in (("?sport=pitching", "肘下がり"), ("pitching.html", "肘下がり"), ("pitching.html?demo=early", "体の開き"), ("?sport=pitching&demo=early", "体の開き")):
        page.goto(root + address)
        page.wait_for_selector("#result h3")
        s.check(f"{address} opens with pitching", (chosen(), page.locator("#sets [aria-pressed=true]").inner_text()) == ("ピッチング", demo), page.url)
    page.goto(root + "pitching.html")
    page.wait_for_selector("#result h3")
    s.check("starts playing by itself", page.get_attribute("#play", "aria-label") == "一時停止")

    for label, speed in (("0.1x", 0.1), ("0.25x", 0.25), ("0.5x", 0.5), ("1.0x", 1.0)):
        moved = pace(s, label)
        s.check(f"plays at {label}", abs(moved - speed) < 0.12 * speed + 0.03, f"{moved:.3f}")
    page.click("#speed button:has-text('0.25x')")
    for name in ("セット", "足上げ", "着地", "最大外旋", "リリース"):
        s.phase(name)
        s.settle()
        s.check(f"jump to {name}", page.get_attribute(f"#phases button:has-text('{name}')", "aria-pressed") == "true", page.locator(".when").all_inner_texts())
        s.shot(f"phase_{name}")
    s.check("the release is 0.00", s.t() == 0)

    first = {"肘下がり": ("elbow", "お手本より肘が下がっている"), "体の開き": ("early", "体の開き"), "前脚の壁": ("knee", "前ひざ")}
    for tab, (name, words) in first.items():
        page.click(f"#sets button:has-text('{tab}')")
        page.keyboard.press("5")
        s.settle()
        titles = s.titles()
        s.check(f"demo {tab}", len(titles) == 3 and words in titles[0] and 0 < s.total() < 90 and page.locator(".notes").count() == 0 and f"demo={name}" in page.url, f"{s.total()} {titles} {s.scores()}")
        s.fits(tab)
        s.shot(f"demo_{tab}")
        s.shot(f"demo_{tab}_full", full=True)
    page.click("#sets button >> nth=0")
    page.keyboard.press("5")

    if page.is_visible(".layers-open"):
        page.click(".layers-open")
        s.fits("layers open")
        s.shot("layers")
    before = s.look("self")
    names = page.locator("#layers label").all_inner_texts()
    s.check("the layers of pitching", [n.strip() for n in names] == ["映像", "骨格", "手首の軌道", "肘の軌道", "肘の高さ", "頭の基準線"], names)
    for i, name in enumerate(names):
        box = page.locator("#layers input").nth(i)
        box.uncheck()
        off = s.look("self")
        box.check()
        s.check(f"layer {name.strip()}", not same(off, before) and same(s.look("self"), before))
    if page.is_visible(".layers-open"):
        page.keyboard.press("Escape")

    page.click("[data-view=overlay]")
    page.keyboard.press("5")
    both = s.look("both")
    s.check("overlay shows both", both["ideal"] > 300 and both["self"] > 300, counts(both))
    s.fits("overlay")
    s.shot("overlay")

    # The release by hand.
    page.click("#tune")
    s.settle()
    s.fits("tuning")
    s.shot("tune")
    tune, why, sums = page.locator(".pane.self .tune button"), page.locator(".pane.self .why"), numbers()
    tune.nth(1).click()
    s.check("one frame later", "＋1コマ" in auto.inner_text(), auto.inner_text())
    tune.nth(0).click()
    tune.nth(0).click()
    s.check("one frame earlier", "−1コマ" in auto.inner_text() and numbers() != sums, auto.inner_text())
    auto.click()
    page.click("#next")
    page.click("#next")
    s.check("the button says what it does", "このコマをリリースに" in tune.nth(2).inner_text(), tune.nth(2).inner_text())
    tune.nth(2).click()
    s.settle()
    s.check("this frame becomes the release", "＋" in auto.inner_text() and s.t() == 0 and numbers() != sums, auto.inner_text())
    auto.click()
    for phase, key in (("セット", "back"), ("最大外旋", "next")):
        s.phase(phase)
        page.evaluate("key => { for (let n = 0; n < 250; n++) document.getElementById(key).click(); document.querySelectorAll('.pane.self .tune button')[2].click() }", key)
        s.settle()
        covered = page.evaluate(COVERED, ".pane.self .why")
        s.check(f"the end of the footage cannot be the release: {phase}", tune.nth(2).is_disabled() and why.inner_text() == "最初と最後のコマは選べません" and not auto.is_visible() and not covered, (why.inner_text(), covered))
        s.shot(f"end_{phase}")
    s.check("the numbers are the automatic ones again", numbers() == sums)
    page.click("#tune")
    page.keyboard.press("5")
    report(s, "report")

    if s.view == "pc":
        for size in ((1280, 720), (1024, 768), (768, 1024), (600, 960), (667, 375), (568, 320), (412, 400), (360, 740), (320, 568)):
            page.set_viewport_size(dict(zip(("width", "height"), size)))
            for mode in ("overlay", "side"):
                page.click(f"[data-view={mode}]")
                s.settle()
                s.fits(f"{mode} at {size[0]}x{size[1]}")
                s.shot(f"{mode}_{size[0]}x{size[1]}")
        page.set_viewport_size(dict(zip(("width", "height"), VIEWS["pc"])))

    # Two videos, the athlete filmed from the other side of the plate.
    page.set_input_files(".pane.ideal input[type=file]", videos / "ideal.mp4")
    page.set_input_files(".pane.self input[type=file]", videos / "elbow.webm")
    page.wait_for_function(DONE, arg=MINE, timeout=150000)
    page.keyboard.press("5")
    s.settle()
    s.check("two files analysed, and the fault found", page.locator(".file").all_inner_texts() == ["ideal.mp4", "elbow.webm"] and "お手本より肘が下がっている" in s.titles(), f"{s.total()} {s.titles()} {page.locator('.notes li').all_inner_texts()}")
    s.check("the athlete is mirrored to face the same way", page.locator(".pane:not(.both) .tools [aria-pressed=true]").count() == 1 and page.locator(".pane.self .tools [aria-pressed=true]").count() == 1)
    s.fits("own videos")
    s.shot("mine")
    s.shot("mine_full", full=True)
    # The fourth tab, for the videos, makes the head as full as it gets.
    for size in ((768, 1024), (600, 960), (568, 320), (320, 568)) if s.view == "pc" else ():
        page.set_viewport_size(dict(zip(("width", "height"), size)))
        s.settle()
        s.fits(f"own videos at {size[0]}x{size[1]}")
        s.shot(f"mine_{size[0]}x{size[1]}")
    page.set_viewport_size(dict(zip(("width", "height"), VIEWS[s.view])))

    # An ideal with a name belongs to its sport.
    page.locator(".pane.ideal .who").fill("見本A")
    page.keyboard.press("Enter")
    page.click(".keep")
    kept.wait_for(state="visible")
    s.check("the ideal is kept", kept.all_inner_texts() == ["見本A"])
    small = kept.locator("img").evaluate(FACE)
    s.check("its picture shows the pitcher", small > 0.12, small)
    sums = numbers()
    s.fits("kept")
    s.shot("kept")
    report(s, "mine_report")
    page.click("#sport button:has-text('バッティング')")
    s.settle()
    s.check("batting has nothing of it", not page.is_visible("#shelf") and kept.count() == 0 and page.locator(".file").all_inner_texts()[0] != "ideal.mp4", page.locator(".file").all_inner_texts())
    page.click("#sport button:has-text('ピッチング')")
    s.settle()
    s.check("and pitching still has it", kept.all_inner_texts() == ["見本A"] and numbers() == sums and page.locator(".file").all_inner_texts() == ["ideal.mp4", "elbow.webm"])
    page.reload()
    kept.wait_for(state="visible")
    kept.first.click()
    page.wait_for_function("() => document.querySelector('.who').value === '見本A'")
    page.keyboard.press("5")
    s.settle()
    s.check("one press after a reload brings it back", kept.first.get_attribute("aria-pressed") == "true" and page.inner_text(".total h2").replace("\n", "") == "見本Aとの一致度", page.inner_text(".total h2"))
    s.shot("back")


def files(s: Test, videos: pathlib.Path):
    page = s.page
    page.wait_for_selector("#result h3")

    bad = videos / "broken.mp4"
    bad.write_bytes(b"this is not a video" * 50)
    page.click("[data-view=overlay]")
    page.set_input_files(".pane.self input[type=file]", bad)
    failed = page.locator(".pane.self [role=alert]")
    failed.wait_for(state="visible", timeout=20000)
    s.check("a broken file is explained", len(failed.locator("p").inner_text()) > 8, failed.locator("p").inner_text())
    s.fits("broken file")
    s.shot("broken")
    failed.locator("text=閉じる").click()

    # An MP4 as the ideal, and as the athlete a WebM of somebody who stands on the other side of the plate.
    mirrored = page.locator(".pane:not(.both) .tools [aria-pressed=true]")
    began = time.monotonic()
    page.set_input_files(".pane.ideal input[type=file]", videos / "ideal.mp4")
    page.set_input_files(".pane.self input[type=file]", videos / "lunge.webm")
    page.locator(".pane.ideal .busy").first.wait_for(state="visible")
    s.settle()
    s.fits("analysing")
    s.shot("busy")
    page.wait_for_function(DONE, arg=MINE, timeout=150000)
    s.check("two files analysed, and the fault found", page.locator(".file").all_inner_texts() == ["ideal.mp4", "lunge.webm"] and "頭が前へ" in s.titles()[0], f"{time.monotonic() - began:.1f} s, {s.total()} {s.titles()} {page.locator('.notes li').all_inner_texts()}")
    # The notice of the mirrored side has a row of its own, whatever else is on the page.
    for name, on, off in (("side by side", None, None), ("tuning", "#tune", "#tune"), ("overlay", "[data-view=overlay]", "[data-view=side]")):
        if on:
            page.click(on)
        covered = page.evaluate(COVERED, ".notice")
        s.check(f"the notice covers no picture, name or control: {name}", not covered and page.inner_text(".notice") == "自分は体の向きが逆だったので、左右を反転しました", covered)
        s.shot(f"turned_{name}")
        if off:
            page.click(off)
    page.locator(".notice").wait_for(state="hidden", timeout=7000)
    s.check("the athlete is mirrored to face the same way", mirrored.count() == 1 and page.locator(".pane.self .tools [aria-pressed=true]").count() == 1)
    page.keyboard.press("4")
    s.settle()
    page.wait_for_timeout(300)
    s.fits("own videos")
    s.check("with a video of one's own the place of the filming tips goes to the pictures", not page.locator("#film").is_visible())
    s.shot("mine")
    s.shot("mine_full", full=True)
    page.click("[data-view=overlay]")
    page.wait_for_timeout(300)
    s.shot("mine_overlay")
    page.click("[data-view=side]")
    report(s, "mine_report")

    # Another moment of the same file, and slow motion put right by hand.
    busy = [page.locator(f".pane.{role} .busy").first for role in ("ideal", "self")]
    def retake(slow):
        page.click(".pane.self .tune button:has-text('場所と速さを選び直す')")
        page.wait_for_function("() => document.querySelector('dialog video').readyState >= 2")
        found = page.evaluate("() => [document.querySelector('dialog video').currentTime, document.querySelector('dialog select').value]")
        speeds = page.locator("dialog option").evaluate_all("all => all.map(o => o.value)")
        s.check("super slow motion can be set by hand", speeds == ["1", "2", "4", "8", "12", "16", "20"], speeds)
        page.select_option("dialog select", slow)
        s.fits("retake dialog")
        s.shot("retake")
        page.click("dialog button:has-text('ここを解析')")
        busy[1].wait_for(state="visible")
        return found
    page.click("#tune")
    tempo = page.locator(".metrics li:last-child")
    before = tempo.inner_text()
    # tools/make_videos.ts lets the athlete stand for 1.2 s, and the drawn swing begins 1.35 s before contact.
    at, speed = retake("2")
    s.check("contact and speed of the uploaded swing", abs(at - 2.55) < 0.07 and speed == "1", (at, speed))
    page.wait_for_function(DONE, arg=MINE, timeout=90000)
    slowed = tempo.inner_text()
    s.check("slow motion by hand changes the tempo", slowed != before, [before, slowed])
    notes = page.locator(".notes li").all_inner_texts()
    s.check("and is announced", any("2倍スロー" in n for n in notes), notes)
    retake("1")
    page.set_input_files(".pane.ideal input[type=file]", videos / "lunge.webm")
    busy[0].wait_for(state="visible")
    busy[0].locator("button").click()
    s.check("a waiting analysis stops at once", not busy[0].is_visible() and busy[1].is_visible())
    busy[1].locator("button").click()
    s.check("analysis can be stopped", not busy[1].is_visible())
    # Files are analysed one after the other. When this one is through, the stopped ones would be as well.
    page.set_input_files(".pane.self input[type=file]", bad)
    failed.wait_for(state="visible", timeout=60000)
    s.check("a stopped analysis changes nothing", page.locator(".file").all_inner_texts() == ["ideal.mp4", "lunge.webm"] and tempo.inner_text() == slowed, page.locator(".file").all_inner_texts())
    failed.locator("text=閉じる").click()
    page.click("#tune")

    if s.view != "pc":
        return
    # Offline: the page, the demos and a new analysis, all without a network.
    page.wait_for_function("async () => (await navigator.serviceWorker.ready).active?.state === 'activated'", timeout=60000)
    page.context.set_offline(True)
    page.reload()
    page.wait_for_selector("#result h3")
    s.check("opens offline", len(s.titles()) == 3)
    clip = base64.b64encode((videos / "lunge.webm").read_bytes()).decode()
    page.evaluate(DROP, [["first.webm", clip], ["second.webm", clip]])
    page.wait_for_function(DONE, arg=MINE, timeout=90000)
    s.check("analyses offline, two files dropped at once", page.locator(".file").all_inner_texts() == ["first.webm", "second.webm"] and s.titles() == [], s.titles())
    s.check("two swings from the same side stay as filmed", mirrored.count() == 0)
    page.context.set_offline(False)


def models(s: Test, videos: pathlib.Path):
    """A favourite player as the ideal, from the first look at the page to the picture that is saved."""
    page = s.page
    page.wait_for_selector("#result h3")
    page.keyboard.press("4")
    s.settle()
    s.check("a phone comes over plain http, where WebCodecs is hidden", page.evaluate("'VideoDecoder' in window") == (s.view == "pc"))
    # Both buttons are there at first sight, in the colours of their sides and clear of everything else.
    for role, words in (("ideal", "見本動画を選ぶ（好きな選手）"), ("self", "自分の動画を選ぶ")):
        button, colour = page.locator(f".pane.{role} .choose"), page.evaluate("role => { const e = document.createElement('i'); e.className = role; document.body.append(e); const c = getComputedStyle(e).color; e.remove(); return c }", role)
        box = button.bounding_box()
        seen = box["y"] >= 0 and box["y"] + box["height"] <= VIEWS[s.view][1]
        s.check(f"the button for {role} is seen at once", seen and button.inner_text().replace("\n", "") == words and button.evaluate("e => getComputedStyle(e).backgroundColor") == colour, (box, button.inner_text()))
        over = page.evaluate(COVERED, f".pane.{role} .choose")
        s.check(f"and is clear of the rest: {role}", not [o for o in over if not o.startswith("CANVAS")], over)
        with page.expect_file_chooser() as chooser:
            button.click()
        s.check(f"one press asks for the video: {role}", chooser.value.element.evaluate("e => e.closest('.pane').className").split()[1] == role)
    tip = page.locator("#tip")
    s.check("one line says what can be used", all(w in tip.inner_text() for w in ("MP4", "MOV", "画面収録", "外部送信ゼロ", "YouTube")) and tip.bounding_box()["height"] < 25, tip.inner_text())
    s.check("nothing kept yet, nothing shown", not page.is_visible("#shelf"))
    s.fits("first look")
    s.shot("fresh")

    # While a file is over the page both pictures say what it would become.
    if s.view == "pc":
        page.click("[data-view=overlay]")
        page.evaluate("() => { const dataTransfer = new DataTransfer(); dataTransfer.items.add(new File(['x'], 'x.mp4')); dispatchEvent(new DragEvent('dragover', { dataTransfer, cancelable: true })) }")
        s.check("both sides offer themselves to a dragged file, also from the overlay", page.locator(".target:visible").all_inner_texts() == ["見本動画（好きな選手）にする", "自分の動画にする"])
        s.shot("dragging")
        page.evaluate("() => dispatchEvent(new DragEvent('dragleave'))")
        s.check("and stop when it leaves", page.locator(".target:visible").count() == 0)
        page.click("[data-view=side]")

    # The ideal alone: the demo stays as the athlete.
    # Meanwhile the page always has some small thing to do. Whatever waits for an idle moment then takes a second, and there are more than a hundred pictures.
    page.evaluate("() => { const { port1, port2 } = new MessageChannel(); port1.onmessage = () => window.rest || port2.postMessage(0); port2.postMessage(0) }")
    began = time.monotonic()
    page.set_input_files(".pane.ideal input[type=file]", videos / "ideal.mp4")
    page.wait_for_function(DONE, arg=IDEAL, timeout=150000)
    took = time.monotonic() - began
    page.evaluate("() => { window.rest = true }")
    s.check("the analysis does not wait for the page to be idle", took < 60, f"{took:.1f} s")
    page.keyboard.press("4")
    s.settle()
    s.check("only the ideal is replaced, and the demo beside it is judged as before", page.inner_text(".pane.self .file") == "体の突っ込み" and "頭が前へ" in s.titles()[0], f"{s.total()} {s.titles()}")
    s.fits("own ideal")
    s.shot("own")

    # Its name, letter by letter, everywhere.
    who, keep = page.locator(".pane.ideal .who"), page.locator(".keep")
    who.click()
    page.keyboard.type("見本A")
    named = lambda: (page.inner_text(".total h2").replace("\n", ""), page.inner_text(".legend .ideal"), "見本A" in page.inner_text(".advice li p"))
    s.check("the name is in the headline, the table and the advice while it is typed", named() == ("見本Aとの一致度", "見本A", True), named())
    # A press as long as that of a finger: what it hits must still be there when it ends.
    page.click("#result button:has-text('レポートを保存')", delay=150)
    page.wait_for_selector("dialog img")
    s.check("a press right after the last letter counts", page.locator("dialog img").count() == 1)
    page.click("dialog button:has-text('閉じる')")
    who.click()
    page.keyboard.press("Enter")
    s.check("enter puts the keyboard away", not who.evaluate("e => e === document.activeElement") and who.input_value() == "見本A")
    # Contact by hand, one frame later.
    page.click("#tune")
    page.locator(".pane.ideal .tune button").nth(1).click()
    auto = page.locator(".pane.ideal .tune button:has-text('自動に戻す')")
    moved, numbers = auto.inner_text(), page.inner_text(".metrics")
    s.fits("tuning with a name")
    page.click("#tune")
    page.keyboard.press("4")
    before = s.look("ideal")

    # No room at first: a word about it, and the page goes on. Chrome trusts an answer about free space for half a minute, so this is its first question.
    pick, room, origin = page.locator(".model .pick"), page.context.new_cdp_session(page), page.evaluate("location.origin")
    room.send("Storage.overrideQuotaForOrigin", {"origin": origin, "quotaSize": 100_000})
    keep.click()
    page.locator("#tip.bad").wait_for()
    s.check("a full disk is explained", "空きが足りず" in tip.inner_text() and pick.count() == 0 and keep.is_enabled(), tip.inner_text())
    s.fits("no room")
    s.shot("full")
    room.send("Storage.overrideQuotaForOrigin", {"origin": origin})
    keep.click()
    pick.wait_for(state="visible")
    keep.wait_for(state="hidden")
    if s.view == "pc":
        shelf, line = page.locator(".shelf").bounding_box(), tip.bounding_box()
        s.check("the row of ideals scrolls beside the words instead of pushing them down", abs(shelf["y"] + shelf["height"] / 2 - line["y"] - line["height"] / 2) < 8 and shelf["x"] + shelf["width"] <= line["x"], (shelf, line))
    s.check("it is kept, and said so", pick.all_inner_texts() == ["見本A"] and pick.get_attribute("aria-pressed") == "true" and "見本Aをマイ見本に保存しました" in tip.inner_text(), tip.inner_text())
    s.check("the row is calm again", "bad" not in (tip.get_attribute("class") or ""))
    small = pick.locator("img").evaluate("async e => { await e.decode(); const c = new OffscreenCanvas(96, 96).getContext('2d'); c.drawImage(e, 0, 0); return c.getImageData(0, 0, 96, 96).data.reduce(([a, b], v, i) => i % 4 ? [a, b] : [Math.min(a, v), Math.max(b, v)], [255, 0]) }")
    s.check("its picture shows somebody", small[1] - small[0] > 100, small)
    s.fits("kept")
    s.shot("kept")

    # A second one, from the other video, and the way back and forth.
    page.set_input_files(".pane.ideal input[type=file]", videos / "lunge.webm")
    keep.wait_for(state="visible", timeout=150000)
    s.check("another video starts without a name", who.input_value() == "" and page.inner_text(".total h2").replace("\n", "") == "お手本との一致度")
    keep.click()
    page.wait_for_function("() => document.querySelectorAll('.model').length === 2")
    who.fill("見本B")
    pick.first.click(delay=150)
    page.wait_for_function("() => document.querySelector('.who').value === '見本A'")
    s.check("a name given later is kept as well, and the press that ended it counts", pick.all_inner_texts() == ["見本A", "見本B"] and pick.first.get_attribute("aria-pressed") == "true", pick.all_inner_texts())
    s.fits("two kept")
    s.shot("two")

    page.reload()
    page.wait_for_selector(".model")
    page.keyboard.press("4")
    s.settle()
    s.fits("after a reload")
    s.shot("reloaded")
    pick.first.click()
    page.wait_for_function(DONE, arg=IDEAL)
    page.keyboard.press("4")
    s.settle()
    s.check("one press after a reload brings back the name, the contact set by hand and the numbers", (who.input_value(), auto.text_content(), page.inner_text(".metrics")) == ("見本A", moved, numbers), (who.input_value(), auto.text_content(), moved))
    drawn = s.look("ideal")
    s.check("and the pictures", same(drawn, before), (counts(before), counts(drawn)))
    page.click("#tune")
    page.click(".pane.ideal .retake")
    page.wait_for_function("() => document.querySelector('dialog video').readyState >= 2")
    s.check("the video itself came back too", page.locator("dialog video").evaluate("e => e.videoWidth > 0"))
    page.click("dialog button:has-text('閉じる')")
    page.click("#tune")
    s.fits("back again")
    s.shot("back")
    s.shot("back_full", full=True)
    page.click("[data-view=overlay]")
    s.settle()
    s.check("the overlay calls the ideal by its name", page.inner_text(".mix .ideal") == "見本A")
    s.fits("overlay with a name")
    s.shot("back_overlay")
    pick.nth(1).click()
    page.wait_for_function("() => document.querySelector('.mix .ideal').textContent === '見本B'")
    s.check("the next one with one press, also in the overlay", pick.nth(1).get_attribute("aria-pressed") == "true")
    page.locator(".mix input").fill("0.5")
    page.click("#shelf button:has-text('内蔵のお手本')")
    page.wait_for_function("() => document.querySelector('.mix .ideal').textContent === 'お手本'")
    page.click("[data-view=side]")
    pick.first.click()
    page.wait_for_function(DONE, arg=IDEAL)
    report(s, "named_report")

    # Removed only after a second word, and still on show, so that it can be kept again.
    page.locator(".drop-it").first.click()
    s.fits("remove dialog")
    s.shot("remove")
    page.click("dialog button:has-text('やめる')")
    s.check("a change of mind keeps it", pick.count() == 2)
    page.locator(".drop-it").first.click()
    page.click("dialog button:has-text('削除する')")
    page.wait_for_function("() => document.querySelectorAll('.model').length === 1")
    s.check("removed, but still on show", pick.all_inner_texts() == ["見本B"] and who.input_value() == "見本A" and keep.is_visible())

    keep.click()
    page.wait_for_function("() => document.querySelectorAll('.model').length === 2")
    s.check("and can be kept again", pick.all_inner_texts() == ["見本B", "見本A"])

    # No storage at all.
    page.evaluate("() => Object.defineProperty(window, 'indexedDB', { value: undefined })")
    pick.first.click()
    page.locator("#tip.bad").wait_for()
    s.check("a browser that keeps nothing is explained, and the comparison stays", "保存を使えません" in tip.inner_text() and who.input_value() == "見本A" and len(s.titles()) > 0, tip.inner_text())
    s.fits("no storage")


# What this browser keeps: the list without its pictures, and how many frames each has.
STORED = """() => new Promise(done => {
  const ask = indexedDB.open('swingmirror', 1)
  ask.onsuccess = () => {
    const all = ask.result.transaction(['models', 'footage']), models = all.objectStore('models').getAll(), footage = all.objectStore('footage').getAll()
    all.oncomplete = () => { ask.result.close(); done(models.result.map(({ name, anchor }, i) => ({ name, anchor: anchor ?? null, frames: footage.result[i].track.frames.length }))) }
  }
})"""

# One more of the first kept ideal, by that name.
COPY = """name => new Promise(done => {
  const ask = indexedDB.open('swingmirror', 1)
  ask.onsuccess = () => {
    const all = ask.result.transaction(['models', 'footage'], 'readwrite'), models = all.objectStore('models'), footage = all.objectStore('footage')
    models.getAll().onsuccess = ({ target: { result: [{ id, ...model }] } }) => {
      footage.get(id).onsuccess = clip => { models.add({ ...model, name }).onsuccess = to => footage.put(clip.target.result, to.target.result) }
    }
    all.oncomplete = () => { ask.result.close(); done() }
  }
})"""

# Another tab gives that name right behind the next footage this one writes: its transaction already waits for the end of that one.
BEHIND = """name => new Promise(done => {
  const ask = indexedDB.open('swingmirror', 1), { put } = IDBObjectStore.prototype
  ask.onsuccess = () => {
    IDBObjectStore.prototype.put = function (...what) {
      if (this.name === 'footage') {
        IDBObjectStore.prototype.put = put
        const all = ask.result.transaction('models', 'readwrite'), models = all.objectStore('models')
        models.getAll().onsuccess = ({ target: { result: [model] } }) => models.put({ ...model, name })
        all.oncomplete = () => ask.result.close()
      }
      return put.apply(this, what)
    }
    done()
  }
})"""

# After `window.late` is set, the storage fails once, and only after a while. `window.failed` tells which sport was on show then.
LATE = """() => {
  const real = indexedDB, broken = { open() {
    const ask = { error: new DOMException('no', 'InvalidStateError') }
    setTimeout(() => { window.late = false; window.failed = document.querySelector('#sport [aria-pressed=true]').textContent; ask.onerror() }, 600)
    return ask
  } }
  Object.defineProperty(window, 'indexedDB', { get: () => (window.late ? broken : real) })
}"""


def tabs(s: Test, videos: pathlib.Path):
    """One kept ideal in two tabs: what one does to it, the other must not undo or lose without a word."""
    page = s.page
    address = page.url.split("?")[0] + "?sport=pitching"
    page.goto(address)
    page.wait_for_selector("#result h3")
    other = page.context.new_page()
    other.set_default_timeout(10000)
    other.on("pageerror", lambda e: s.check("nothing breaks in the other tab", False, e))
    stored, tip, keep = lambda: page.evaluate(STORED), page.locator("#tip"), page.locator(".keep")
    pressed = lambda tab: tab.locator(".model .pick[aria-pressed=true]").count()

    def told(name, words):
        page.locator("#tip.bad").wait_for()
        s.settle()
        box = keep.bounding_box()
        s.check(name, all(w in tip.inner_text() for w in words) and box and box["x"] >= 0 and box["x"] + box["width"] <= VIEWS[s.view][0] and not pressed(page), (tip.inner_text(), box))

    def take(tab, name):
        """That one from the row, as another tab left it."""
        tab.goto(address)
        tab.locator(".model .pick").first.click()
        tab.wait_for_function("name => document.querySelector('.who').value === name", arg=name)

    def rename(tab, name):
        tab.locator(".pane.ideal .who").fill(name)
        tab.keyboard.press("Enter")
        tab.wait_for_function("name => document.querySelector('.model .pick[aria-pressed=true]')?.textContent === name", arg=name)

    def retake(tab, slow, meanwhile=lambda: None):
        # Browsers slow down whatever waits in a tab behind another one.
        tab.bring_to_front()
        if not tab.is_visible(".pane.ideal .retake"):
            tab.click("#tune")
        tab.click(".pane.ideal .retake")
        tab.wait_for_function("() => document.querySelector('dialog video').readyState >= 2")
        tab.select_option("dialog select", slow)
        tab.click("dialog button:has-text('ここを解析')")
        tab.wait_for_function("() => [...document.querySelectorAll('.busy')].some(b => !b.hidden)")
        meanwhile()
        tab.wait_for_function(DONE, arg=IDEAL, timeout=150000)
        # Off until everything is written.
        tab.wait_for_function("() => !document.querySelector('.keep').disabled")

    def remove(tab):
        count = tab.locator(".model").count()
        tab.locator(".drop-it").first.click()
        tab.click("dialog button:has-text('削除する')")
        tab.wait_for_function("n => document.querySelectorAll('.model').length === n", arg=count - 1)

    page.set_input_files(".pane.ideal input[type=file]", videos / "ideal.mp4")
    page.wait_for_function(DONE, arg=IDEAL, timeout=150000)
    page.locator(".pane.ideal .who").fill("見本A")
    keep.click()
    page.locator(".model").wait_for()

    # Another name over there. Nobody has touched it here, where the page still shows the one before.
    names = lambda: ([m["name"] for m in stored()], page.input_value(".pane.ideal .who"), page.inner_text(".total h2").replace("\n", ""), page.locator(".model .pick").all_inner_texts())
    take(other, "見本A")
    rename(other, "見本B")
    retake(page, "16")
    s.check("a retake keeps the name the other tab has given, and shows it", names() == (["見本B"], "見本B", "見本Bとの一致度", ["見本B"]) and "見本Bをマイ見本に保存しました" in tip.inner_text(), (names(), tip.inner_text()))
    take(page, "見本B")
    s.check("also after a reload", names()[0] == ["見本B"], names())
    take(other, "見本B")
    rename(other, "見本C")

    def begin():
        """Not finished, so not written yet either. While tuning, a phone has no room for the name."""
        if not page.is_visible(".pane.ideal .who"):
            page.click("#tune")
        page.locator(".pane.ideal .who").fill("見本A")

    retake(page, "1", begin)
    s.check("but a name typed here meanwhile is not lost to it", names() == (["見本A"], "見本A", "見本Aとの一致度", ["見本A"]), names())

    page.evaluate(BEHIND, "見本B")
    retake(page, "2")
    first = stored()
    s.check("a retake in the same tab takes its place", len(first) == 1 and pressed(page) == 1 and "保存しました" in tip.inner_text(), (first, tip.inner_text()))
    s.check("a name given over there right after that is not written over", first[0]["name"] == "見本B" and page.locator(".model .pick").all_inner_texts() == ["見本B"], first)
    take(other, "見本B")
    rename(other, "見本A")

    # Analysed again at another speed over there, which leaves fewer frames. One of the footage before means nothing in the new one.
    take(other, "見本A")
    retake(other, "1")
    second = stored()
    s.check("the other tab has put new footage in its place", len(second) == 1 and second[0]["frames"] < first[0]["frames"], (first, second))
    page.evaluate("() => { const s = document.getElementById('seek'); s.value = 0.4; s.dispatchEvent(new Event('input')) }")
    page.click(".pane.ideal .tune button:has-text('このコマをリリースに')")
    told("a release set in old footage is not kept, and that is said", ["別のタブで解析し直された", "この見本を端末に保存"])
    s.check("nor written", stored() == second, stored())
    s.fits("old footage")
    s.shot("old_footage")
    page.click("#tune")
    take(other, "見本A")
    s.check("the kept one still opens", pressed(other) == 1 and "bad" not in (other.get_attribute("#tip", "class") or ""), other.inner_text("#tip"))
    if not pressed(page):
        page.locator(".model .pick").first.click()
        page.wait_for_function("() => document.querySelector('.model .pick[aria-pressed=true]')")
        s.check("and one press brings the new footage here as well", "bad" not in (tip.get_attribute("class") or ""), tip.inner_text())

    # Removed over there, and given another name here.
    remove(other)
    page.locator(".pane.ideal .who").fill("見本B")
    page.keyboard.press("Enter")
    told("a new name for a removed one is not lost without a word", ["もう保存されていません", "この見本を端末に保存"])
    s.check("the row shows it no more", page.locator(".model").count() == 0 and stored() == [], stored())
    s.shot("removed")
    if keep.is_visible():
        keep.click()
        page.locator(".model").wait_for()
        s.check("and it can be kept again under that name", [m["name"] for m in stored()] == ["見本B"] and pressed(page) == 1, stored())

    # Removed over there, and analysed again here.
    if stored():
        take(other, "見本B")
        remove(other)
        retake(page, "1")
        told("a retake does not bring back what was removed", ["もう保存されていません", "この見本を端末に保存"])
        s.check("nothing is kept", stored() == [], stored())
        s.fits("removed")
        s.shot("removed_tuning")
        page.click("#tune")

    # A failure that comes late stays with its sport, and waits there.
    page.evaluate(LATE)

    def late(name, press):
        page.evaluate("() => { window.late = true; window.failed = '' }")
        press()
        page.click("#sport button:has-text('バッティング')")
        page.wait_for_function("() => window.failed")
        page.wait_for_timeout(200)
        s.check(f"batting says nothing about pitching: {name}", page.evaluate("failed") == "バッティング" and "bad" not in (tip.get_attribute("class") or ""), tip.inner_text())
        page.click("#sport button:has-text('ピッチング')")
        s.settle()
        s.check(f"and pitching tells it once it is back: {name}", "bad" in (tip.get_attribute("class") or "") and "保存を使えません" in tip.inner_text(), tip.inner_text())

    late("kept", keep.click)
    keep.click()
    page.locator(".model").wait_for()
    s.check("until somebody asks for it", len(stored()) == 1, stored())
    said = tip.inner_text()
    page.click("#sport button:has-text('バッティング')")
    page.click("#sport button:has-text('ピッチング')")
    s.settle()
    s.check("good news is told once", "保存しました" in said and "保存しました" not in tip.inner_text(), (said, tip.inner_text()))

    def another():
        page.locator(".pane.ideal .who").fill("見本C")
        page.keyboard.press("Enter")

    def drop():
        page.locator(".drop-it").first.click()
        page.click("dialog button:has-text('削除する')")

    late("renamed", another)
    late("removed", drop)

    # The word is about the ideal it names, whichever is on show by then.
    page.evaluate(COPY, "控えの投手")
    take(page, "見本B")
    take(other, "見本B")
    remove(other)
    page.locator(".pane.ideal .who").fill("見本D")
    # As a finger does it: the end of the change and the press come together.
    page.evaluate("() => { document.querySelector('.who').blur(); document.querySelectorAll('.model .pick')[1].click() }")
    page.wait_for_function("() => document.querySelector('.who').value === '控えの投手' && document.querySelector('#tip.bad')")
    s.settle()
    s.check("the next one on show is not said to be gone", tip.inner_text() == "見本D：この見本は、もう保存されていません。" and pressed(page) == 1 and not keep.is_visible(), tip.inner_text())
    s.fits("another one on show")

    # Seen to be gone from the list alone.
    page.evaluate(COPY, "三人目の投手")
    take(page, "控えの投手")
    take(other, "控えの投手")
    remove(other)
    page.locator(".drop-it").nth(1).click()
    page.click("dialog button:has-text('削除する')")
    page.wait_for_function("() => !document.querySelector('.model')")
    s.check("one that is on show and not kept any more can be kept", keep.is_visible() and stored() == [], tip.inner_text())
    other.close()


HALVES = {"play": lambda s, _: play(s), "files": files, "models": models, "pitch": pitch, "tabs": tabs}


def main():
    views, half = sys.argv[1].split(","), sys.argv[2]
    shots = pathlib.Path(sys.argv[sys.argv.index("--shots") + 1]) if "--shots" in sys.argv else None
    if shots:
        shots.mkdir(parents=True, exist_ok=True)
    assert set(views) <= set(VIEWS) and half in HALVES
    failed = 0
    with tempfile.TemporaryDirectory() as folder:
        videos = pathlib.Path(folder)
        if half != "play":
            subprocess.run(["node", str(ROOT / "tools/make_videos.ts"), str(videos), "pitching" if half in ("pitch", "tabs") else "batting"], check=True)
        with site() as url, chrome() as browser:
            for view in views:
                began = time.monotonic()
                page, trouble = open_page(browser, url, view)
                s = Test(page, view, shots)
                try:
                    HALVES[half](s, videos)
                except Exception as e:
                    s.shot("stopped")
                    s.check("runs to the end", False, e)
                # Chrome takes it from a page whose drawing crashed the graphics process. No video can be analysed then.
                s.check("the graphics context is still there", page.evaluate("() => !!document.createElement('canvas').getContext('webgl2')"))
                s.check("no errors, no requests to other sites", not trouble, trouble[:8] if trouble else "")
                print(f"{view} {half}: {len(s.failed)} failed, {time.monotonic() - began:.0f} s in Chrome", flush=True)
                failed += len(s.failed)
                page.context.close()
    sys.exit(bool(failed))


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main()
