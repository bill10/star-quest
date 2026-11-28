"""Plays both flows end to end, asserts the beats, and captures the PR screenshots.
Run from anywhere: python3 docs/mocks/screenshots/flows_check.py
Needs Python Playwright and Chrome. Overwrites the flow-*.png files here and the archived screens' png files in ../archive/screenshots (timers differ each run).
The full run skips the waits the way a viewer can; pacing() sits through them once, in real time."""
import re
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect

HERE = Path(__file__).parent
BASE = (HERE.parent / "flow.html").as_uri()
SIZES = {"desktop": (1440, 900), "mobile": (390, 844)}
STATIC = ["main", "working", "briefing"]
STATUS = ".line.status"
# Every status line the page shows (the box's status, the queue's count), collected as it plays
VOICE = """window.__voice = new Set();
addEventListener('DOMContentLoaded', () => new MutationObserver(() => document.querySelectorAll('.line.status, .queue .waiting')
  .forEach(e => e.textContent && __voice.add(e.textContent))).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true }));"""
WAIT = "I'll read this when I look up"  # the input while Vega works, first person like the queue line
THIRD = re.compile(r"\bBillion\b|\b(he|she|it|they) (is|was|has)\b", re.I)
# A frame-by-frame record of the send, taken in the page: Vega's box that leaves, your box, the real box under them, and the input
RECORD = """() => { window.__tl = []; const t0 = performance.now();
  const r = e => { const b = e.getBoundingClientRect(); return { x: b.left, y: b.top, h: b.height, op: +getComputedStyle(e).opacity }; };
  const rec = () => {
    const g = document.querySelector('.plate.gone'), y = document.querySelector('.yours .you'), p = document.querySelector('.plate:not(.gone)'), i = document.getElementById('say');
    __tl.push({ t: performance.now() - t0,
      ghost: g && { ...r(g), tag: !!g.querySelector('.tag'), tools: !!g.querySelector('.tools'), text: g.textContent.trim().length },
      you: y && { ...r(y), leaving: y.classList.contains('leaving') },
      input: { ...r(i), value: i.value.length },
      away: p.classList.contains('away'), say: +getComputedStyle(p.querySelector('.say')).opacity, top: p.getBoundingClientRect().top, frame: getComputedStyle(p).borderTopColor,
      status: p.querySelector('.line.status')?.textContent ?? null, words: p.querySelector('.line').textContent.length });
    if (performance.now() - t0 < 4500) requestAnimationFrame(rec); else __tl.done = true;
  };
  requestAnimationFrame(rec); }"""
# 8 long notes, sent while Vega works
LONG = [f"{i}. While you're in there, check the password reset page for the same expired session problem; people have mentioned it a couple of times this week" + " and it would be good to know before Friday" * (i % 2) for i in range(1, 9)]


def typed(page):
    """Finish the typed line, the way a player's click does."""
    page.wait_for_timeout(120)
    page.keyboard.press("Shift")
    expect(page.locator("body")).not_to_have_class("typing speaking")


def skip(page, until, timeout=15000):
    """Skip waits with a key until the locator shows."""
    page.wait_for_timeout(50)
    for _ in range(timeout // 150):
        if until.count() and until.first.is_visible():
            return
        page.keyboard.press("x")
        page.wait_for_timeout(150)
    expect(until).to_be_visible(timeout=1)


def no_sideways(page):
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), "horizontal scroll"


def same_stage(page):
    """Bulletin is the evidence stage: Vega's plate sits where it does on evidence.html#pr (left, width, bottom; the height is the line's),
    the whole box matches #long's paragraph box, and Vega stands where #pr puts it on a desktop."""
    name = f"briefing {page.viewport_size['width']}"
    plate, me = box(page, ".plate"), box(page, ".portrait")
    ev = page.context.new_page()
    try:
        for beat, keys in (("pr", ("x", "width", "bottom")), ("long", ("x", "y", "width", "height"))):
            ev.goto((HERE.parent / "evidence.html").as_uri() + "#" + beat)
            ev.wait_for_timeout(700)
            theirs = box(ev, ".plate:visible")
            for b in (plate, theirs):
                b["bottom"] = b["y"] + b["height"]
            for k in keys:
                assert abs(plate[k] - theirs[k]) <= 4, f"{name}: plate {k} {plate[k]:.0f}, evidence #{beat} {theirs[k]:.0f}"
            if beat == "pr" and page.viewport_size["width"] > 760:
                them = box(ev, ".portrait")
                for k in ("x", "y", "height"):
                    assert abs(me[k] - them[k]) <= 4, f"{name}: Vega {k} {me[k]:.0f}, evidence #pr {them[k]:.0f}"
    finally:
        ev.close()


def no_turn_label(page):
    assert "turn" not in page.locator(".dlg").inner_text().lower(), "turn label"


def box(page, sel):
    return page.locator(sel).first.bounding_box()


def lines(page, sel):
    return page.evaluate("s => { const e = document.querySelector(s); return e.offsetHeight / parseFloat(getComputedStyle(e).lineHeight) }", sel)


def grows(page, cap):
    """The input starts at one line, grows with the text, and stops at its cap, then scrolls."""
    one = page.evaluate("() => { const t = document.getElementById('say'); return t.clientHeight / parseFloat(getComputedStyle(t).lineHeight) }")
    assert one < 2, f"the empty input is {one:.1f} lines tall"
    page.fill("#say", "a\nb\nc")
    three = page.evaluate("() => { const t = document.getElementById('say'); return t.clientHeight / parseFloat(getComputedStyle(t).lineHeight) }")
    assert 2.5 < three < 4, f"three lines show as {three:.1f}"
    page.fill("#say", "\n".join(str(i) for i in range(12)))
    g = page.evaluate("() => { const t = document.getElementById('say'), lh = parseFloat(getComputedStyle(t).lineHeight); return { lines: t.clientHeight / lh, scrolls: t.scrollHeight > t.clientHeight } }")
    assert cap - .6 <= g["lines"] <= cap + 1 and g["scrolls"], f"the input doesn't stop at {cap} lines: {g}"
    page.fill("#say", "")


def cued(page):
    """While a scrolling line has more below, the hint shows and the line fades at its foot; at the end of the message both go."""
    page.wait_for_timeout(100)  # the line finished a task ago: let the box catch up
    st = page.evaluate("() => { const l = document.querySelector('.line'); return { more: l.scrollHeight - l.scrollTop - l.clientHeight > 2, fade: l.classList.contains('below') } }")
    if st["more"]:
        expect(page.locator(".next")).to_be_visible()
        assert st["fade"], "no fade while more is below"
    return st["more"]


