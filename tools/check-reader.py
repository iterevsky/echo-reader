"""Проверки на реальном HTTP-сервере. Нужны Python и Playwright с Chromium или Firefox."""
import json
import os
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
CATALOG = json.loads((ROOT / "data/chapters.json").read_text(encoding="utf-8"))["chapters"]


class LocalFiles(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def check(browser, url):
    context = browser.new_context(viewport={"width": 390, "height": 844}, reduced_motion="reduce")
    errors = []
    context.on("page", lambda p: p.on("pageerror", lambda error: errors.append(str(error))))

    def contents():
        page = context.new_page()
        page.goto(url)
        page.locator("[data-splash-action]").click()
        assert page.locator(".splash__title").is_visible()
        page.locator("[data-splash-action]").click()
        page.wait_for_selector("#contents-screen.is-active .chapter-entry")
        assert page.locator(".chapter-entry").count() == len(CATALOG)
        return page

    def read(page, n):
        page.locator(".chapter-entry").nth(n - 1).click()
        page.wait_for_function("history.state.echoNavigation.screen === 'reader'")

    def state(page):
        return page.evaluate("JSON.parse(localStorage.getItem('echo-reader-state-v1'))")

    page = contents()
    page.locator('[data-range-start="51"]').press("Enter")
    for density in ("spacious", "compact", "normal"):
        page.locator("[data-density-menu] summary").click()
        page.locator(f'button[data-density="{density}"]').click()
        assert page.evaluate("""() => {
            const y = document.querySelector('#contents-scroll').getBoundingClientRect().top;
            const top = [...document.querySelectorAll('.chapter-row')]
                .find(row => row.getBoundingClientRect().bottom > y + 8);
            return top.dataset.chapterNumber === '51' &&
                document.querySelector('.range-button.is-active').dataset.rangeStart === '51';
        }""")

    read(page, 58)
    scroll = page.locator("#reader-scroll")
    scroll.evaluate("el => el.scrollTop = 2210")
    page.wait_for_function("JSON.parse(localStorage['echo-reader-state-v1']).lastScrollTop > 1500")
    other = contents()
    read(other, 59)
    page.close()
    assert state(other)["currentChapterNumber"] == 59
    page = other
    scroll = page.locator("#reader-scroll")
    scroll.press("Enter")
    page.locator("[data-reader-settings]").click()
    for width, height in [(320, 568), (568, 320), (667, 375), (1440, 900), (390, 844)]:
        page.set_viewport_size({"width": width, "height": height})
        assert page.locator("#settings-appearance :is(input, select, button)").evaluate_all("""items =>
            items.length >= 9 && items.every(item => {
                item.scrollIntoView({block:'center', behavior:'instant'});
                const r = item.getBoundingClientRect();
                return item.contains(document.elementFromPoint(r.x+r.width/2, r.y+r.height/2));
            })"""), (width, height)

    page.locator("#setting-line-height").fill("1.72")
    page.locator("#setting-text-width").fill("690")
    previous = state(page)["readerSettings"]
    page.locator("[data-apply-rhythm]").click()
    assert state(page)["readerSettings"]["textWidth"] == 620
    page.locator("[data-apply-rhythm]").click()
    assert state(page)["readerSettings"] == previous
    page.locator("[data-settings-tab=reading]").click()
    page.locator("#setting-reading-mode").select_option("pages")
    page.locator(".reader-settings__done").click()
    page.wait_for_function("document.activeElement.id === 'reader-scroll'")
    before = page.locator(".reader-article").bounding_box()["x"]
    page.keyboard.press("PageDown")
    after = page.locator(".reader-article").bounding_box()["x"]
    assert abs(before - after - 390) < 1
    assert page.locator(".reader-footer").evaluate("el => getComputedStyle(el).opacity === '0'")
    page.keyboard.press("Tab")
    assert page.locator(".reader-footer").evaluate("el => el.contains(document.activeElement)")

    # Повреждаем только изолированный кеш тестового профиля.
    page.wait_for_function("Boolean(navigator.serviceWorker.controller)")
    assert await_repair(page)
    context.set_offline(True)
    cold = contents()
    read(cold, 1)
    assert cold.locator("#reader-text p").count() > 0
    assert not errors, errors
    context.close()


def await_repair(page):
    return page.evaluate("""async () => {
        const {startOfflineManager} = await import('./scripts/core/offline.js');
        const node = document.querySelector('[data-offline-status]');
        await startOfflineManager([], node);
        const cache = await caches.open((await caches.keys()).find(k => k.startsWith('echo-shell-')));
        const index = new URL('index.html', location.href).href;
        if (!await cache.delete(index)) return false;
        const result = await startOfflineManager([], node);
        return result.launchReady && !!await cache.match(index);
    }""")


if __name__ == "__main__":
    engine = os.getenv("BROWSER", "chromium")
    executable = os.getenv("CHROMIUM_PATH") if engine == "chromium" else None
    handler = partial(LocalFiles, directory=str(ROOT))
    with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server, sync_playwright() as pw:
        Thread(target=server.serve_forever, daemon=True).start()
        browser = getattr(pw, engine).launch(executable_path=executable)
        try:
            check(browser, f"http://127.0.0.1:{server.server_port}/")
        finally:
            browser.close()
            server.shutdown()
    print(f"Проверки чтения и офлайн-запуска пройдены ({engine}).")
