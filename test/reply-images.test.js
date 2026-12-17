// A picture Vega's closing message links to, from anywhere in the user's home folder (server/turns.js imageAt,
// localFiles' images), copied into the Backpack as the bytes checked and served by /backpack/:id/:name, which checks
// them again on every request. Made-up homes and files in temp folders only; no Claude usage.
// protects: any picture in the home renders, judged by its bytes (never its name), up to 25 MB; nothing from the denied
//   places (keys, keychains, credentials, Star Quest's and Finnamon's folders, any dot-folder) or outside the home; a
//   non-image link keeps the old limits; the route needs the sign-in and re-checks what it serves
// fails_when: a text file named .png, a key, a link into a denied folder, a file outside the home or a too-big file is shown,
//   or a picture is refused for its name; the route serves a stored copy that was swapped; it serves without the cookie
// seam=sniffImage+imageDenied+imageAt+localFiles, createTurns with a real Backpack, and startServer's /backpack route
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, truncateSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { createChat, PREFIX } from '../server/chat.js';
import { createTurns, imageAt, imageDenied, localFiles, MAX_IMAGE_BYTES, sniffImage } from '../server/turns.js';
import { createBackpack } from '../server/backpack.js';
import { startServer } from '../server/index.js';
import { fakeBillion, NO_SKILLS, png } from './demo.js';

const quiet = { error() {} };
const PNG = () => png(4, 4, () => [10, 200, 30]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0]);
const GIF = Buffer.from('GIF89a\x01\x00\x01\x00\x00\x00\x00;', 'latin1');
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.from([20, 0, 0, 0]), Buffer.from('WEBPVP8 ')]);
const ftyp = (major, ...compat) => { const b = Buffer.alloc(16 + 4 * compat.length); b.writeUInt32BE(b.length, 0); b.write('ftyp', 4); b.write(major, 8); compat.forEach((c, i) => b.write(c, 16 + 4 * i)); return b; };
const SVG = Buffer.from('\uFEFF<?xml version="1.0"?>\n<!-- a dot -->\n<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "x">\n<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><circle r="2"/></svg>');

// A made-up home with a picture in Pictures, and the config dir inside it as ~/.star-quest is
function fakeHome() {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'sq-home-')));
  const configDir = join(home, '.star-quest');
  mkdirSync(join(configDir, 'billion', 'scratch'), { recursive: true });
  const at = (rel, body) => { const f = join(home, rel); mkdirSync(join(f, '..'), { recursive: true }); writeFileSync(f, body); return f; };
  return { home, configDir, at, roots: [join(configDir, 'attachments'), join(configDir, 'billion', 'scratch')], done: () => rmSync(home, { recursive: true, force: true }) };
}

// Value: protects=a picture is known by its bytes; fails_when=a format the browser shows is missed, or text, a PDF or a video passes for one; seam=sniffImage
test('pictures are known by their bytes: png, jpeg, gif, webp, avif, heic, svg; text, PDFs and video are not', () => {
  assert.equal(sniffImage(PNG()), 'image/png');
  assert.equal(sniffImage(JPEG), 'image/jpeg');
  assert.equal(sniffImage(GIF), 'image/gif');
  assert.equal(sniffImage(WEBP), 'image/webp');
  assert.equal(sniffImage(ftyp('avif', 'mif1', 'miaf')), 'image/avif');
  assert.equal(sniffImage(ftyp('mif1', 'avif')), 'image/avif', 'an AVIF under the generic HEIF brand');
  assert.equal(sniffImage(ftyp('heic', 'mif1')), 'image/heic');
  assert.equal(sniffImage(SVG), 'image/svg+xml');
  for (const [body, what] of [['hello', 'text'], ['%PDF-1.4', 'a PDF'], ['<html><svg></svg></html>', 'HTML holding an svg'], ['{"svg": 1}', 'JSON'], ['', 'empty']]) {
    assert.equal(sniffImage(Buffer.from(body)), null, what);
  }
  assert.equal(sniffImage(ftyp('isom', 'mp41')), null, 'an MP4');
  assert.equal(sniffImage(ftyp('qt  ')), null, 'a QuickTime movie');
});