def no_skip_hint(page):
    assert "to skip" not in page.locator(".dlg").inner_text(), "a skip hint in Vega's box"


def one_status(page):
    """One status, in one place: Vega's box says what it is doing, and no caption strip says it again over the paper."""
    expect(page.locator(STATUS)).to_be_visible()
    expect(page.locator(".caption, .captions")).to_have_count(0)
    expect(page.locator("#say")).to_have_attribute("placeholder", WAIT)


def queued_by_input(page):
    """The queue sits just above the input, flush right with the box over the Send column (full width on a phone), never over Vega's line."""
    q, t, s, b = box(page, ".queue"), box(page, "#say"), box(page, ".say"), box(page, ".reply .send")
    assert abs((q["x"] + q["width"]) - (b["x"] + b["width"])) <= 2, f"queue not flush right with the box: {q} {b}"
    if page.viewport_size["width"] <= 760:
        assert abs(q["x"] - t["x"]) <= 2, f"queue not full width on a phone: {q} {t}"
    else:
        assert q["width"] <= 421, f"queue wider than 420px: {q}"
    assert 0 <= t["y"] - (q["y"] + q["height"]) <= 16, f"queue not just above the input: {q} {t}"
    assert q["y"] >= s["y"] + s["height"] - 1, "queue over Vega's box"


MSG = "Please sort out the thing with\n<b>sign in</b>"


def pinned(page, text, name):
    """Your message stays while Vega works on it: right-aligned just above Vega's box, never faded, its first lines on screen and on top, and it never pushes Vega's box or the input off screen."""
    you, p = page.locator(".yours .you:not(.leaving)"), page.locator(".yours .you:not(.leaving) p")
    expect(you).to_have_count(1)
    expect(p).to_have_text(text)
    vw, vh = page.viewport_size["width"], page.viewport_size["height"]
    y, d, i = you.bounding_box(), box(page, ".plate .say"), box(page, "#say")
    assert 0 <= y["y"] and y["y"] + y["height"] <= d["y"] + 1, f"{name}: your box isn't just above Vega's: {y} {d}"
    assert abs((y["x"] + y["width"]) - (d["x"] + d["width"])) <= 2, f"{name}: your box isn't flush right over Vega's: {y} {d}"
    assert i["y"] + i["height"] <= vh and d["y"] >= 0, f"{name}: Vega's box or the input pushed off screen"
    n = p.evaluate("e => e.clientHeight / parseFloat(getComputedStyle(e).lineHeight)")
    assert .9 <= n <= 3.1, f"{name}: your box shows {n:.1f} lines"
    assert you.evaluate("e => getComputedStyle(e).opacity") == "1", f"{name}: your box is faded"
    b = p.bounding_box()
    for fx in (.1, .5, .9):
        hit = page.evaluate("([e, x, y]) => e.contains(document.elementFromPoint(x, y))", [p.element_handle(), b["x"] + b["width"] * fx, b["y"] + min(b["height"] / 2, 10)])
        assert hit, f"{name}: something covers your box at {fx:.0%}"
    if page.locator(".papers").is_visible():  # it sits under the paper, never over it
        pp = box(page, ".papers")
        assert pp["y"] + pp["height"] <= y["y"] + 1 or pp["x"] >= y["x"] + y["width"] - 1, f"{name}: your box covers the paper: {y} {pp}"


def voiced(page):
    """No status line speaks of Vega in the third person: it is Vega's own voice, first person, present tense."""
    said = page.evaluate("[...window.__voice]")
    assert said, "no status seen"
    bad = [s for s in said if THIRD.search(s)]
    assert not bad, f"third-person status: {bad}"
    return said


def chronological(page):
    """The Log runs oldest to newest and opens scrolled to the bottom, so the newest message is in view."""
    times = page.locator("#log .entries > li > b time").all_inner_texts()
    mins = [(-1440 if t.startswith("Yesterday") else 0) + int(t[-5:-3]) * 60 + int(t[-2:]) for t in times]
    assert mins == sorted(mins), f"the Log isn't oldest first: {times}"
    below = page.locator("#log").evaluate("e => e.scrollHeight - e.scrollTop - e.clientHeight")
    assert below <= 1, f"the Log didn't open at the bottom: {below}px below"


def sent(tl, size):
    """The send is one motion. Your box is born at the input with its words as the input clears, and rises a beat behind Vega's box,
    which fades as it goes. Yours glides into the place Vega's box held, then Vega's new box fades up below it with the status. 500-700ms."""
    gone = [f for f in tl if f["ghost"]]
    assert gone, "Vega's box didn't leave"
    g0, g1 = gone[0]["ghost"], gone[-1]["ghost"]
    assert g0["tag"] and g0["tools"] and g0["text"], f"only part of the box left: {g0}"  # frame, nameplate, tools and words
    assert g0["h"] > 100, f"the box that left is {g0['h']}px tall, not the whole box"
    assert g1["y"] < g0["y"] - 15 and g1["op"] < .6, f"Vega's box didn't rise and fade: {g0} -> {g1}"
    assert all(f["frame"] == "rgba(0, 0, 0, 0)" for f in gone if f["ghost"]["op"] > .15), "the old frame stayed behind while Vega's box left"
    t0 = gone[0]["t"]
    mine = [f for f in tl if f["you"] and not f["you"]["leaving"]]
    assert mine and mine[0]["t"] - t0 < 1, f"your box wasn't born with the send: {mine[0]['t'] - t0 if mine else None}ms"
    assert all(f["input"]["value"] == 0 for f in tl if f["t"] >= t0), "your words showed in the input and in your box at once"
    y0, i0 = mine[0]["you"], mine[0]["input"]
    assert y0["y"] < i0["y"] + i0["h"] and y0["y"] + y0["h"] > i0["y"], f"your box wasn't born at the input row: {y0} {i0}"
    moved = lambda key, first: next(f["t"] for f in tl if f[key] and f["t"] >= t0 and f[key]["y"] < first["y"] - 1)
    lead = moved("you", y0) - moved("ghost", g0)
    assert 30 <= lead <= 160, f"Vega's box should lead yours by a beat, not {lead:.0f}ms"
    assert moved("ghost", g0) - t0 < 60, "a pause before anything moves"
    yl = mine[-1]["you"]
    landed = next(f["t"] for f in mine if abs(f["you"]["y"] - yl["y"]) < .5 and abs(f["you"]["x"] - yl["x"]) < .5)
    assert g0["y"] - 2 <= yl["y"] and yl["y"] + yl["h"] <= g0["y"] + g0["h"], f"your box didn't land in the place Vega's box held: {yl} in {g0}"
    shown = next(f["t"] for f in tl if f["t"] >= t0 and not f["away"])
    assert shown > moved("you", y0), "Vega's new box came before yours moved"
    settled = next(f["t"] for f in tl if f["t"] >= shown and f["say"] > .99)
    assert mine[-1]["t"] > settled and mine[-1]["you"]["y"] + mine[-1]["you"]["h"] <= next(f for f in tl if f["t"] >= settled)["top"], "Vega's new box isn't below yours"
    total = max(landed, settled) - t0
    assert 450 <= total <= 760, f"the send took {total:.0f}ms"
    fresh = [f for f in tl if f["t"] >= settled]
    assert fresh[0]["status"] == "On it…", f"the new box doesn't show the status: {fresh[0]}"
    assert all(f["status"] or f["away"] or f["words"] == 0 for f in tl if f["t"] >= t0), "Vega's old words showed again"
    assert not any(f["you"]["leaving"] for f in tl if f["you"]), "your box left while Vega was still working on it"
    assert all(f["you"] and f["you"]["op"] > .99 for f in tl if f["t"] >= landed), "your box faded while Vega works"
    print(f"  send {size}: Vega's box leads by {lead:.0f}ms, yours lands at {landed - t0:.0f}ms, the new box is in at {settled - t0:.0f}ms, total {total:.0f}ms")


