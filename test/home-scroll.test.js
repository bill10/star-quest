// Home: a sent message scrolls the conversation up, one exchange at a time: headless Chrome (test/chrome.js), the real server
// and the scripted Vega, on a desktop window and at an iPhone-size viewport, with motion and with reduced motion.
// protects: "after I hit send, the message should move up but below the current VEGA message and push VEGA message up, then
//   both move up and the old VEGA message fade away, and the new VEGA message fade in, kind of like scroll the messages up" (user 11/23)
// cause: a send lifted Vega's whole box away and set your box over the empty plate, so Vega's words vanished and yours stood
//   where they had been; when the reply came your box faded too, and nothing read as a conversation moving up
// fails_when: right after Send, Vega's box from before isn't on top of the stack (an older plate, .prior) with your box in under it,
//   pushed up from where it stood; with the first status (On it…, not the reply: the user's correction, 11/23) the older plate
//   doesn't go, or your box doesn't stand over the box with the status; once the reply is in, your box goes or doesn't stand over
//   it; or a page reloaded while Vega works, or on the reply, looks different from what the motion left (the stack's boxes, their
//   words, their places and the box's height). Reduced motion leaves the same boxes, nothing moving
// seam=public/home.js: raise(), rise(), openBox(), grow(), headFor() and the send in you()
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { startServer } from '../server/index.js';
import { fakeBillion, NO_SKILLS, SEED } from './demo.js';
import { CHROME, chrome } from './chrome.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const LINE = 'document.querySelector(".line").textContent';
const TYPING = 'document.body.classList.contains("typing")';
const SEND = t => `(() => { const i = document.querySelector("#say"); i.value = ${JSON.stringify(t)}; i.dispatchEvent(new Event("input")); i.closest("form").requestSubmit(); })()`;
const REPLIED = t => `!document.querySelector(".line").matches(".status") && ${LINE}.includes(${JSON.stringify(`About “${t}”`)})`;
// The stack over the box, top to bottom (boxes on their way out left aside), and the box under it, as the screen has them. lay: where
// each box's layout puts it in the stack (offsets: what it moves to, whatever it is doing on the way). moving: what moves in Vega's
// box and the stack (a transform or a height; colours and opacity may cross-fade with reduced motion)
const STACK = `(() => {
  const r = e => { const b = e.getBoundingClientRect(); return { top: Math.round(b.top), bottom: Math.round(b.bottom), left: Math.round(b.left), right: Math.round(b.right) }; };
  const boxes = [...document.querySelectorAll('.yours > :not(.leaving)')].map(e => ({ kind: e.classList.contains('prior') ? 'prior' : 'you', text: e.textContent.replace(/\\s+/g, ' ').trim(), ...r(e), lay: [e.offsetTop, e.offsetTop + e.offsetHeight] }));
  const plate = document.querySelector('.plate'), say = plate.querySelector('.say');
  const moves = a => a.playState === 'running' && a.effect?.getTiming().iterations !== Infinity && a.effect?.target?.closest?.('.dlg') && a.effect.getKeyframes().some(k => 'translate' in k || 'transform' in k || 'height' in k);
  return { boxes, plateTop: Math.round(plate.getBoundingClientRect().top), sayHeight: Math.round(say.getBoundingClientRect().height), status: document.querySelector('.line').matches('.status'), moving: document.getAnimations().filter(moves).length };
})()`;
const WORKING = `document.querySelector('.room').classList.contains('busy')`;