// Value: protects=keys and Star Quest's own files never show as pictures; fails_when=a denied folder, a dot-folder or a path outside the home passes; seam=imageDenied
test('denied: keys, keychains, credentials, Star Quest\'s and Finnamon\'s folders, any dot-folder, anything outside the home', () => {
  const h = fakeHome();
  try {
    const o = { home: h.home, configDir: h.configDir };
    assert.equal(imageDenied(join(h.home, 'Pictures', 'cat.png'), o), false);
    assert.equal(imageDenied(join(h.home, '.hidden.png'), o), false, 'a dot-file at the top is no dot-folder');
    for (const rel of ['.ssh/id.png', '.gnupg/k.png', 'Library/Keychains/k.png', 'library/keychains/k.png', '.aws/x.png', '.config/gh/x.png', '.star-quest/chat.png', '.finnamon/x.png', '.cache/x.png', 'Pictures/.thumbs/x.png', 'a/b/.git/x.png']) {
      assert.equal(imageDenied(join(h.home, rel), o), true, rel);
    }
    assert.equal(imageDenied('/etc/x.png', o), true, 'outside the home');
    assert.equal(imageDenied(`${h.home}-other/x.png`, o), true, 'a folder whose name only starts like the home');
  } finally { h.done(); }
});

// Value: protects=the quest's cases end to end at localFiles; fails_when=any of them goes the wrong way; seam=imageAt+localFiles
test('a reply\'s picture: anywhere in the home by its bytes; never a non-image, a denied place, a link into one, outside the home or over 25 MB', () => {
  const h = fakeHome();
  const out = realpathSync(mkdtempSync(join(tmpdir(), 'sq-outside-')));
  try {
    const o = { home: h.home, configDir: h.configDir };
    const cat = h.at('Pictures/cat.png', PNG());
    const renamed = h.at('Documents/shot.txt', PNG());
    const fake = h.at('Documents/fake.png', 'not a picture');
    const notes = h.at('Documents/notes.pdf', '%PDF-1.4');
    const key = h.at('.ssh/id.png', PNG());
    const chain = h.at('Library/Keychains/k.png', PNG());
    const own = h.at('.star-quest/chat.png', PNG());
    const dotted = h.at('code/.git/x.png', PNG());
    const link = join(h.home, 'Pictures', 'link.png');
    symlinkSync(key, link);
    const outside = join(out, 'far.png');
    writeFileSync(outside, PNG());
    const big = h.at('Pictures/big.png', PNG());
    truncateSync(big, MAX_IMAGE_BYTES + 1);
    const scratch = join(h.configDir, 'billion', 'scratch', 'chart.png');
    writeFileSync(scratch, PNG());
    const svg = h.at('Pictures/dot.svg', SVG);

    assert.equal(imageAt(cat, { ...o, roots: h.roots })?.type, 'image/png');
    assert.equal(imageAt(renamed, { ...o, roots: h.roots })?.type, 'image/png', 'named .txt, a PNG by its bytes');
    assert.equal(imageAt(svg, { ...o, roots: h.roots })?.type, 'image/svg+xml');
    assert.equal(imageAt(scratch, { ...o, roots: h.roots })?.real, scratch, 'the desk\'s scratch/ is inside the config dir, and a root');
    for (const [p, why] of [[fake, 'a text file named .png'], [notes, 'a PDF'], [key, '~/.ssh'], [chain, 'the keychains'], [own, 'Star Quest\'s own folder'], [dotted, 'a dot-folder'], [link, 'a link into ~/.ssh'], [outside, 'outside the home'], [big, 'over 25 MB'], [join(h.home, 'none.png'), 'no such file'], ['Pictures/cat.png', 'not absolute']]) {
      assert.equal(imageAt(p, { ...o, roots: h.roots }), null, why);
    }

    const r = localFiles(`Look:\n\n![cat](${cat})\n\n![shot](file://${renamed})\n\n![fake](${fake}) ![key](${key}) ![link](${link}) ![far](${outside}) ![big](${big})\n\nThe [notes](${notes}).`, h.roots, o);
    assert.deepEqual(r.images.map(i => [i.path, i.name, i.type]), [[cat, 'cat.png', 'image/png'], [renamed, 'shot.txt', 'image/png']]);
    assert.ok(r.images[0].buf.equals(PNG()), 'the bytes checked are the bytes handed over');
    assert.deepEqual(r.paths, [], 'a non-image outside the roots is no file: the old limit');
    assert.equal(r.text, `Look:\n\n![fake](${fake}) ![key](${key}) ![link](${link}) ![far](${outside}) ![big](${big})\n\nThe [notes](${notes}).`);
    // A non-image link to a picture outside the roots stays text: only ![…](…) opens the home
    assert.deepEqual(localFiles(`[cat](${cat})`, h.roots, o), { text: `[cat](${cat})`, paths: [], images: [] });
  } finally { h.done(); rmSync(out, { recursive: true, force: true }); }
});