def capped(page):
    """However many notes wait, the queue holds about three, or 30% of a phone's height if that is less; it scrolls inside itself with a count of the rest, and never pushes Vega's box or the input off the screen."""
    vh = page.viewport_size["height"]
    g = page.evaluate("""() => { const q = document.querySelector('.queue'), ol = q.querySelector('ol'), chip = parseFloat(getComputedStyle(q).getPropertyValue('--chip')) * parseFloat(getComputedStyle(document.documentElement).fontSize);
      const t = [...ol.querySelectorAll('.text')].map(e => e.getBoundingClientRect().height / parseFloat(getComputedStyle(e).lineHeight));
      return { q: q.offsetHeight, ol: ol.clientHeight, scrolls: ol.scrollHeight > ol.clientHeight, chip, lines: Math.max(...t), over: q.querySelector('.over').checkVisibility() && q.querySelector('.over').textContent, fade: ol.className } }""")
    cap = min(3.4 * g["chip"] + 3 * 4.8 + 8, .3 * vh)
    assert g["ol"] <= cap + 1, f"the queue is {g['ol']}px, over its cap of {cap:.0f}px"
    assert g["scrolls"], "eight notes fit, so this proves nothing"
    assert g["lines"] <= 2.1, f"a note shows {g['lines']:.1f} lines, not two"
    seen = page.evaluate("() => { const b = document.querySelector('.queue ol').getBoundingClientRect(); return [...document.querySelectorAll('.memo')].reduce((n, li) => { const r = li.getBoundingClientRect(); return n + Math.max(0, Math.min(r.bottom, b.bottom) - Math.max(r.top, b.top)) / r.height; }, 0) }")
    assert 2 <= seen <= 3.6, f"the queue shows {seen:.1f} notes, not about three"
    assert g["over"] and re.fullmatch(r"\+\d+ more", g["over"]), f"no count of the hidden notes: {g['over']}"
    assert "up" in g["fade"] or "down" in g["fade"], "no fade at the edge with more beyond it"
    for sel in ("#say", ".reply .send"):
        b = box(page, sel)
        assert 0 <= b["y"] and b["y"] + b["height"] <= vh, f"{sel} pushed off the screen: {b}"
    s = box(page, ".plate .say")
    assert s["y"] >= 0, f"Vega's box pushed off the top: {s}"