for (const [view, size] of [['desktop', { width: 1280, height: 800 }], ['phone', { width: 402, height: 874, mobile: true }]]) {
  test(`on a ${view}, a send scrolls the conversation up: Vega's words over yours while it works, yours over the reply after, as a reload has them; reduced motion the same`, { skip: !CHROME && 'no Chrome to drive' }, async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sq-scroll-'));
    writeFileSync(join(dir, 'chat.json'), JSON.stringify(SEED));
    const step = process.env.FAKE_STEP_MS;
    process.env.FAKE_STEP_MS = '900';
    const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 } });
    if (step === undefined) delete process.env.FAKE_STEP_MS; else process.env.FAKE_STEP_MS = step;
    const page = await chrome();
    const url = `http://127.0.0.1:${app.port}/`;
    const settled = async () => { await page.evaluate('finishLine?.()'); await page.until(`!${TYPING}`, 10000); await page.until(`${STACK}.moving === 0`, 5000); await sleep(150); return page.evaluate(STACK); };
    const fresh = async () => { await page.open(url, { cookie: app.cookie, ...size }); await page.until(`${LINE}.length > 0`, 20000); return settled(); };
    try {
      if (size.mobile) await page.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
      for (const motion of ['no-preference', 'reduce']) {
        await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: motion }] });
        await fresh();
        const before = await page.evaluate(LINE);
        const said = motion === 'reduce' ? 'and once more, without the motion' : 'check on the dark mode quest';
        // Right after Send: Vega's box from before on top, pushed up; yours in under it
        const sent = await page.evaluate(`(async () => { ${SEND(said)}; await new Promise(r => setTimeout(r, 150)); return ${STACK}; })()`);
        if (motion === 'no-preference') {
          assert.deepEqual(sent.boxes.map(b => b.kind), ['prior', 'you'], `right after Send, Vega's box from before over yours: ${JSON.stringify(sent.boxes)}`);
          const [prior, mine] = sent.boxes;
          assert.ok(prior.text.includes(before.replace(/\s+/g, ' ').trim().slice(-30)), `the older plate is Vega's box as it stood: "${prior.text}"`);
          assert.ok(mine.text.includes(said), 'your box holds what you sent');
          assert.ok(mine.lay[0] >= prior.lay[1], `your box goes in below Vega's: ${mine.lay[0]} < ${prior.lay[1]}`);
          assert.ok(sent.moving > 0, 'and they move there');
        } else assert.equal(sent.moving, 0, 'reduced motion: nothing moves on Send');
        // The first status: the older plate is gone, your box over Vega's box with the status (not waiting for the reply)
        await page.until(`${STACK}.status && ${WORKING}`, 5000);
        const working = await settled();
        assert.ok(working.status, `still working: the status in the box (${motion})`);
        assert.deepEqual(working.boxes.map(b => b.kind), ['you'], `with the first status, only your box is over Vega's (${motion}): ${JSON.stringify(working.boxes)}`);
        assert.ok(working.boxes[0].text.includes(said), `your box holds what you sent (${motion})`);
        assert.ok(working.boxes[0].bottom <= working.plateTop, `and stands over Vega's box with the status (${motion})`);
        // A reload while Vega works shows the same
        const reloadedWorking = await fresh();
        // (its status may be a later step by then, a longer line that wraps on a phone: the boxes are compared, not the box's height)
        const stack = st => st.boxes.map(({ kind, text, left, right, lay }) => ({ kind, text, left, right, lay, over: st.boxes.at(-1).bottom <= st.plateTop }));
        if (reloadedWorking.status) assert.deepEqual(stack(reloadedWorking), stack(working), `the page reloaded while Vega works has the same boxes (${motion})`);
        // The reply: Vega's words from before are gone, yours stand over the reply
        await page.until(REPLIED(said), 30000);
        if (motion === 'reduce') assert.equal((await page.evaluate(STACK)).moving, 0, 'reduced motion: nothing moves when the reply comes');
        const replied = await settled();
        assert.deepEqual(replied.boxes.map(b => b.kind), ['you'], `after the reply, only your box is over Vega's (${motion}): ${JSON.stringify(replied.boxes)}`);
        assert.ok(replied.boxes[0].text.includes(said), `your box over the reply is what you sent (${motion})`);
        assert.ok(replied.boxes[0].bottom <= replied.plateTop, `it stands over the reply (${motion})`);
        // A reload on that reply shows what the motion left
        const reloaded = await fresh();
        assert.deepEqual(reloaded, replied, `the page reloaded on the reply looks as the motion left it (${motion})`);
      }
    } finally { await page.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); }
  });
}