// Value: protects=the picture reaches the Backpack as the checked bytes with the type they say; fails_when=it is copied from disk again later, or typed by its .txt name; seam=createChat+createTurns+createBackpack
test('the closing message\'s picture from the home goes to the Backpack as its bytes, typed by them', () => {
  const h = fakeHome();
  try {
    const b = { running: true, turnAt: 0, sent: [], send(text, o) { this.sent.push({ text, ...o }); return true; }, cancel: () => false };
    const backpack = createBackpack({ configDir: h.configDir });
    const chat = createChat({ configDir: h.configDir, billion: () => b, backpack });
    const turns = createTurns({ chat, configDir: h.configDir, home: h.home, roots: h.roots, log: quiet });
    chat.useTurns(turns);
    const shot = h.at('Desktop/shot.txt', PNG());
    const { id } = chat.userSays('Show me');
    b.sent.at(-1).onDeliver?.();
    turns.event({ hook_event_name: 'UserPromptSubmit', prompt: `${PREFIX} Show me`, prompt_id: 'p1' });
    turns.event({ hook_event_name: 'Stop', prompt_id: 'p1', last_assistant_message: `Here it is:\n\n![shot](${shot})` });
    const reply = chat.messages().filter(m => m.from === 'billion').at(-1);
    assert.equal(reply.replyTo, id);
    assert.equal(reply.text, 'Here it is:');
    assert.deepEqual(reply.files.map(f => [f.name, f.type]), [['shot.txt', 'image/png']]);
    const item = backpack.items().find(i => i.id === reply.files[0].id);
    assert.deepEqual([item.shown, item.sniffed], [false, true]);
  } finally { h.done(); }
});

