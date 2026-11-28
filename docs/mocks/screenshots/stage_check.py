"""Checks evidence.html: Vega steps aside for a line with evidence, and back for one without. Captures the PR screenshots.
Run from anywhere: python3 docs/mocks/screenshots/stage_check.py
Needs Python Playwright and Chrome. Overwrites the evidence-*.png files here."""
import re
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect

HERE = Path(__file__).parent
URL = (HERE.parent / "evidence.html").as_uri()
SIZES = {"desktop": (1440, 900), "mobile": (390, 844)}
SHOTS = {"quiet": "talk", "pr": "pr", "mail": "email", "brief": "brief", "merged": "status-merged", "answer-2": "queue-2-answering",
         "long": "long-1-paged", "long-3": "long-3-last", "letter": "letter", "compose": "compose", "pasted": "pasted", "log": "log"}
PANELS = {"pr": ".exhibit", "closer": ".exhibit", "mail": ".letters", "edit": ".letters", "diff": ".live", "checks": ".live", "worker": ".live", "queue": ".live", "queue-long": ".live",
          "ready": ".exhibit", "brief": ".board", "letter": ".rich-paper", "pasted": ".pasted-paper", "log": ".logbook-paper"}
SCROLLS = {"brief", "letter", "pasted", "log"}  # long paper scrolls inside itself, on a phone at least
# The working beats, with the seconds to wait so the capture lands mid-work
WORK = {"diff": ("work-1-diff", 4.2), "checks": ("work-2-checks", 4.6), "worker": ("work-3-worker", 5), "ready": ("work-4-done", 0), "queue": ("queue-1-waiting", 4.6)}
DONE = "!document.body.classList.contains('typing')"
THIRD = re.compile(r"\bBillion\b|\b(he|she|it|they) (is|was|has)\b", re.I)
STATUSES = ".line.status, .doing, .heard, .queue .waiting"
WAIT = "I'll read this when I look up"  # the input while Vega works, first person like the queue line  # every status line, shown or not


def portrait(page):
    return page.locator(".portrait").first.bounding_box()


def fits(page, beat, scrolls=False):
    """Nothing sideways, Vega's face in view and clear of the paper, the paper clear of the box and not scrolling."""
    name = f"{beat} {page.viewport_size['width']}"
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), f"{name}: horizontal scroll"
    panel = PANELS.get(beat)
    expect(page.locator(".panel:visible")).to_have_count(1 if panel else 0)
    if not panel:
        return
    p, d = page.locator(panel).bounding_box(), page.locator(".plate:visible").bounding_box()
    ledger = page.locator(".ledger")
    if ledger.is_visible():  # the ledger sits under the paper, so it is the paper's new bottom edge
        l = ledger.bounding_box()
        assert l["y"] >= p["y"] + p["height"] - 3, f"{name}: ledger over the paper"  # 3px for the sheet's tilt
        p = {**p, "height": l["y"] + l["height"] - p["y"]}
    assert p["y"] + p["height"] <= d["y"], f"{name}: paper runs under the box"
    for sel in (".queue", ".yours .you"):  # your plate and the waiting notes never cover the paper
        if page.locator(sel).is_visible():
            y = page.locator(sel).bounding_box()
            apart = y["x"] + y["width"] <= p["x"] + 1 or y["y"] >= p["y"] + p["height"] - 1
            assert apart, f"{name}: {sel} covers the paper"
    over = page.evaluate("s => { const e = document.querySelector(s); return e.scrollHeight - e.clientHeight }", panel)
    assert scrolls or over <= 1, f"{name}: paper overflows by {over}px"
    # the face sits about 16% to 32% down the portrait and takes the middle third across
    b = portrait(page)
    face = {"left": b["x"] + b["width"] * .3, "right": b["x"] + b["width"] * .7, "top": b["y"] + b["height"] * .16, "bottom": b["y"] + b["height"] * .32}
    assert face["left"] >= -1 and face["right"] <= page.viewport_size["width"] + 1, f"{name}: face off screen"
    clear = face["right"] <= p["x"] + 1 or face["top"] >= p["y"] + p["height"] - 1
    assert clear, f"{name}: paper covers the face"
    assert face["bottom"] <= d["y"] + 1, f"{name}: the box covers the face"