def chat(page, shot):
    size = shot.size
    page.goto(BASE + "?flow=chat")
    typed(page)
    no_turn_label(page)
    expect(page.locator(".reply")).not_to_have_class("reply wait")
    expect(page.locator(".room")).to_have_class("room flow asking")  # the listen pose
    # A paragraph, not a line: the hello runs several lines and the box has room for it
    assert lines(page, ".line") >= 3, "the hello is a sentence, not a paragraph"
    assert page.evaluate("document.querySelector('.say').scrollHeight <= document.querySelector('.say').clientHeight + 1") or size == "mobile", "the box cuts the hello off"
    hint_clear = page.evaluate("() => { const l = document.querySelector('.line').getBoundingClientRect(), s = document.querySelector('.say').getBoundingClientRect(); return l.bottom <= s.bottom - 30 }")
    assert hint_clear, "the line runs into the hint's corner"
    current(page, "home")
    expect(page.locator(".menu [data-dest=bulletin] .count")).to_be_hidden()  # nothing open on the bulletin
    shot("flow-chat-1-intro")
    page.locator("#say").focus()
    if size == "desktop":
        expect(page.locator(".next")).to_be_hidden()  # nothing more to show, so no hint
    else:  # the hello runs past the phone's box: it says so, and Enter with the input empty scrolls it a box at a time
        assert cued(page), "the phone hello fits, so this check proves nothing"
        for _ in range(6):
            top = page.evaluate("document.querySelector('.line').scrollTop")
            page.keyboard.press("Enter")
            page.wait_for_function("t => document.querySelector('.line').scrollTop > t", arg=top)
            page.wait_for_timeout(500)  # the smooth scroll lands
            if not cued(page):
                break
        assert not cued(page)
        expect(page.locator(".next")).to_be_hidden()  # read to the end, and nothing more to show
    # Empty input with nothing more to show: Enter does nothing, and adds no new line
    page.keyboard.press("Enter")
    page.wait_for_timeout(200)
    assert page.locator("#say").input_value() == ""
    expect(page.locator(".you")).to_have_count(0)
    grows(page, 6 if size == "desktop" else 4)
    # Shift+Enter is a new line; Enter sends
    page.locator("#say").type("Please sort out the thing with")
    page.keyboard.press("Shift+Enter")
    page.locator("#say").type("<b>sign in</b>")
    assert page.locator("#say").input_value() == "Please sort out the thing with\n<b>sign in</b>"
    page.evaluate(RECORD)
    page.keyboard.press("Enter")
    # The send, in order: Vega's box rises and fades a beat ahead, yours is born at the input and glides into its place, then Vega's new box fades up below it with the status; then the evidence. Yours stays until Vega replies
    frames = [HERE / f"send-{i}-{size}.png" for i in range(1, 6)]
    page.wait_for_function("!!document.querySelector('.plate.gone')", polling="raf", timeout=1000)
    page.wait_for_timeout(70)
    page.screenshot(path=frames[0])
    expect(page.locator(".you:not(.leaving)")).to_contain_text("<b>sign in</b>")  # shown, not parsed
    expect(page.locator(".plate .you")).to_have_count(0)  # separate plates
    assert page.locator("#say").input_value() == "", "the words stayed in the input"
    page.wait_for_timeout(130)
    page.screenshot(path=frames[1])
    page.wait_for_function("!document.querySelector('.plate:not(.gone)').classList.contains('away')", polling="raf", timeout=2000)
    page.wait_for_timeout(450)
    page.screenshot(path=frames[2])
    expect(page.locator(STATUS)).to_contain_text("On it")
    expect(page.locator(".you:not(.leaving)")).to_be_visible()  # yours stays to be read, above Vega's status
    page.wait_for_timeout(2400)  # where it used to leave: it stays
    page.screenshot(path=frames[3])
    pinned(page, "Please sort out the thing with\n<b>sign in</b>", f"thinking {size}")
    expect(page.locator(".papers")).to_be_hidden()  # the status comes first, the evidence after it
    page.wait_for_function("__tl.done", timeout=6000)  # the record runs out
    sent(page.evaluate("__tl"), size)
    no_skip_hint(page)  # a status has nothing to skip, and with text in the input every key types
    expect(page.locator(".next")).to_be_hidden()
    expect(page.locator(".reply")).to_have_class("reply wait")
    assert page.locator(".line.status").evaluate("e => getComputedStyle(e).fontStyle") == "italic", "the status reads like speech"
    skip(page, page.locator(".ledger li"))
    expect(page.locator(".ledger .now")).to_contain_text("Posting the quest")
    one_status(page)
    expect(page.locator(STATUS)).to_have_text("Posting the quest… (step 1 of 6)")  # a step is known, so it takes On it…'s place, in Vega's voice
    page.wait_for_timeout(700)
    page.screenshot(path=frames[4])
    pinned(page, MSG, f"posting {size}")
    assert page.locator("#count").inner_text() == "1"
    skip(page, page.locator(".ledger", has_text="Reading the login code"))
    expect(page.locator(STATUS)).to_have_text("Reading the login code… (step 3 of 6)")
    one_status(page)
    pinned(page, MSG, f"reading {size}")
    # Sent while Vega works: chips above the input, with a count; remove one with ×
    page.fill("#say", "Also check the password reset page while you're in there")
    page.keyboard.press("Enter")
    page.fill("#say", "<img src=x onerror=alert(1)> and the billing code")
    page.keyboard.press("Enter")
    expect(page.locator(".memo .text")).to_have_text(["Also check the password reset page while you're in there", "<img src=x onerror=alert(1)> and the billing code"])
    expect(page.locator(".queue img")).to_have_count(0)
    expect(page.locator(".queue .waiting")).to_have_text("2 waiting. I'll read them when I look up.")
    pinned(page, MSG, f"queued {size}")  # the queue is chips by the input; your box is still the message Vega is working on
    expect(page.locator(".yours .you")).to_have_count(1)
    queued_by_input(page)
    expect(page.locator(STATUS)).to_be_visible()  # typing doesn't skip
    page.locator("#say").blur()
    no_skip_hint(page)
    shot("flow-chat-5-working")
    page.locator(".memo").nth(1).locator(".drop").click()
    expect(page.locator(".memo")).to_have_count(1)
    expect(page.locator(".queue .waiting")).to_have_text("1 waiting. I'll read them when I look up.")
    # Eight long notes: the queue keeps to its cap and scrolls, the newest in view at its foot
    for text in LONG:
        page.fill("#say", text)
        page.keyboard.press("Enter")
    expect(page.locator(".queue .waiting")).to_have_text("9 waiting. I'll read them when I look up.")
    page.wait_for_timeout(400)
    capped(page)
    last = page.locator(".memo").last.bounding_box(); ol = box(page, ".queue ol")
    assert last["y"] + last["height"] <= ol["y"] + ol["height"] + 1, "the newest note is out of view"
    queued_by_input(page)
    # A long note opens in full with a click, that one only; the next click edits it
    page.locator(".memo").last.locator(".text").click()
    expect(page.locator(".memo.open")).to_have_count(1)
    assert page.locator(".memo.open .text").evaluate("e => e.scrollHeight <= e.clientHeight + 1"), "the opened note is still cut"
    assert page.locator("#say").input_value() == "", "opening a note edited it"
    page.locator(".memo.open .text").click()
    assert page.locator("#say").input_value() == LONG[-1], "a click on the opened note didn't edit it"
    page.fill("#say", "")
    page.locator("#say").blur()
    page.locator(".queue .over").click()  # the count scrolls toward the hidden ones
    page.wait_for_timeout(700)
    assert page.evaluate("document.querySelector('.queue ol').scrollTop") < page.evaluate("document.querySelector('.queue ol').scrollHeight - document.querySelector('.queue ol').clientHeight") - 1, "the count didn't scroll"
    page.evaluate("document.querySelector('.queue ol').scrollTop = 0")
    page.wait_for_timeout(200)
    page.locator(".memo").nth(1).locator(".drop").click()  # withdrawing one up the list keeps your place
    page.wait_for_timeout(200)
    assert page.evaluate("document.querySelector('.queue ol').scrollTop") < 2, "dropping a note jumped the list"
    while page.locator(".memo").count() > 1:  # withdrawn, back to the first note
        page.locator(".memo").last.locator(".drop").click()
    expect(page.locator(".queue .over")).to_be_hidden()
    # The Log opens as evidence: Vega steps aside, it takes the paper's place, oldest first and opened at the newest, every message in full
    x0 = box(page, ".portrait")["x"]
    page.click(".tool[aria-controls=log]")
    expect(page.locator("#log")).to_be_visible()
    assert "reading" in page.locator(".room").get_attribute("class")
    expect(page.locator(".card")).to_be_hidden()
    page.wait_for_timeout(700)
    if size == "desktop":
        assert box(page, ".portrait")["x"] < x0 - 50 or "working" in page.locator(".room").get_attribute("class"), "Vega didn't step aside"
        lb, pl = box(page, "#log"), box(page, ".plate")
        assert lb["y"] + lb["height"] <= pl["y"] + 1, "the Log runs under the plate"
    entries = page.locator("#log .entries > li")
    expect(entries.first).to_contain_text("Ship dark mode")  # yesterday at the top
    expect(entries.last).to_contain_text("Also check the password reset page")  # the newest at the bottom
    chronological(page)
    expect(page.locator("#log .entries > li", has_text="Hello. I'm Vega")).to_contain_text("anything that spends money")  # in full
    expect(page.locator("#log table tbody tr")).to_have_count(3)
    expect(page.locator("#log .entries img")).to_have_count(1)
    expect(page.locator("#log .entries > li", has_text="<b>sign in</b>")).to_have_count(1)  # text, never markup
    shot("flow-chat-6-log")
    page.keyboard.press("Escape")
    expect(page.locator("#log")).to_be_hidden()
    expect(page.locator(".card")).to_be_visible()
    for step in ("Fixing the expired session check", "Running the tests", "Opening the PR"):  # every step of the work
        skip(page, page.locator(".ledger .now", has_text=step), 40000)
        pinned(page, MSG, f"{step} {size}")
    # At a stopping point Vega answers the note, then the question; Enter with the input empty moves on. The note leaves the chips and is your pinned box while Vega answers it
    skip(page, page.locator(".queue.answering"), 40000)
    expect(page.locator(".queue .waiting")).to_have_text("Answering 1 of 1.")
    expect(page.locator(".memo.now")).to_be_hidden()
    typed(page)
    pinned(page, "Also check the password reset page while you're in there", f"answering {size}")
    expect(page.locator(".line")).to_contain_text("About your note")
    expect(page.locator(".next")).to_be_visible()
    page.wait_for_timeout(500)  # past the hint's own guard against a held key
    page.locator("#say").focus()
    for _ in range(6):  # on a phone the first presses scroll the answer, then it moves on
        cued(page)
        page.keyboard.press("Enter")
        page.wait_for_timeout(500)
        if page.locator(".queue").is_hidden():
            break
    expect(page.locator(".queue")).to_be_hidden()
    expect(page.locator(".line")).to_contain_text("Done, and it was", timeout=5000)
    expect(page.locator(".yours .you")).to_have_count(0, timeout=1500)  # Vega has replied: your box rose and faded
    typed(page)
    if size == "desktop":
        expect(page.locator(".next")).to_be_visible()  # a long question pages on desktop and scrolls on a phone
        expect(page.locator(".next .pg")).to_have_text("1/2")  # paged: text plus Enter sends and skips to the end
        page.fill("#say", "hold on, one thing first")
        page.keyboard.press("Enter")
        expect(page.locator(".next")).to_be_hidden()
        expect(page.locator(".line")).to_contain_text("Merge it?")
        expect(page.locator(".you:not(.leaving)")).to_contain_text("hold on")
    else:  # a phone scrolls the box instead of paging
        cued(page)
        sc = page.evaluate("() => { const l = document.querySelector('.line'); return [l.scrollHeight, l.clientHeight, l.className, l.textContent.length, getComputedStyle(l).height] }")
        assert sc[0] > sc[1], f"phone box neither pages nor scrolls {sc}"
        expect(page.locator(".line")).to_contain_text("Merge it?")
    expect(page.locator(".choice")).to_have_count(2, timeout=8000)
    page.keyboard.press("Space")
    page.wait_for_timeout(100)
    expect(page.locator(".choice")).to_have_count(2)
    no_sideways(page)
    page.wait_for_timeout(600)
    page.keyboard.press("1")
    expect(page.locator(".you:not(.leaving)")).to_contain_text("Merge it")
    skip(page, page.locator(".ledger .now"))
    skip(page, page.locator(".ctrl"), 30000)
    typed(page)
    expect(page.locator(".card .item input")).to_be_checked()
    assert page.locator("#count").inner_text() == "0"
    shot("flow-chat-7-end")
    words(page)
    page.click(".tool[aria-controls=log]")
    expect(page.locator("#log .entries > li").last).to_contain_text("It's live")
    chronological(page)
    page.click(".shut")
    said = voiced(page)
    for step in ("On it…", "Posting the quest… (step 1 of 6)", "Fixing the expired session check… (step 4 of 6)", "Watching the deploy… (step 2 of 2)"):
        assert step in said, f"never showed {step!r}: {said}"
    page.click(".ctrl .send")  # Replay
    expect(page.locator(".line")).to_contain_text("Hello")
    expect(page.locator(".card")).to_be_hidden()
    # The other branch reaches the same end row, picked by mouse this time; on desktop Enter pages the question
    typed(page)
    page.click(".send")
    skip(page, page.locator(".line:not(.status)"), 40000)
    typed(page)
    if size == "desktop":
        expect(page.locator(".next")).to_be_visible()
        page.wait_for_timeout(500)
        page.locator("#say").focus()
        page.keyboard.press("Enter")
        expect(page.locator(".line")).to_contain_text("Merge it?")
    skip(page, page.locator(".choice").first, 10000)
    page.wait_for_timeout(500)
    page.locator(".choice").nth(1).click()
    skip(page, page.locator(".ctrl"), 15000)
    expect(page.locator(".card .item input")).to_have_count(0)