// Value: protects=the route serves a home picture only signed in, as its sniffed type, and checks the stored copy again on every request;
//   fails_when=it serves without the cookie, by the name's type, or a copy swapped for a non-image (or a link out) after the reply;
//   seam=startServer's /backpack/:id/:name with a made-up home (userHome)
test('the Backpack route: signed in only, typed by the bytes, an SVG locked down, and every request checked again', async () => {
  const h = fakeHome();
  const app = await startServer({ skills: NO_SKILLS, configDir: h.configDir, port: 0, userHome: h.home, billion: { command: fakeBillion, idleMs: 300 } });
  try {
    const shot = h.at('Desktop/shot.txt', PNG()), dot = h.at('Pictures/dot.svg', SVG), secret = h.at('Documents/secret.txt', 'the secret');
    app.turns.event({ hook_event_name: 'UserPromptSubmit', prompt: `${PREFIX} Show me`, prompt_id: 'r1' });
    app.turns.event({ hook_event_name: 'Stop', prompt_id: 'r1', last_assistant_message: `Here:\n\n![a](${shot}) ![b](${dot})` });
    const files = app.chat.messages().filter(m => m.from === 'billion').at(-1).files;
    assert.deepEqual(files.map(f => f.name), ['shot.txt', 'dot.svg']);
    const url = f => `http://127.0.0.1:${app.port}/backpack/${f.id}/${encodeURIComponent(f.name)}`;
    const get = (f, signedIn = true) => fetch(url(f), { headers: signedIn ? { cookie: app.cookie } : {} });

    assert.equal((await get(files[0], false)).status, 401, 'the same sign-in as the rest of Home');
    const r = await get(files[0]);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('content-type'), 'image/png', 'the bytes\' type, not the .txt name\'s');
    assert.equal(r.headers.get('content-security-policy'), 'sandbox');
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.ok(Buffer.from(await r.arrayBuffer()).equals(PNG()));
    const s = await get(files[1]);
    assert.equal(s.headers.get('content-type'), 'image/svg+xml');
    assert.match(s.headers.get('content-security-policy'), /sandbox/);
    assert.match(s.headers.get('content-security-policy'), /default-src 'none'/);

    // The stored copy swapped for a non-image after the reply: refused on the next request
    const stored = join(h.configDir, 'attachments', files[0].id, files[0].name);
    writeFileSync(stored, 'not a picture any more');
    assert.equal((await get(files[0])).status, 404, 'no longer a picture');
    // Swapped for a link out of the store, to a picture: refused too
    rmSync(stored);
    symlinkSync(h.at('Pictures/other.png', PNG()), stored);
    assert.equal((await get(files[0])).status, 404, 'a link out of the store');
    // ...or a link to a file that is no picture
    rmSync(stored);
    symlinkSync(secret, stored);
    assert.equal((await get(files[0])).status, 404, 'a link to a secret');
    // Put back as it was, it serves again
    rmSync(stored);
    writeFileSync(stored, PNG());
    assert.equal((await get(files[0])).status, 200);
  } finally { await app.close(); h.done(); }
});

// Value: protects=one file linked as a picture and as a link is handed over once; fails_when=it is copied in twice; seam=localFiles
test('a picture linked twice, as a picture and as a link, is handed over once', () => {
  const h = fakeHome();
  try {
    const chart = join(h.configDir, 'billion', 'scratch', 'chart.png');
    writeFileSync(chart, PNG());
    for (const text of [`![c](${chart}) and [the file](${chart})`, `[the file](${chart}) and ![c](${chart})`]) {
      const r = localFiles(text, h.roots, { home: h.home, configDir: h.configDir });
      assert.deepEqual([r.paths, r.images.map(i => i.path)], [[], [chart]], text);
      assert.equal(r.text.includes('the file'), true);
    }
  } finally { h.done(); }
});

// Value: protects=a reply full of picture links reads no more than it can keep, and an odd name doesn't drop the reply's pictures;
//   fails_when=an 11th or repeated link is read anyway, or one unusable name makes giveImages refuse them all; seam=localFiles+createBackpack.giveImages
test('a reply\'s pictures: at most 10 read, each once; a name the store won\'t take is renamed, not the batch refused', () => {
  const h = fakeHome();
  try {
    const o = { home: h.home, configDir: h.configDir };
    const pics = Array.from({ length: 12 }, (_, i) => h.at(`Pictures/p${i}.png`, PNG()));
    const r = localFiles(pics.map(p => `![x](${p}) ![again](${p})`).join('\n'), h.roots, o);
    assert.deepEqual(r.images.map(i => i.path), pics.slice(0, 10));
    const odd = h.at('Pictures/🙂', PNG());
    const { images } = localFiles(`![a](${pics[0]}) ![b](${odd})`, h.roots, o);
    const backpack = createBackpack({ configDir: h.configDir });
    const got = backpack.giveImages(images, { from: 'Billion' });
    assert.deepEqual(got.items.map(i => [i.name, i.type]), [['p0.png', 'image/png'], ['image.png', 'image/png']]);
  } finally { h.done(); }
});