ASK = "Show me the plate fix first. I want to see it before I merge anything."


def pinned(page, text, name):
    """Your message stays while Vega works on it: right-aligned just above Vega's box, its words whole on screen and on top, at most three lines."""
    you, p = page.locator(".yours .you"), page.locator(".yours .you p")
    expect(you).to_be_visible()
    expect(p).to_have_text(text)
    y, d = you.bounding_box(), page.locator(".plate:visible").bounding_box()
    vw, vh = page.viewport_size["width"], page.viewport_size["height"]
    assert 0 <= y["y"] and y["y"] + y["height"] <= d["y"] + 1 and y["x"] >= 0 and y["x"] + y["width"] <= vw + 1, f"{name}: your box isn't on screen above Vega's: {y} {d}"
    if vw > 760:
        assert abs((y["x"] + y["width"]) - (d["x"] + d["width"])) <= 2, f"{name}: your box isn't flush right over Vega's"
    n = p.evaluate("e => e.clientHeight / parseFloat(getComputedStyle(e).lineHeight)")
    assert .9 <= n <= 3.1, f"{name}: your box shows {n:.1f} lines"
    assert p.evaluate("e => getComputedStyle(e).opacity") == "1" and you.evaluate("e => getComputedStyle(e).opacity") == "1", f"{name}: your box is faded"
    b = p.bounding_box()
    for fx in (.1, .5, .9):
        hit = page.evaluate("([e, x, y]) => e.contains(document.elementFromPoint(x, y))", [p.element_handle(), b["x"] + b["width"] * fx, b["y"] + min(b["height"] / 2, 10)])
        assert hit, f"{name}: something covers your box at {fx:.0%}"


def no_caption(page, name):
    """One status, in one place: no caption strip over the paper, ever. What Vega is doing is in its own box."""
    assert page.locator(".caption, .captions").count() == 0, f"{name}: a caption strip over the paper"


def queued_by_input(page):
    """The queue sits just above the input, flush right with the box over the Send column (full width on a phone), never over Vega's line."""
    q, t, s, b = [page.locator(sel).bounding_box() for sel in (".queue", "#say", ".dlg .say:visible", ".reply .send")]
    assert abs((q["x"] + q["width"]) - (b["x"] + b["width"])) <= 2, f"queue not flush right with the box: {q} {b}"
    if page.viewport_size["width"] <= 760:
        assert abs(q["x"] - t["x"]) <= 2, f"queue not full width on a phone: {q} {t}"
    else:
        assert q["width"] <= 421, f"queue wider than 420px: {q}"
    assert 0 <= t["y"] - (q["y"] + q["height"]) <= 16, f"queue not just above the input: {q} {t}"
    assert q["y"] >= s["y"] + s["height"] - 1, "queue over Vega's box"


LONG = "{}. While you're in there, check the password reset page for the same expired session problem; people have mentioned it a couple of times this week, and it would be good to know before Friday."


def capped(page):
    """However many notes wait, the queue holds about three, or 30% of a phone's height if that is less; it scrolls inside itself with a count of the rest, and never pushes Vega's box or the input off the screen."""
    vh = page.viewport_size["height"]
    g = page.evaluate("""() => { const q = document.querySelector('.queue'), ol = q.querySelector('ol'), chip = parseFloat(getComputedStyle(q).getPropertyValue('--chip')) * parseFloat(getComputedStyle(document.documentElement).fontSize);
      const t = [...ol.querySelectorAll('.text')].map(e => e.getBoundingClientRect().height / parseFloat(getComputedStyle(e).lineHeight));
      return { ol: ol.clientHeight, scrolls: ol.scrollHeight > ol.clientHeight, chip, lines: Math.max(...t), over: q.querySelector('.over').checkVisibility() && q.querySelector('.over').textContent, fade: ol.className } }""")
    cap = min(3.4 * g["chip"] + 3 * 4.8 + 8, .3 * vh)
    assert g["ol"] <= cap + 1, f"the queue is {g['ol']}px, over its cap of {cap:.0f}px"
    assert g["scrolls"], "the notes fit, so this proves nothing"
    assert g["lines"] <= 2.1, f"a note shows {g['lines']:.1f} lines, not two"
    seen = page.evaluate("() => { const b = document.querySelector('.queue ol').getBoundingClientRect(); return [...document.querySelectorAll('.memo')].reduce((n, li) => { const r = li.getBoundingClientRect(); return n + Math.max(0, Math.min(r.bottom, b.bottom) - Math.max(r.top, b.top)) / r.height; }, 0) }")
    assert 2 <= seen <= 3.6, f"the queue shows {seen:.1f} notes, not about three"
    assert g["over"] and re.fullmatch(r"\+\d+ more", g["over"]), f"no count of the hidden notes: {g['over']}"
    assert "up" in g["fade"] or "down" in g["fade"], "no fade at the edge with more beyond it"
    for sel in ("#say", ".reply .send", ".dlg .say:visible"):
        b = page.locator(sel).bounding_box()
        assert 0 <= b["y"] and b["y"] + b["height"] <= vh, f"{sel} pushed off the screen: {b}"