def briefing(page, shot):
    page.goto(BASE + "?flow=briefing")
    page.wait_for_timeout(120)
    page.keyboard.press("Enter")  # finishes the line and nothing else
    expect(page.locator(".next")).to_be_visible()
    page.wait_for_timeout(500)
    expect(page.locator(".next")).to_be_visible()
    expect(page.locator(".next")).to_contain_text("Enter")
    no_turn_label(page)
    current(page, "bulletin")
    expect(page.locator(".menu [data-dest=bulletin] .count")).to_have_text("3 open")
    shot("flow-briefing-1-open")
    same_stage(page)
    page.locator("#say").focus()
    for _ in range(6):  # empty input: Enter scrolls what is below (on a phone), then shows what comes next
        cued(page)
        page.keyboard.press("Enter")
        page.wait_for_timeout(500)
        if page.locator(".choice").count():
            break
    expect(page.locator(".choice")).to_have_count(2, timeout=8000)
    page.locator(".dlg").scroll_into_view_if_needed()
    shot("flow-briefing-2-question")
    no_sideways(page)
    page.keyboard.press("1")
    expect(page.locator(".you:not(.leaving)")).to_contain_text("Merge")
    expect(page.locator(STATUS)).to_contain_text("On it", timeout=5000)
    skip(page, page.locator(".line", has_text="Merged. I"))
    typed(page)
    shot("flow-briefing-3-ack")
    skip(page, page.locator(".choice").first)
    expect(page.locator(".line")).to_contain_text("sample-app.test")
    page.wait_for_timeout(500)
    page.get_by_text("Reply in your own words").click()
    page.fill("#say", "anything at all")
    page.keyboard.press("Enter")
    expect(page.locator(".you:not(.leaving)")).to_contain_text("anything at all")
    assert page.evaluate("document.activeElement.id") != "say"  # keys skip again, phone keyboard drops
    expect(page.locator("#log .entries > li").last).to_contain_text("anything at all")
    skip(page, page.locator(".choice").first)
    expect(page.locator(".line")).to_contain_text("flaky")
    n, b = box(page, '[data-item="3"]'), box(page, "#bulletin")  # the bulletin scrolls inside its slot; the item asked about is in view
    assert b["y"] - 1 <= n["y"] and n["y"] + n["height"] <= b["y"] + b["height"] + 1, f"item 3 out of view {n} {b}"
    page.wait_for_timeout(500)
    page.get_by_text("Dismiss").click()
    skip(page, page.locator(".ctrl"))
    typed(page)
    assert page.locator("#count").inner_text() == "0"
    expect(page.locator("#quests input:checked")).to_have_count(3)
    page.evaluate("scrollTo(0, 0)")
    shot("flow-briefing-4-cleared")
    words(page)
    no_sideways(page)
    assert "On it…" in voiced(page)  # nothing more specific is known in the briefing


