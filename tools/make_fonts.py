"""Cut the two typefaces down to the characters the app uses.

  python -X utf8 tools/make_fonts.py        (needs: pip install fonttools brotli)

Run it when tests/fonts.test.ts says a character is missing. The full fonts are fetched from the Google Fonts
repository into work/fonts/ the first time.
"""
import io
import pathlib
import re
import urllib.request

from fontTools import subset
from fontTools.ttLib import TTFont

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / "src/assets/fonts"
CACHE = ROOT / "work/fonts"
SOURCE = "https://raw.githubusercontent.com/google/fonts/main/ofl/"
ASCII = "".join(map(chr, range(0x20, 0x7F)))
KANA = "".join(map(chr, [*range(0x3041, 0x3097), *range(0x30A1, 0x30FD)]))
# The date on the report comes from the browser, so no source holds its characters.
EXTRA = "°%±×−–—…→←、。「」『』（）！？：／・ー～〜　％＋年月日"
BRAND = re.search(r"BRAND = '(.+?)'", (ROOT / "src/brand.ts").read_text("utf8"))[1]


def full(path: str) -> io.BytesIO:
    file = CACHE / path.split("/")[-1]
    if not file.exists():
        CACHE.mkdir(parents=True, exist_ok=True)
        file.write_bytes(urllib.request.urlopen(SOURCE + path, timeout=60).read())
    return io.BytesIO(file.read_bytes())


def cut(path: str, name: str, text: str, tabular: bool = False) -> None:
    font = TTFont(full(path))
    if tabular:
        # A canvas cannot switch on tabular figures, so the font itself has to carry them as its normal digits.
        gsub = font["GSUB"].table
        lookups = {i for f in gsub.FeatureList.FeatureRecord if f.FeatureTag == "tnum" for i in f.Feature.LookupListIndex}
        swap = {}
        for i in lookups:
            for table in gsub.LookupList.Lookup[i].SubTable:
                swap |= getattr(table, "ExtSubTable", table).mapping
        for table in font["cmap"].tables:
            table.cmap = {code: swap.get(glyph, glyph) for code, glyph in table.cmap.items()}
    options = subset.Options(flavor="woff2", layout_features=["kern", "palt"], hinting=False, desubroutinize=True)
    cutter = subset.Subsetter(options)
    cutter.populate(text=text)
    cutter.subset(font)
    # The licence keeps the name "Plex" for the unchanged fonts.
    for record in font["name"].names:
        if record.nameID in (1, 3, 4, 6, 16):
            record.string = BRAND
    font.flavor = "woff2"
    font.save(OUT / name)
    print(name, (OUT / name).stat().st_size, "bytes")


def used() -> str:
    files = [ROOT / "index.html", *(ROOT / "src").rglob("*.ts")]
    text = "".join(f.read_text("utf8") for f in files if f.exists())
    return "".join(sorted(set(re.sub(r"[\x00-\x1f]", "", text + ASCII + KANA + EXTRA))))


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    chars = used()
    cut("ibmplexsansjp/IBMPlexSansJP-Regular.ttf", "jp-400.woff2", chars)
    cut("ibmplexsansjp/IBMPlexSansJP-Bold.ttf", "jp-700.woff2", chars)
    cut("barlowcondensed/BarlowCondensed-SemiBold.ttf", "num-600.woff2", ASCII + "°±×−–…", tabular=True)
    (OUT / "glyphs.txt").write_text(chars, "utf8")
