// Read aloud (public/readaloud.js, ported from Agent 007's public/modules/readaloud.js, whose cases these are adapted
// from): the text a line is read as (markdown stripped, URLs as "link", Q51 as "question 51", a question's choices at
// the end), Kokoro's pieces, and the speaker, which speaks with Kokoro on the server and nothing else: one thing at a
// time, Read off by default, on and off remembered, a line held until the page's first tap after a reload, each line
// heard once, a failed piece skipped (two in a row: the line given up, with a reason), and without Kokoro no Read at all,
// never the browser's speechSynthesis.
import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  plainForSpeech, speakableText, chunkForSpeech, questionLead, choicesForSpeech,
  say, stop, unlock, setReadOn, readOn, needsResume, speaking, heard, markHeard, _resetReadAloud, trouble,
  serverChunks, chosenSpeed, saveSpeed, useServer, serverVoices, chosenServerVoice, saveServerVoice, speakSample, readAloudSupported,
} from '../public/readaloud.js';

describe('plainForSpeech', () => {
  test('strips markdown emphasis, headings, bullets, quotes and inline code', () => {
    assert.equal(plainForSpeech('## Status\n- **PR 12** is _green_\n> merged `main`'), 'Status. PR 12 is green. merged main.');
  });
  test('reads URLs as "link" and markdown links as their text', () => {
    assert.equal(plainForSpeech('See https://github.com/x/y/pull/3 and [the docs](https://example.com/a).'), 'See link and the docs.');
    assert.equal(plainForSpeech('<https://a.b/c> or www.example.com'), 'link or link.');
  });
  test('expands Q-numbers and #-numbers', () => {
    assert.equal(plainForSpeech('Q51 is about #160.'), 'question 51 is about number 160.');
    assert.equal(plainForSpeech('FAQ5 stays'), 'FAQ5 stays.');
  });
  test('replaces a fenced code block instead of reading it', () => {
    assert.equal(plainForSpeech('Run this:\n```\nnpm test\n```\nthen tell me'), 'Run this: (code block). then tell me.');
  });
  test('leaves snake_case and file paths alone', () => {
    assert.equal(plainForSpeech('set my_var_name in lib/jobs.js'), 'set my_var_name in lib/jobs.js.');
  });
  test('arrows read as "to"; empty and missing text', () => {
    assert.equal(plainForSpeech('To do -> Review'), 'To do to Review.');
    assert.equal(plainForSpeech(''), '');
    assert.equal(plainForSpeech(undefined), '');
  });
});

describe('speakableText', () => {
  const q = (extra = {}) => ({ id: 'm1', from: 'billion', text: 'Ship **PR 3**?', q: { id: 'w1', n: 51, status: 'open', choices: ['Not yet', 'Done'], recommended: 'Done', ...extra } });
  test('reads a plain line as its text', () => {
    assert.equal(speakableText({ from: 'billion', text: 'All green. See https://x.y' }), 'All green. See link.');
    assert.equal(questionLead({ text: 'hi' }), '');
    assert.equal(choicesForSpeech({ text: 'hi' }), '');
  });
  test('reads an open question with its number first and its choices last', () => {
    assert.equal(speakableText(q()), 'Question 51. Ship PR 3? Choices: Not yet, Done; recommended: Done.');
    assert.equal(questionLead(q()), 'Question 51.');
    assert.equal(choicesForSpeech(q()), 'Choices: Not yet, Done; recommended: Done.');
  });
  test('leaves the choices out once the question is closed, and the recommendation when there is none', () => {
    assert.equal(speakableText(q({ status: 'answered' })), 'Question 51. Ship PR 3?');
    assert.equal(speakableText(q({ recommended: undefined })), 'Question 51. Ship PR 3? Choices: Not yet, Done.');
  });
});

describe('chunkForSpeech', () => {
  test('keeps short text in one piece and drops blank text', () => {
    assert.deepEqual(chunkForSpeech('Hello there. How are you?'), ['Hello there. How are you?']);
    assert.deepEqual(chunkForSpeech('  '), []);
  });
  test('splits on sentence ends and packs sentences up to the limit', () => {
    assert.deepEqual(chunkForSpeech('One two. Three four. Five six.', 20), ['One two. Three four.', 'Five six.']);
  });
  test('never returns a piece over the limit, splitting at commas, then spaces, then inside a word', () => {
    const long = `${'word, '.repeat(30)}${'x'.repeat(50)} end.`;
    const chunks = chunkForSpeech(long, 40);
    assert.ok(chunks.every(c => c.length <= 40));
    assert.equal(chunks.join(' ').replace(/\s+/g, ''), long.replace(/\s+/g, ''));
  });
  test('cuts a long message into pieces under the default 250 characters (Kokoro\'s)', () => {
    const chunks = chunkForSpeech('This is a sentence that goes on for a while. '.repeat(20));
    assert.ok(chunks.length > 3);
    assert.ok(chunks.every(c => c.length <= 250));
  });
});