def send_gif(browser):
    """The send animation as a GIF for the PR, from a video of the page: the send at full speed, then the same send at a quarter speed, then the evidence."""
    import subprocess, tempfile, time
    with tempfile.TemporaryDirectory() as tmp:
        ctx = browser.new_context(viewport={"width": 1440, "height": 900}, record_video_dir=tmp, record_video_size={"width": 1440, "height": 900})
        page = ctx.new_page()
        opened = time.time()  # the video's clock starts with the page
        page.goto(BASE + "?flow=chat")
        typed(page)
        page.fill("#say", "Fix the login bug on the website. People get a blank page after their session runs out.")
        page.wait_for_timeout(900)
        t = time.time() - opened - .7  # from just before the send
        page.keyboard.press("Enter")
        page.wait_for_timeout(2600)
        page.keyboard.press("x")  # skip the thinking: the evidence lands
        page.wait_for_selector(".ledger li")
        page.wait_for_timeout(1400)
        video = page.video.path()
        ctx.close()
        # Crop to the room, and play the send once more at a quarter speed so the order reads
        crop = "crop=1120:840:160:60,scale=560:-2:flags=lanczos"
        graph = (f"[0:v]trim={t:.2f}:{t + 1.6:.2f},setpts=PTS-STARTPTS,{crop},split[a][b];"
                 f"[b]trim=0.6:1.6,setpts=4*(PTS-STARTPTS)[slow];"
                 f"[0:v]trim={t + 1.6:.2f},setpts=PTS-STARTPTS,{crop}[rest];"
                 f"[a][slow][rest]concat=n=3,fps=20,split[x][y];[x]palettegen=stats_mode=diff[p];[y][p]paletteuse=dither=bayer:bayer_scale=4")
        subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", video, "-filter_complex", graph, "-loop", "0", str(HERE / "send-animation.gif")], check=True)


def waited(page, expr):
    """Seconds until a condition holds, measured in the page."""
    return page.evaluate("""expr => new Promise(r => { const t = performance.now(); const go = () => eval(expr) ? r((performance.now() - t) / 1000) : setTimeout(go, 50); go(); })""", expr)


def pacing(browser, **opts):
    """No skipping: a real run of thinking and the first work steps."""
    page = browser.new_page(**opts)
    page.goto(BASE + "?flow=chat")
    page.wait_for_function("!document.body.classList.contains('typing')")
    page.fill("#say", "go")
    page.keyboard.press("Enter")
    expect(page.locator(STATUS)).to_be_visible()
    page.keyboard.press("Shift")  # modifiers and shortcuts don't skip
    page.keyboard.press("Control+l")
    t = waited(page, "!!document.querySelector('.ledger li')")
    assert 3.5 < t < 8.5, f"thinking took {t:.1f}s"
    # Work adds up to tens of seconds, and the steps aren't equal.
    expect(page.locator(".ledger", has_text="Reading the login code")).to_be_visible(timeout=15000)
    t = waited(page, "document.querySelector('.ledger .now')?.textContent.includes('Fixing')")
    assert 8 < t < 10, f"reading took {t:.1f}s"
    expect(page.locator(".ledger .now time")).not_to_have_text("0:00", timeout=3000)
    page.close()


def reduced(browser):
    page = browser.new_page(reduced_motion="reduce")
    page.goto(BASE + "?flow=chat")
    expect(page.locator(".line")).to_contain_text("Hello")
    assert page.locator(".ch").count() == 0, "reduced motion shows the line whole"
    page.fill("#say", "go")
    page.keyboard.press("Enter")
    # Crossfade only: every frame of the send, nothing animates but opacity (and the frame's colours), and nothing moves
    props = page.evaluate("""() => new Promise(done => { const seen = new Set(), t0 = performance.now(); const go = () => {
        document.getAnimations().forEach(a => a instanceof CSSTransition ? seen.add(a.transitionProperty) : a.effect.getKeyframes().forEach(k => Object.keys(k).forEach(p => seen.add(p))));
        performance.now() - t0 < 2600 ? requestAnimationFrame(go) : done([...seen]); }; go(); })""")
    moving = [p for p in props if p not in {"opacity", "offset", "easing", "composite", "computedOffset", "background-color", "box-shadow"} and not p.startswith("border-")]
    assert not moving, f"reduced motion moves: {moving}"
    assert "opacity" in props, "reduced motion doesn't even crossfade"
    expect(page.locator(STATUS)).to_be_visible()  # still an honest wait, nothing moving
    skip(page, page.locator(".ledger li"))
    page.goto(BASE + "?flow=briefing")
    page.fill("#say", "first")  # a typed line at Next counts as a send and lets go of the input
    page.keyboard.press("Enter")
    expect(page.locator(STATUS)).to_be_visible()
    assert page.evaluate("document.activeElement.id") != "say"
    page.goto(BASE + "?flow=briefing")
    page.wait_for_timeout(500)  # past Next's own guard
    # A double activation lands on the question the moment it appears. It must not answer item 1 or switch it to free text unread.
    page.evaluate("""async () => {
        document.querySelector('.next').click();
        await new Promise(r => setTimeout(r));
        document.querySelector('.choice').click();
        document.querySelector('.also button').click();
    }""")
    expect(page.locator(".choice")).to_have_count(2)
    expect(page.locator(".also")).to_be_visible()
    expect(page.locator(".you")).to_have_count(0)
    page.close()