def go(page, beat):
    page.goto(f"{URL}#{beat}")
    page.reload()  # a hash-only goto doesn't load
    page.evaluate("document.fonts.ready")
    page.wait_for_load_state("networkidle")


def written(page):
    page.wait_for_timeout(50)
    page.keyboard.press("Shift")
    page.wait_for_function(DONE)


with sync_playwright() as p:
    browser = p.chromium.launch(channel="chrome")
    for size, (w, h) in SIZES.items():
        ctx = browser.new_context(viewport={"width": w, "height": h}, reduced_motion="reduce")
        page = ctx.new_page()
        go(page, "quiet")
        plain = portrait(page)
        assert abs(plain["x"] + plain["width"] / 2 - w / 2) < 2, "plain talk: Vega isn't centred"
        for beat, stem in SHOTS.items():
            go(page, beat)
            fits(page, beat, scrolls=beat in SCROLLS and (beat == "brief" or size == "mobile"))
            page.screenshot(path=HERE / f"evidence-{stem}-{size}.png")
        for beat, (stem, wait) in WORK.items():
            go(page, beat)
            fits(page, beat, scrolls=beat == "queue")  # the queue makes the box taller, so the sheet may scroll inside itself
            no_caption(page, f"{beat} {size}")
            if beat != "ready":  # what Vega is doing is a status in its own box, in its own voice, with the step; the paper is only papers
                expect(page.locator(".dlg .doing")).to_have_count(0)
                assert "to skip" not in page.locator(".dlg").inner_text(), f"{beat} {size}: a skip hint in Vega's box"
                doing = page.locator(".dlg .line.status:visible").inner_text()
                assert re.search(r"… \(step \d of 4\)$", doing) and not THIRD.search(doing), f"{beat} {size}: the status isn't in Vega's voice: {doing!r}"
                expect(page.locator("#say")).to_have_attribute("placeholder", WAIT)
                expect(page.locator(".ledger li.now")).to_be_visible()  # the live row and its timer stay
                pinned(page, ASK, f"{beat} {size}")  # what you asked stays while Vega works on it
            else:
                expect(page.locator(".yours")).to_be_hidden()  # Vega has replied: your box is gone
            page.wait_for_timeout(wait * 1000)
            if beat != "ready":
                pinned(page, ASK, f"{beat} {size} later")  # it never fades on its own
            if beat == "worker":  # the current line is the one that has to show: whole, inside the box, nothing over it
                cur = page.locator(".screen .on").last
                expect(cur).to_have_text("Running the tests…")
                c, s, l = cur.bounding_box(), page.locator(".screen").bounding_box(), page.locator(".ledger").bounding_box()
                assert s["y"] <= c["y"] and c["y"] + c["height"] <= s["y"] + s["height"] + .5, f"{size}: current line cut off by the screen box"
                assert c["y"] + c["height"] <= l["y"], f"{size}: the ledger covers the current line"
                assert page.evaluate("e => { const r = e.getBoundingClientRect(); return document.elementFromPoint(r.left + 5, r.top + r.height / 2) === e }", cur.element_handle()), f"{size}: something covers the current line"
            page.screenshot(path=HERE / f"evidence-{stem}-{size}.png")
        # Speech and status: no caption strip anywhere. Vega says what happened; a notice like the missing deploy log is in its box
        for beat in ("merged", "sent", "ready", "long", "long-2", "long-3"):
            go(page, beat)
            no_caption(page, f"{beat} {size}")
        go(page, "merged")
        expect(page.locator(".dlg .line:visible")).to_contain_text("Merged. I'll watch the deploy.")
        go(page, "long")
        expect(page.locator(".dlg .line:visible")).to_contain_text("The deploy log for those ten minutes didn't load")
        # The queue: three waiting, the count over them, oldest first
        go(page, "queue")
        expect(page.locator(".memo:visible")).to_have_count(3)
        expect(page.locator(".queue .waiting")).to_have_text("3 waiting. I'll read them when I look up.")
        expect(page.locator(".memo .n")).to_have_text(["1", "2", "3"])
        queued_by_input(page)
        go(page, "answer-2")  # answering the second of three: the first has gone, the second is marked, the third still waits
        expect(page.locator(".memo:visible")).to_have_count(1)  # the one being answered leaves the chips: it is your pinned box now
        expect(page.locator(".memo.now")).to_be_hidden()
        expect(page.locator(".queue .over")).to_be_hidden()  # the one being answered isn't counted as out of view
        pinned(page, "Skip the phone screenshots if they are slow.", f"answer-2 {size}")
        expect(page.locator(".memo:visible:not(.now) .drop")).to_be_visible()
        expect(page.locator(".queue .waiting")).to_have_text("Answering 2 of 3.")
        queued_by_input(page)
        # Eight long notes on top of the three: the queue keeps to its cap and scrolls inside itself, the newest in view; the box, the input and the paper stay put
        go(page, "queue-long")
        expect(page.locator(".memo")).to_have_count(11)
        expect(page.locator(".memo .text").nth(10)).to_have_text(LONG.format(11))
        expect(page.locator(".queue .waiting")).to_have_text("11 waiting. I'll read them when I look up.")
        page.locator("#say").blur()
        page.wait_for_timeout(300)
        capped(page)
        queued_by_input(page)
        fits(page, "queue-long", scrolls=True)
        page.screenshot(path=HERE / f"evidence-queue-3-overflow-{size}.png")
        # A long reply pages a paragraph at a time: every page the same box, never taller, the paragraph inside it (a phone scrolls inside the box)
        heights = []
        for beat, pg in (("long", "1/3"), ("long-2", "2/3"), ("long-3", "3/3")):
            go(page, beat)
            expect(page.locator(".next:visible .pg")).to_have_text(pg)
            expect(page.locator(".next:visible kbd")).to_have_text("Enter")
            box = page.locator(".dlg .say:visible")
            heights.append(box.bounding_box()["height"])
            said = page.locator(".dlg .line:visible").inner_text()
            assert said.count(". ") + 1 >= 3, f"{beat}: a page is {said.count('. ') + 1} sentences, not a paragraph"
            text = page.locator(".dlg .line:visible")
            fits_box = page.evaluate("e => e.scrollHeight <= e.clientHeight + 1", box.element_handle()) and page.evaluate("e => e.scrollHeight <= e.clientHeight + 1", text.element_handle())
            assert fits_box or size == "mobile", f"{beat} {size}: the page overflows the box"
            if not fits_box:  # a phone scrolls the line inside the box, under the hint, never behind it
                assert text.evaluate("e => getComputedStyle(e).overflowY") == "auto", f"{beat} {size}: the box neither fits nor scrolls"
                h, t = page.locator(".next:visible").bounding_box(), text.bounding_box()
                assert t["y"] + t["height"] <= h["y"] + 4, f"{beat} {size}: the hint covers the line"
        assert len(set(heights)) == 1, f"{size}: the box changed height between pages {heights}"
        # Enter with the input empty shows the next page; Space and a click outside the input do too. With text, Enter sends and skips to the end
        go(page, "long")
        page.locator("#say").focus()
        if size == "mobile":  # the page runs past the phone's box: it fades at its foot, and Enter scrolls it before it moves on
            line = page.locator(".dlg .line:visible")
            assert line.evaluate("e => e.classList.contains('below')"), "no fade while more is below"
            expect(page.locator(".next:visible")).to_have_count(1)
            page.keyboard.press("Enter")
            page.wait_for_timeout(400)
            assert page.url.endswith("#long"), "Enter moved on before the page was read"
            assert line.evaluate("e => e.scrollTop") > 0, "Enter didn't scroll the page"
            for _ in range(6):
                if page.url.endswith("#long-2"):
                    break
                page.keyboard.press("Enter")
                page.wait_for_timeout(400)
        else:
            page.keyboard.press("Enter")
        page.wait_for_function("location.hash == '#long-2'")
        assert page.locator("#say").input_value() == "", "Enter added a line to the empty input"
        page.locator("#say").blur()
        for _ in range(6):
            if page.url.endswith("#long-3"):
                break
            page.keyboard.press(" ")
            page.wait_for_timeout(400)
        page.wait_for_function("location.hash == '#long-3'")
        go(page, "long")
        page.locator(".dlg .line:visible").evaluate("e => e.scrollTop = e.scrollHeight")
        page.wait_for_timeout(100)
        page.locator(".dlg .line:visible").click()
        page.wait_for_function("location.hash == '#long-2'")
        go(page, "long")
        page.locator("#say").fill("ok, and the flaky tests?")
        page.locator("#say").press("Enter")
        page.wait_for_function("location.hash == '#long-3'")
        expect(page.locator(".yours p")).to_have_text("ok, and the flaky tests?")
        # The Log is a letter like the other evidence: Vega steps aside, every message, oldest first and opened at the newest, in full
        go(page, "quiet")
        page.locator(".tool[aria-controls=log]").click()
        expect(page.locator(".logbook-paper")).to_be_visible()
        expect(page.locator(".tool[aria-controls=log]")).to_have_attribute("aria-expanded", "true")
        fits(page, "log", scrolls=True)
        assert abs(portrait(page)["x"] - plain["x"]) > 50, "Vega didn't step aside for the Log"
        times = page.locator("#log .entries > li > b time").all_inner_texts()
        mins = [(-1440 if t.startswith("Yesterday") else 0) + int(t[-5:-3]) * 60 + int(t[-2:]) for t in times]
        assert times[0].startswith("Yesterday") and times[-1] == "09:12" and mins == sorted(mins), f"the Log isn't oldest first: {times}"
        below = page.locator("#log").evaluate("e => e.scrollHeight - e.scrollTop - e.clientHeight")
        assert below <= 1, f"{size}: the Log didn't open at the bottom: {below}px below"
        expect(page.locator("#log table tbody tr")).to_have_count(3)
        assert page.evaluate("document.querySelector('#log img').complete")
        expect(page.locator("#log .entries > li", has_text="Yesterday's deploy took 41 minutes").locator("p")).to_have_count(3)  # the whole message, every page
        page.keyboard.press("Escape")
        expect(page.locator(".logbook-paper")).to_be_hidden()
        assert abs(portrait(page)["x"] - plain["x"]) < 2, "Vega didn't step back"
        # Markdown in a reply: the short line is said, the table and the image are a letter on paper
        go(page, "letter")
        expect(page.locator(".rich-paper tbody tr")).to_have_count(4)
        if size == "mobile":  # nothing covers the letter: its last part, scrolled into view, is the top element where it shows
            last = page.locator(".rich-paper .md > :last-child")
            last.evaluate("e => e.scrollIntoView({ block: 'end' })")
            b = last.bounding_box()
            for fy in (.25, .5, .9):
                hit = page.evaluate("([e, x, y]) => e.contains(document.elementFromPoint(x, y))", [last.element_handle(), b["x"] + b["width"] / 2, b["y"] + b["height"] * fy])
                assert hit, f"{size}: something covers the letter's last part at {fy:.0%}"
        expect(page.locator(".rich-paper tbody tr:first-child > *")).to_have_count(3)
        assert page.evaluate("document.querySelector('.rich-paper img').naturalWidth") > 0, "the image didn't load"
        expect(page.locator(".dlg table")).to_have_count(0)
        # Your long input grows to six lines, then scrolls
        go(page, "compose")
        grow = page.evaluate("() => { const t = document.getElementById('say'), lh = parseFloat(getComputedStyle(t).lineHeight); return { lines: t.clientHeight / lh, scrolls: t.scrollHeight > t.clientHeight } }")
        cap = 6 if size == "desktop" else 4
        assert cap - .5 <= grow["lines"] <= cap + 1 and grow["scrolls"], f"{size}: the input doesn't stop at {cap} lines: {grow}"
        # Sent, your plate shows its first lines with Show all; the table is on paper
        go(page, "pasted")
        p3 = page.evaluate("() => { const p = document.querySelector('.yours p'); return p.clientHeight / parseFloat(getComputedStyle(p).lineHeight) }")
        assert p3 <= 3.5, f"{size}: your plate shows {p3} lines, more than 3"
        expect(page.locator(".pasted-paper tbody tr")).to_have_count(4)
        plate = page.locator(".yours p")
        expect(plate).not_to_contain_text("|")  # never markdown syntax on the plate
        expect(page.locator(".yours .md-mark")).to_have_text("Table, 4 rows: on the paper above")
        expect(page.locator(".yours .md-mark")).to_be_visible()
        if page.locator(".more").is_visible():
            h = plate.bounding_box()["height"]
            page.locator(".more").click()
            expect(page.locator(".more")).to_have_attribute("aria-expanded", "true")
            assert plate.bounding_box()["height"] > h, "Show all didn't open the plate"
        else:
            assert page.evaluate("e => e.scrollHeight <= e.clientHeight + 1", plate.element_handle()), "plate cut off with no Show all"
        go(page, "closer")
        fits(page, "closer")
        go(page, "edit")
        fits(page, "edit")
        # a shift, not a corner: Vega keeps its size on desktop and shrinks only on a phone
        go(page, "pr")
        aside = portrait(page)
        assert abs(aside["x"] - plain["x"]) > 50, "Vega didn't move"
        assert (aside["height"] == plain["height"]) == (size == "desktop"), "wrong size"
        assert (aside["height"] > 150), "Vega too small"
        ctx.close()

    # No status line anywhere speaks of Vega in the third person: it is Vega's own voice
    page = browser.new_page()
    for name in ("evidence", "archive/working", "voice", "flow"):
        page.goto((HERE.parent / f"{name}.html").as_uri())
        said = page.locator(STATUSES).all_text_contents()
        bad = [t for t in said if THIRD.search(t)]
        assert not bad, f"{name}: third-person status: {bad}"
    page.close()

    # A narrower phone: the paper may scroll inside itself, but the longest lines still leave the face clear
    page = browser.new_context(viewport={"width": 360, "height": 780}, reduced_motion="reduce").new_page()
    for beat in PANELS:
        go(page, beat)
        fits(page, beat, scrolls=True)

    # The work plays by itself, a step at a time, and the user can type through it
    page = browser.new_context(viewport={"width": 1440, "height": 900}).new_page()
    page.goto(f"{URL}#checks")
    expect(page.locator(".reply.wait #say")).to_have_attribute("placeholder", WAIT)
    assert page.evaluate("getComputedStyle(document.querySelector('.portrait.work')).opacity") == "1", "not in the work pose"
    expect(page.locator(".ledger li.now")).to_contain_text("Watching CI")
    expect(page.locator(".ledger li:visible")).to_have_count(3)
    page.wait_for_function("document.querySelectorAll('.checks .on').length >= 1", timeout=5000)
    assert page.locator(".checks .on").count() < 5, "the checks landed all at once"
    page.wait_for_function("document.querySelectorAll('.checks .on').length >= 3", timeout=8000)
    expect(page.locator(".ledger li.now time")).not_to_have_text("0:00", timeout=1500)  # the clock runs
    page.locator("#say").fill("Hold the merge until Monday")
    page.locator("#say").press("Enter")
    page.locator("#say").fill("<img src=x onerror=alert(1)> <b>bold</b>")
    page.locator("#say").press("Enter")
    expect(page.locator(".memo .text")).to_have_text(["Hold the merge until Monday", "<img src=x onerror=alert(1)> <b>bold</b>"])  # shown, not parsed
    expect(page.locator(".queue img, .queue .text b")).to_have_count(0)
    expect(page.locator(".queue .waiting")).to_have_text("2 waiting. I'll read them when I look up.")
    page.locator(".memo").nth(1).locator(".drop").click()  # withdrawn before Vega looks up
    expect(page.locator(".memo")).to_have_count(1)
    page.locator(".memo .edit").click()  # edit: back into the input
    expect(page.locator(".queue")).to_be_hidden()
    assert page.locator("#say").input_value() == "Hold the merge until Monday", "edit didn't bring the note back"
    page.locator("#say").press("Enter")
    expect(page.locator(".queue .waiting")).to_have_text("1 waiting. I'll read them when I look up.")
    page.locator("#say").press_sequentially("half a tho")
    page.wait_for_function("location.hash == '#worker'", timeout=9000)  # the step moved on by itself
    assert page.evaluate("document.activeElement.id") == "say", "the next step took the input's focus"
    assert page.locator("#say").input_value() == "half a tho", "typing lost"
    expect(page.locator(".ledger li.now")).to_contain_text("Checking on Wren")
    # the screen fills from the bottom: the newest line sits at its foot, the oldest clip off the top, no empty box
    page.wait_for_timeout(5000)
    fill = page.evaluate("""() => { const s = document.querySelector('.screen'), b = s.getBoundingClientRect(), on = [...s.querySelectorAll('.on')];
      const top = on.map(p => p.getBoundingClientRect().top).filter(t => t >= b.top); return { last: on.at(-1).getBoundingClientRect().bottom - b.bottom, gap: Math.min(...top) - b.top }; }""")
    assert -24 < fill["last"] <= 0, f"newest line not at the foot: {fill}"
    assert fill["gap"] < 40, f"screen box mostly empty: {fill}"
    page.wait_for_timeout(13000)
    assert page.url.endswith("#worker"), "the choices took the input from a half-typed message"
    page.locator("#say").fill("")
    page.wait_for_function("location.hash == '#ready'", timeout=2500)
    expect(page.locator(".exhibit")).to_be_visible()
    expect(page.locator(".queue")).to_be_hidden()
    expect(page.locator(".tally")).to_contain_text("4 steps")
    # The brief: the bulletin as evidence, and 1d clears item 1 from the input
    page.goto(f"{URL}#brief")
    page.reload()
    expect(page.locator(".board")).to_be_visible()
    expect(page.locator("#say")).to_have_attribute("placeholder", "Type 1d to clear item 1")
    expect(page.locator(".board .item:has(:checked)")).to_have_count(1)  # one already cleared
    page.locator("#say").fill("1d 3d")
    page.locator("#say").press("Enter")
    expect(page.locator(".board .item:has(:checked)")).to_have_count(3)
    assert page.url.endswith("#brief"), "1d left the brief"
    # A click on the room or a key skips a step; a click in the input does not
    page.goto(f"{URL}#diff")
    page.reload()
    page.locator("#say").click()
    page.wait_for_timeout(100)
    assert page.url.endswith("#diff"), "the input skipped"
    page.locator(".hunk").click()
    page.wait_for_function("location.hash == '#checks'")
    page.locator("body").click(position={"x": 20, "y": 300})
    page.wait_for_function("location.hash == '#worker'")

    # With motion on, the way a viewer sees it
    page = browser.new_context(viewport={"width": 1440, "height": 900}).new_page()
    line = lambda: page.locator(".dlg .line:visible")
    page.goto(URL)
    written(page)
    expect(page.locator(".panel:visible")).to_have_count(0)
    expect(page.locator(".reply")).to_be_visible()
    x0 = portrait(page)["x"]
    page.locator(".next:visible").click()
    page.wait_for_timeout(200)
    x1 = portrait(page)["x"]
    assert x0 > x1, "not moving yet"
    page.wait_for_timeout(600)
    x2 = portrait(page)["x"]
    assert x2 < x1, "the step is a jump, not a move"
    assert page.evaluate("getComputedStyle(document.querySelector('.exhibit')).visibility") == "visible"
    written(page)
    expect(page.locator(".reply")).to_be_hidden()
    # Look closer keeps the evidence and shows the whole screen, and the crop comes back
    page.keyboard.press("2")
    page.wait_for_function("location.hash == '#closer'")
    assert page.evaluate("getComputedStyle(document.querySelector('.exhibit')).getPropertyValue('--z')").strip() == "1", "Look closer"
    expect(page.locator(".exhibit")).to_be_visible()
    written(page)
    page.keyboard.press("2")
    page.wait_for_function("location.hash == '#pr'")
    written(page)
    # Merge: the panel goes and Vega steps back
    page.keyboard.press("1")
    page.wait_for_function("location.hash == '#merged'")
    page.wait_for_timeout(800)
    expect(page.locator(".panel:visible")).to_have_count(0)
    assert portrait(page)["x"] == x0, "Vega didn't step back"
    written(page)
    page.keyboard.press("Tab")  # focus followed the line: the next stop is Next, not the top of the page
    page.keyboard.press("Enter")
    page.wait_for_function("location.hash == '#mail'")
    expect(page.locator(".letters")).to_be_visible()
    written(page)
    # Edit lands in the draft, and digits typed there are text, not choices
    page.keyboard.press("2")
    page.wait_for_function("location.hash == '#edit'")
    written(page)
    assert page.evaluate("document.activeElement.id") == "draft", "Edit did not focus the draft"
    assert page.locator("#draft p").first.inner_text() == "Hello Ms. Alder, thank you.", "the key that chose Edit landed in the draft"
    page.keyboard.type("x1")
    page.wait_for_timeout(100)
    assert page.url.endswith("#edit"), "a digit in the draft picked a choice"
    assert "x1" in page.locator("#draft").inner_text(), "typing lost"
    page.locator(".choice:visible").first.click()
    page.wait_for_function("location.hash == '#sent'")
    expect(line()).to_contain_text("Sent to Ms. Alder")
    # back navigates with no click or key: the new line finishes the old one and typing stays on
    page.go_back()
    page.wait_for_timeout(60)
    page.go_back()
    page.wait_for_timeout(60)
    assert page.evaluate("document.body.classList.contains('typing')"), "typing cleared by the line before"
    # back to the bare URL: the first line types and the mouth doesn't stay on for a hidden one
    page.goto(URL)
    written(page)
    page.locator(".next:visible").click()
    page.wait_for_timeout(50)
    page.go_back()
    page.wait_for_timeout(60)
    assert "Morning" in page.locator(".dlg .line:visible span[aria-hidden]").inner_text(), "bare URL didn't retype the first line"
    browser.close()

    # Reduced motion: the authored final state, no moving parts
    browser = p.chromium.launch(channel="chrome")
    page = browser.new_context(reduced_motion="reduce").new_page()
    page.goto(URL)
    page.locator(".next").first.click()
    assert page.evaluate("document.getAnimations().filter(a => a instanceof CSSTransition && a.effect.target.matches('.portrait, .panel')).length") == 0, "reduced motion moves Vega"
    browser.close()

    # The game menu on the evidence stage: Home is current, every menu link resolves, and the keys go there, except while typing to Vega
    browser = p.chromium.launch(channel="chrome")
    for size, (w, h) in SIZES.items():
        page = browser.new_context(viewport={"width": w, "height": h}, reduced_motion="reduce").new_page()
        go(page, "pr")
        assert page.eval_on_selector_all(".menu [aria-current]", "as => as.map(a => a.dataset.dest)") == ["home"], "Home isn't the current destination"
        for href in page.eval_on_selector_all(".menu a[data-dest]", "as => as.map(a => a.href)"):
            assert Path(urlsplit(href).path).is_file(), f"menu link {href} is missing"
        if size == "mobile":
            page.locator(".menu-open").click()
            expect(page.locator(".menu a[data-dest]")).to_have_count(7)
            for a in page.locator(".menu a[data-dest]").all():
                expect(a).to_be_visible()
            page.keyboard.press("Escape")
        expect(page.locator(".menu a[data-dest=bulletin]")).to_be_visible() if size == "desktop" else expect(page.locator(".menu-open")).to_be_visible()
        go(page, "quiet")
        page.locator("#say").focus()
        page.keyboard.type("map")
        page.wait_for_timeout(200)
        assert page.url.endswith("#quiet"), "a key typed to Vega navigated"
        page.locator("#say").blur()
        page.keyboard.press("b")
        page.wait_for_url("**/bulletin.html")
        page.close()
    browser.close()
print("ok")