describe('serverChunks (Kokoro\'s pieces)', () => {
  test('a short first piece, so the voice starts quickly, then longer ones; nothing lost', () => {
    const text = `Okay. ${'This sentence is a fairly ordinary one, with a clause or two in it. '.repeat(8)}`;
    const c = serverChunks(text);
    assert.ok(c[0].length <= 80, c[0]);
    assert.ok(c.slice(1).every(x => x.length <= 250));
    assert.ok(c.length >= 3);
    assert.equal(c.join(' '), text.replace(/\s+/g, ' ').trim());
    assert.deepEqual(serverChunks('Hi.'), ['Hi.']);
    assert.deepEqual(serverChunks('  '), []);
  });
});

// The speaker: window.fetch answers POST /api/voice/speak with a tiny blob, and window.Audio is one fake element whose
// play() the test resolves or refuses and whose end it fires. A speechSynthesis is on the page only to prove it is never
// used. No server, no sound.
describe('the speaker (Kokoro on the server)', () => {
  let fetched, audios, spoken, answer, playResult, warned, warn;
  const STATE = { tts: 'kokoro', ttsVoices: [{ id: 'af_heart', name: 'Heart' }, { id: 'bf_emma', name: 'Emma' }], ttsDefault: 'af_heart' };
  const tick = () => new Promise(r => setTimeout(r, 0));
  const settle = async () => { for (let i = 0; i < 8; i++) await tick(); };
  const el = () => audios[0];
  const LONG = `Hello there. ${'This is a sentence that is long enough to need a few pieces when spoken. '.repeat(5)}`;
  // Read on, its confirmation said and over
  const on = async () => { setReadOn(true); await settle(); el().onended(); await settle(); fetched.length = 0; };
  // Each piece played to its end, until the line resolves
  const playOut = async p => { let done = false; p.then(() => { done = true; }); for (let i = 0; i < 20 && !done; i++) { el().onended?.(); await settle(); } return p; };
  beforeEach(() => {
    fetched = []; audios = []; spoken = []; warned = [];
    answer = () => ({ ok: true, blob: async () => new Blob(['RIFF']) }); playResult = () => Promise.resolve();
    const data = new Map();
    globalThis.localStorage = { getItem: k => data.get(k) ?? null, setItem: (k, val) => data.set(k, String(val)), removeItem: k => data.delete(k) };
    globalThis.window = {
      fetch: async (url, opts) => { fetched.push({ url, headers: opts.headers, ...JSON.parse(opts.body) }); return answer(fetched.length); },
      Audio: class { constructor() { audios.push(this); this.played = []; this.paused = 0; } play() { this.played.push(this.src); return playResult(); } pause() { this.paused++; } },
      SpeechSynthesisUtterance: class { constructor(text) { this.text = text; } },
      speechSynthesis: { speak: u => spoken.push(u), cancel() {}, resume() {}, getVoices: () => [{ name: 'Ava', lang: 'en-US', voiceURI: 'ava' }] },
    };
    warn = console.warn; console.warn = (...a) => warned.push(a.join(' '));
    _resetReadAloud();
    useServer(STATE);
  });
  const restore = () => { console.warn = warn; };

  test('Read is off by default, and nothing is spoken', async () => {
    try {
      assert.equal(readOn(), false);
      unlock();
      assert.equal(await say('Hello.'), false);
      await settle();
      assert.deepEqual(fetched.filter(f => f.text === 'Hello.'), []);
    } finally { restore(); }
  });

  test('without Kokoro there is no Read: not supported, never on, nothing fetched, never the browser\'s voice', async () => {
    try {
      useServer({ tts: null, ttsMissing: 'No Kokoro voice model yet' });
      assert.equal(readAloudSupported(), false);
      localStorage.setItem('sq.read', '1'); // left on in this browser from before
      assert.equal(readOn(), false, 'a saved Read means nothing without Kokoro');
      setReadOn(true);
      unlock();
      assert.equal(await say('Hello.'), false);
      assert.equal(needsResume(), false);
      let ended = null;
      speakSample('Sample.', 'af_heart', ok => { ended = ok; });
      await settle();
      assert.equal(ended, false, 'no sample either');
      assert.deepEqual(fetched, []);
      assert.deepEqual(spoken, [], 'never speechSynthesis');
      useServer(STATE);
      assert.equal(readAloudSupported(), true, 'Kokoro alone is enough');
    } finally { restore(); }
  });

  test('the speed (1.2 by default, or the saved one) goes with each piece', async () => {
    try {
      assert.equal(chosenSpeed(), 1.2);
      await on();
      say('One short line.', 's1');
      await settle();
      assert.equal(fetched[0].speed, 1.2);
      saveSpeed(1.5);
      assert.equal(chosenSpeed(), 1.5);
      stop();
      say('Another short line.', 's2');
      await settle();
      assert.equal(fetched.at(-1).speed, 1.5);
      saveSpeed(7);
      assert.equal(chosenSpeed(), 1.2, 'an unlisted value is ignored');
    } finally { restore(); }
  });

  test('on: it says so, remembered; each piece fetched with the voice and played in turn, the next fetched while one plays; true at the end', async () => {
    try {
      saveServerVoice('bf_emma');
      setReadOn(true);
      assert.equal(localStorage.getItem('sq.read'), '1');
      await settle();
      assert.equal(fetched[0].text, 'Reading Vega\'s new messages aloud.');
      el().onended();
      await settle();
      fetched.length = 0;
      const p = say(LONG, 'm9');
      assert.equal(heard('m9'), true, 'heard once handed to the voice');
      await settle();
      const pieces = serverChunks(LONG);
      assert.equal(fetched[0].url, '/api/voice/speak');
      assert.equal(fetched[0].headers['X-Star-Quest-Voice'], '1');
      assert.deepEqual(fetched.map(f => [f.text, f.voice]), [[pieces[0], 'bf_emma'], [pieces[1], 'bf_emma']], 'the second fetched while the first plays');
      assert.match(el().played[0], /^data:audio\/wav/, 'turning Read on (a tap) plays silence, which unlocks the element');
      assert.equal(el().played.filter(src => src.startsWith('blob:')).length, 2, 'one element: the confirmation, then the first piece');
      assert.equal(speaking(), true);
      assert.equal(await playOut(p), true);
      assert.deepEqual(fetched.map(f => f.text), pieces);
      assert.equal(speaking(), false);
      assert.deepEqual(spoken, [], 'the browser\'s voice never used');
      assert.equal(audios.length, 1);
    } finally { restore(); }
  });

  test('a new line cuts off the one speaking: never two at once', async () => {
    try {
      await on();
      const one = say('One.');
      await settle();
      const two = say('Two.');
      assert.equal(await one, false);
      await settle();
      assert.deepEqual(fetched.map(f => f.text), ['One.', 'Two.']);
      assert.equal(await playOut(two), true);
    } finally { restore(); }
  });

  test('stop() and Read off stop speech: paused, false, nothing more fetched', async () => {
    try {
      await on();
      const p = say(LONG);
      await settle();
      const n = fetched.length, paused = el().paused;
      stop();
      assert.equal(await p, false);
      assert.ok(el().paused > paused);
      el().onended?.();
      await settle();
      assert.equal(fetched.length, n);
      assert.equal(speaking(), false);
      const q = say('Two.');
      setReadOn(false);
      assert.equal(await q, false);
      assert.equal(localStorage.getItem('sq.read'), null);
    } finally { restore(); }
  });

  test('a piece the server can\'t give is skipped with one line, and the rest is read; no browser voice in its place', async () => {
    try {
      await on();
      answer = n => (n === 1 ? { ok: false, status: 500, json: async () => ({ error: 'Couldn\'t say that.' }) } : { ok: true, blob: async () => new Blob(['RIFF']) });
      const p = say(LONG);
      assert.equal(await playOut(p), true, 'the line goes on');
      assert.equal(fetched.length, serverChunks(LONG).length, 'every piece asked for');
      assert.equal(el().played.filter(src => src.startsWith('blob:')).length, serverChunks(LONG).length - 1 + 1, 'all but the lost one played (and the confirmation)');
      assert.equal(warned.filter(w => /skipped a piece/.test(w)).length, 1, 'one quiet line');
      assert.equal(trouble(), null, 'one lost piece is no trouble');
      assert.deepEqual(spoken, []);
      assert.ok(serverVoices(), 'a passing failure keeps the server');
    } finally { restore(); }
  });

  test('two pieces lost in a row: the line is given up with a reason, Read stays on; the next line that plays clears it', async () => {
    try {
      await on();
      answer = () => ({ ok: false, status: 500, json: async () => ({ error: 'Couldn\'t say that.' }) });
      const p = say(LONG);
      assert.equal(await p, false);
      assert.equal(fetched.length, 2, 'given up after two');
      assert.match(trouble(), /didn't answer/);
      assert.equal(readOn(), true, 'Read stays on');
      answer = () => ({ ok: true, blob: async () => new Blob(['RIFF']) });
      assert.equal(await playOut(say('Back again.')), true);
      assert.equal(trouble(), null);
      assert.deepEqual(spoken, []);
    } finally { restore(); }
  });

  test('a one-piece line that fails is not read: false, with the reason, never counted as read', async () => {
    try {
      await on();
      answer = () => ({ ok: false, status: 500, json: async () => ({ error: 'Couldn\'t say that.' }) });
      assert.equal(await say('Short line.'), false);
      assert.match(trouble(), /didn't answer/);
      assert.deepEqual(spoken, []);
      // A play that fails, the server fine: the reason points at the browser
      answer = () => ({ ok: true, blob: async () => new Blob(['RIFF']) });
      const p = say('Another short line.');
      await settle();
      el().onerror();
      assert.equal(await p, false);
      assert.match(trouble(), /This browser couldn't play/);
    } finally { restore(); }
  });

  test('the server saying Kokoro isn\'t set up any more ends Read here', async () => {
    try {
      await on();
      answer = () => ({ ok: false, status: 503, json: async () => ({ error: 'No Kokoro voice model yet', noTts: true }) });
      assert.equal(await say('Again.'), false);
      assert.equal(serverVoices(), null);
      assert.equal(readAloudSupported(), false);
      fetched.length = 0;
      assert.equal(await say('Then.'), false);
      assert.equal(fetched.length, 0);
      assert.deepEqual(spoken, [], 'never the browser\'s voice in its place');
    } finally { restore(); }
  });

  test('after a reload, a line waits for the first tap on the page', async () => {
    try {
      localStorage.setItem('sq.read', '1');
      assert.equal(needsResume(), false, 'nothing waits yet');
      const p = say('First.');
      await settle();
      assert.deepEqual(fetched, []);
      assert.equal(needsResume(), true);
      unlock();
      await settle();
      assert.deepEqual(fetched.map(f => f.text), ['First.']);
      assert.equal(needsResume(), false);
      assert.equal(await playOut(p), true);
    } finally { restore(); }
  });

  test('a line waiting for a tap is replaced by the newest, not dropped; heard only once spoken', async () => {
    try {
      localStorage.setItem('sq.read', '1');
      const a = say('Old.', 'm1');
      const b = say('New.', 'm2');
      assert.equal(await a, false);
      assert.equal(needsResume(), true, 'still Resume');
      assert.equal(heard('m2'), false, 'not heard while it waits');
      unlock();
      await settle();
      assert.deepEqual(fetched.map(f => f.text), ['New.']);
      assert.equal(heard('m2'), true);
      assert.equal(heard('m1'), false);
      assert.equal(await playOut(b), true);
    } finally { restore(); }
  });

  test('a play the browser refuses (no tap yet) waits for one: Resume, then the same piece', async () => {
    try {
      localStorage.setItem('sq.read', '1');
      unlock(); // a tap came, but this browser still refuses (Safari without the element unlocked)
      playResult = () => Promise.reject(Object.assign(new Error('no'), { name: 'NotAllowedError' }));
      const p = say('Waiting line.');
      await settle();
      assert.equal(needsResume(), true);
      assert.equal(speaking(), false);
      playResult = () => Promise.resolve();
      fetched.length = 0;
      unlock();
      await settle();
      assert.deepEqual(fetched.map(f => f.text), ['Waiting line.']);
      assert.equal(await playOut(p), true);
    } finally { restore(); }
  });

  test('heard lines are remembered, the newest 50', () => {
    try {
      assert.equal(heard('m1'), false);
      markHeard('m1');
      assert.equal(heard('m1'), true);
      for (let i = 0; i < 60; i++) markHeard(`x${i}`);
      assert.equal(heard('m1'), false);
      assert.equal(heard('x59'), true);
      localStorage.setItem('sq.read.heard', 'not json');
      assert.equal(heard('x59'), false);
    } finally { restore(); }
  });

  test('the voice: the saved one if the server has it, else af_heart; a sample with any voice, Read on or off', async () => {
    try {
      assert.equal(chosenServerVoice(), 'af_heart');
      saveServerVoice('bf_emma');
      assert.equal(chosenServerVoice(), 'bf_emma');
      saveServerVoice('zz_gone');
      assert.equal(chosenServerVoice(), 'af_heart');
      assert.equal(readOn(), false);
      let ended = null;
      speakSample('Sample.', 'bf_emma', ok => { ended = ok; });
      await settle();
      assert.deepEqual(fetched.map(f => [f.text, f.voice]), [['Sample.', 'bf_emma']]);
      el().onended();
      await settle();
      assert.equal(ended, true);
    } finally { restore(); }
  });
});