def links_resolve():
    """Every local href and src on the index, the voice screen and the archived screens points at a file that exists, and at an id in it when it names one."""
    class Refs(HTMLParser):
        def handle_starttag(self, tag, attrs):
            self.ids.update(v for k, v in attrs if k == "id")
            self.refs += [v for k, v in attrs if k in ("href", "src", "action") and v]
    def parse(path):
        r = Refs(); r.ids, r.refs = set(), []
        r.feed(path.read_text())
        return r
    root = HERE.parent
    for page in [root / "index.html", *[root / f"{n}.html" for n in GAME], *sorted((root / "archive").glob("*.html"))]:
        for ref in parse(page).refs:
            u = urlsplit(ref)
            if u.scheme or u.netloc or ref == "#":
                continue
            target = (page.parent / u.path).resolve() if u.path else page
            assert target.is_file(), f"{page.relative_to(root)}: {ref} is missing"
            if u.fragment and target.suffix == ".html":
                assert u.fragment in parse(target).ids, f"{page.relative_to(root)}: {ref} has no #{u.fragment}"
    # The index: every entry its own link
    hrefs = [r for r in parse(root / "index.html").refs if r.endswith(".html") or ".html?" in r or ".html#" in r]
    assert len(hrefs) == len(set(hrefs)), f"index.html: two entries share a link: {[h for h in hrefs if hrefs.count(h) > 1]}"


# The game menu is on every game page: the six menu screens, and the three pages of the Home screen (where Home is the current destination)
SCREENS = ["bulletin", "quests", "skills", "backpack", "party", "map"]
GAME = ["flow", "evidence", "voice", *SCREENS]
DESTS = ["home", *SCREENS]
KEYS = {"b": "bulletin", "q": "quests", "k": "skills", "i": "backpack", "p": "party", "m": "map"}
LABELS = ["Home", "Bulletin", "Quests", "Skills", "Backpack", "Party", "Map"]
OLD = re.compile(r"journal|briefing", re.I)  # one word for the twice-daily briefing: Bulletin


def words(page):
    """The menu says Home, Bulletin, Quests, Skills, Backpack, Party, Map, and nothing visible (text, alt, title, aria-label, the tab's title) says Talk as a label, Journal or Briefing.
    URLs keep flow=briefing; they are not visible."""
    if page.locator(".menu").count():
        assert page.eval_on_selector_all(".menu .mn", "es => es.map(e => e.textContent)") == LABELS, "the menu's labels"
    seen = page.evaluate("""() => [document.title, document.body.textContent,
        ...[...document.querySelectorAll('[alt], [title], [aria-label]')].flatMap(e => [e.alt, e.title, e.getAttribute('aria-label')])].filter(Boolean).join(' ')""")
    old = OLD.findall(seen)
    assert not old, f"{page.url}: still says {sorted(set(old))}"
    labels = page.eval_on_selector_all(".mn, .name, h1, h2, h3, .tab, summary b", "es => es.map(e => e.textContent.trim())")
    assert "Talk" not in labels, f"{page.url}: Talk is still a label"


def board(page):
    """Quests mirrors the Agent 007 job board: a Schedules strip above, then the three columns in board order, under the board's own names; finished quests are behind one archive link, not a column."""
    heads = page.eval_on_selector_all(".columns > .col > h2", "hs => hs.map(h => h.firstChild.textContent.trim())")
    assert heads == ["To do", "In progress", "Review"], f"quest columns: {heads}"
    expect(page.locator(".columns + .archive a", has_text="Finished quests")).to_be_visible()
    order = page.evaluate("""() => { const s = document.querySelector('.schedules'), c = document.querySelector('.columns');
        return !!s && s.querySelector('h2').firstChild.textContent.trim() === 'Schedules' && !!(s.compareDocumentPosition(c) & Node.DOCUMENT_POSITION_FOLLOWING); }""")
    assert order, "Schedules is not a strip above the columns"
    tops = page.eval_on_selector_all(".columns > .col", "cs => cs.map(c => c.getBoundingClientRect().top)")
    assert tops == sorted(tops), "the columns are out of order on screen"


def terminal(page, size):
    """Party: a click anywhere on a worker's plate opens its terminal, the newest line bold at the bottom; Esc closes it and stays on Party. Enter on Vega's plate opens Vega's."""
    t = page.locator("#t-kestrel")
    page.locator("article[aria-labelledby=m-kestrel]").click(position={"x": 40, "y": 60})  # on the step, not the button
    expect(t).to_be_visible()
    expect(t).to_contain_text("kestrel/fix-login-bug")
    expect(t).to_contain_text("read-only")
    last = t.locator(".screen p").last
    assert last.evaluate("p => getComputedStyle(p).fontWeight") == "700", "the newest line is not bold"
    assert t.locator(".screen p").nth(-2).evaluate("p => getComputedStyle(p).fontWeight") == "400", "an older line is bold"
    sb, lb = t.locator(".screen").bounding_box(), last.bounding_box()
    assert sb["y"] + sb["height"] - (lb["y"] + lb["height"]) < 30, "the newest line is not at the bottom"
    assert t.locator(".screen p").count() >= 30, "the terminal shows too few lines"
    page.screenshot(path=HERE / f"party-terminal-{size}.png")
    page.keyboard.press("Escape")
    expect(t).to_be_hidden()
    page.wait_for_timeout(300)  # a navigation would have committed by now
    assert page.url.endswith("party.html"), "Esc closing the terminal also left the screen"
    page.locator("[commandfor=t-billion]").focus()
    page.keyboard.press("Enter")
    expect(page.locator("#t-billion")).to_be_visible()
    page.locator("#t-billion form button").click()
    expect(page.locator("#t-billion")).to_be_hidden()
    page.evaluate("document.activeElement.blur()")  # the roster's screenshot shows no plate selected


