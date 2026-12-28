"""Real Chrome on the built site. Every project on this PC takes the same lock, so only one Chrome runs at a time."""
import contextlib
import functools
import http.server
import os
import pathlib
import threading
import time

from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
LOCK = pathlib.Path.home() / "orca/projects/.chrome_webgl.lock"
# This computer under a name that is neither localhost nor https, as a phone in the same network sees it: browsers then hide WebCodecs and more.
LAN = "lan.test"
VIEWS = {"pc": (1440, 900), "tate": (390, 844), "yoko": (844, 390)}


@contextlib.contextmanager
def chrome_lock(wait: float = 540):
    """Raises TimeoutError when another job keeps Chrome for longer than `wait` seconds. On any other computer there is no such lock."""
    if not LOCK.parent.is_dir():
        yield
        return
    import msvcrt
    fd = os.open(LOCK, os.O_RDWR | os.O_CREAT)
    try:
        deadline = time.monotonic() + wait
        while True:
            try:
                os.lseek(fd, 0, os.SEEK_SET)
                msvcrt.locking(fd, msvcrt.LK_NBLCK, 1)
                break
            except OSError:
                if time.monotonic() > deadline:
                    raise TimeoutError("another job is using Chrome") from None
                time.sleep(0.2)
        try:
            yield
        finally:
            os.lseek(fd, 0, os.SEEK_SET)
            msvcrt.locking(fd, msvcrt.LK_UNLCK, 1)
    finally:
        os.close(fd)


class Quiet(http.server.SimpleHTTPRequestHandler):
    extensions_map = http.server.SimpleHTTPRequestHandler.extensions_map | {".js": "text/javascript", ".wasm": "application/wasm"}

    def log_message(self, *args):
        pass


class Server(http.server.ThreadingHTTPServer):
    request_queue_size = 128


@contextlib.contextmanager
def site(folder: pathlib.Path = ROOT / "docs"):
    server = Server(("127.0.0.1", 0), functools.partial(Quiet, directory=str(folder)))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        yield f"http://127.0.0.1:{server.server_port}/"
    finally:
        server.shutdown()


@contextlib.contextmanager
def chrome():
    with chrome_lock(), sync_playwright() as p:
        browser = p.chromium.launch(channel="chrome", args=["--use-angle=d3d11", "--ignore-gpu-blocklist", "--enable-gpu", f"--host-resolver-rules=MAP {LAN} 127.0.0.1"])
        try:
            yield browser
        finally:
            browser.close()


def open_page(browser, url: str, view: str = "pc", query: str = "", **options):
    """A page, and the list of everything that goes wrong on it. The phones come over plain http."""
    width, height = VIEWS[view]
    phone = view != "pc"
    if phone:
        url = url.replace("127.0.0.1", LAN)
    context = browser.new_context(viewport={"width": width, "height": height}, device_scale_factor=2 if phone else 1, is_mobile=phone, has_touch=phone, locale="ja-JP", accept_downloads=True, **options)
    page = context.new_page()
    trouble: list[str] = []
    page.on("pageerror", lambda e: trouble.append(f"exception: {e}"))
    page.on("console", lambda m: m.type in ("error", "warning") and trouble.append(f"{m.type}: {m.text}"))
    # A film that is let go of and a page that is left cancel their own requests. That is no failure.
    page.on("requestfailed", lambda r: r.failure != "net::ERR_ABORTED" and trouble.append(f"failed: {r.url} {r.failure}"))
    context.on("request", lambda r: r.url.startswith((url, "blob:" + url, "data:")) or trouble.append(f"external: {r.url}"))
    page.set_default_timeout(10000)
    page.goto(url + query)
    return page, trouble