def current(page, dest):
    """The menu has every destination, in order, and exactly the one it should marked aria-current."""
    assert page.eval_on_selector_all(".menu a[data-dest]", "as => as.map(a => a.dataset.dest)") == DESTS, "the menu's destinations"
    assert page.eval_on_selector_all(".menu [aria-current]", "as => as.map(a => a.dataset.dest + ':' + a.getAttribute('aria-current'))") == [f"{dest}:page"], f"aria-current is not {dest}"


def menu_links():
    """Every menu link on every game page points at a page that exists, and each destination at the same page everywhere (Home stays on evidence.html's own stage)."""
    class Menu(HTMLParser):
        def handle_starttag(self, tag, attrs):
            a = dict(attrs)
            if "data-dest" in a:
                self.links[a["data-dest"]] = a["href"]
    root = HERE.parent
    for name in GAME:
        m = Menu(); m.links = {}
        m.feed((root / f"{name}.html").read_text())
        assert list(m.links) == DESTS, f"{name}.html: menu {list(m.links)}"
        for dest, href in m.links.items():
            target = urlsplit(href).path or f"{name}.html"
            assert (root / target).is_file(), f"{name}.html: {dest} goes to {href}, which is missing"
            if not (name == "evidence" and dest == "home"):
                assert href == ("flow.html?flow=chat" if dest == "home" else f"{dest}.html"), f"{name}.html: {dest} goes to {href}"


def game_menu(browser):
    """The menu on every page: the destination you are on is aria-current, its keys navigate (never while typing), Esc and H go back to Home, and on a phone it is one Menu button.
    Takes the screenshots of the six menu screens."""
    for size, (w, h) in SIZES.items():
        ctx = browser.new_context(viewport={"width": w, "height": h}, device_scale_factor=1, reduced_motion="reduce")
        page = ctx.new_page()
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        for name in SCREENS:
            page.goto((HERE.parent / f"{name}.html").as_uri())
            page.evaluate("document.fonts.ready")
            current(page, name)
            words(page)
            if name == "quests":
                board(page)
            if name == "party":
                terminal(page, size)
            no_sideways(page)
            if size == "desktop":
                expect(page.locator(".menu-open")).to_be_hidden()
                expect(page.locator(".menu a[data-dest]")).to_have_count(7)
                for a in page.locator(".menu a[data-dest]").all():
                    expect(a).to_be_visible()
                    expect(a.locator("kbd")).to_be_visible()  # the key is on the menu
            else:  # one button; it opens the whole menu over the screen, and Esc or Close puts it away
                expect(page.locator(".menu a[data-dest]").first).to_be_hidden()
                page.locator(".menu-open").click()
                for a in page.locator(".menu a[data-dest]").all():
                    expect(a).to_be_visible()
                    assert a.bounding_box()["height"] >= 44, "a menu row is under 44px"
                if name == "quests":
                    page.screenshot(path=HERE / "menu-open-mobile.png")
                page.keyboard.press("Escape")
                expect(page.locator(".menu a[data-dest]").first).to_be_hidden()
                assert page.url.endswith(f"{name}.html"), "Esc closing the menu also left the screen"
                page.locator(".menu-open").click()
                page.locator(".menu-head button").click()
                expect(page.locator(".menu a[data-dest]").first).to_be_hidden()
            page.screenshot(path=HERE / f"{name}-{size}.png", full_page=True)
        page.goto((HERE.parent / "index.html").as_uri())
        words(page)
        # Every key goes where the menu says
        for key, dest in KEYS.items():
            page.goto((HERE.parent / ("quests.html" if dest != "quests" else "map.html")).as_uri())
            page.keyboard.press(key)
            page.wait_for_url(f"**/{dest}.html")
            current(page, dest)
        page.keyboard.press("Escape")  # back to the game
        page.wait_for_url("**/flow.html?flow=chat")
        current(page, "home")
        page.goto((HERE.parent / "skills.html").as_uri())
        page.keyboard.press("h")  # H goes home too
        page.wait_for_url("**/flow.html?flow=chat")
        # Home's own pages: Home is current; the keys still go, but never while typing
        for name in ("evidence", "voice"):
            page.goto((HERE.parent / f"{name}.html").as_uri())
            current(page, "home")
            words(page)
            no_sideways(page)
        page.goto((HERE.parent / "evidence.html").as_uri() + "#compose")
        page.locator("#say").focus()
        page.keyboard.type("jump")
        page.wait_for_timeout(200)
        assert "evidence.html" in page.url and "jump" in page.locator("#say").input_value(), "a key typed in the input navigated"
        page.goto((HERE.parent / "evidence.html").as_uri())
        page.keyboard.press("Escape")  # on Home already: nothing to go back to
        page.wait_for_timeout(200)
        assert "evidence.html" in page.url
        page.keyboard.press("q")
        page.wait_for_url("**/quests.html")
        assert not errors, errors
        ctx.close()


def statics(ctx, size):
    page = ctx.new_page()
    for name in STATIC:
        page.goto((HERE.parent / "archive" / f"{name}.html").as_uri())
        page.wait_for_timeout(120)
        page.keyboard.press("Shift")
        assert "your turn" not in page.locator("body").inner_text().lower()
        assert "billion's turn" not in page.locator("body").inner_text().lower()
        page.wait_for_timeout(700)
        page.screenshot(path=HERE.parent / "archive" / "screenshots" / f"{name}-{size}.png")
        no_sideways(page)
    page.close()


links_resolve()
menu_links()
with sync_playwright() as p:
    browser = p.chromium.launch(channel="chrome")
    errors = []
    game_menu(browser)
    pacing(browser)
    reduced(browser)
    send_gif(browser)
    for name, (w, h) in SIZES.items():
        ctx = browser.new_context(viewport={"width": w, "height": h}, device_scale_factor=1)
        ctx.add_init_script(VOICE)
        page = ctx.new_page()
        page.on("pageerror", lambda e: errors.append(str(e)) if "ViewTransition" not in str(e) else None)
        shot = lambda stem: (page.wait_for_timeout(700), page.screenshot(path=HERE / f"{stem}-{name}.png"))
        shot.size = name
        chat(page, shot)
        briefing(page, shot)
        statics(ctx, name)
        ctx.close()
    browser.close()
    assert not errors, errors
print("ok")
