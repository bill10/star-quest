// Read aloud (public/readaloud.js, ported from Agent 007's public/modules/readaloud.js, whose cases these are adapted
// from): the text a line is read as (markdown stripped, URLs as "link", Q51 as "question 51", a question's choices at
// the end), the pieces short enough for Chrome, the voice picked, and the speaker: one thing at a time, Read off by
// default, on and off remembered, a line held until the page's first tap after a reload, each line heard once.
import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  plainForSpeech, speakableText, chunkForSpeech, pickVoice, questionLead, choicesForSpeech,
  say, stop, unlock, setReadOn, readOn, needsResume, speaking, heard, markHeard, _resetReadAloud, _setWatchMs,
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
  test('cuts a long message into pieces under the default 180 characters', () => {
    const chunks = chunkForSpeech('This is a sentence that goes on for a while. '.repeat(20));
    assert.ok(chunks.length > 3);
    assert.ok(chunks.every(c => c.length <= 180));
  });
});

describe('pickVoice', () => {
  const v = (name, lang, extra = {}) => ({ name, lang, voiceURI: `uri:${name}`, ...extra });
  const voices = [v('Thomas', 'fr-FR'), v('Daniel', 'en-GB'), v('Fred', 'en-US', { default: true }), v('Ava (Premium)', 'en-US'), v('Google UK English', 'en-GB')];
  test('prefers en-US high-quality voices', () => {
    assert.equal(pickVoice(voices).name, 'Ava (Premium)');
    assert.equal(pickVoice([v('Daniel', 'en-GB'), v('Google US English', 'en-US'), v('Fred', 'en-US')]).name, 'Google US English');
  });
  test('takes the saved voice while it is installed', () => {
    assert.equal(pickVoice(voices, 'uri:Daniel').name, 'Daniel');
    assert.equal(pickVoice(voices, 'uri:gone').name, 'Ava (Premium)');
  });
  test('falls back to any voice when none is English, and null when there are none', () => {
    assert.equal(pickVoice([v('Thomas', 'fr-FR')]).name, 'Thomas');
    assert.equal(pickVoice([]), null);
  });
});

describe('the speaker', () => {
  let spoken, cancels;
  beforeEach(() => {
    spoken = []; cancels = 0;
    const data = new Map();
    globalThis.localStorage = { getItem: k => data.get(k) ?? null, setItem: (k, val) => data.set(k, String(val)), removeItem: k => data.delete(k) };
    globalThis.window = {
      SpeechSynthesisUtterance: class { constructor(text) { this.text = text; } },
      speechSynthesis: {
        speak: u => spoken.push(u),
        cancel: () => { cancels++; const was = spoken; spoken = []; was.forEach(u => u.onerror?.({ error: 'interrupted' })); },
        resume() {},
        getVoices: () => [{ name: 'Ava (Premium)', lang: 'en-US', voiceURI: 'ava' }],
      },
    };
    _resetReadAloud();
  });
  const endAll = () => spoken.at(-1).onend?.();

  test('Read is off by default, and nothing is spoken', async () => {
    assert.equal(readOn(), false);
    unlock();
    assert.equal(await say('Hello.'), false);
    assert.deepEqual(spoken, []);
  });

  test('on: it says so, remembered; a line is spoken in pieces with the best voice and resolves true at its end', async () => {
    setReadOn(true);
    assert.equal(localStorage.getItem('sq.read'), '1');
    assert.deepEqual(spoken.map(u => u.text), ['Reading Vega\'s new messages aloud.']);
    const p = say('First sentence goes here. '.repeat(15));
    assert.ok(cancels >= 1, 'the confirmation is cut off');
    assert.ok(spoken.length > 1, 'in pieces');
    assert.equal(spoken[0].voice.name, 'Ava (Premium)');
    assert.equal(speaking(), true);
    endAll();
    assert.equal(await p, true);
    assert.equal(speaking(), false);
  });

  test('a new line cuts off the one speaking: never two at once', async () => {
    setReadOn(true);
    const one = say('One.');
    const two = say('Two.');
    assert.equal(await one, false);
    assert.deepEqual(spoken.map(u => u.text), ['Two.']);
    endAll();
    assert.equal(await two, true);
  });

  test('stop() and Read off stop speech', async () => {
    setReadOn(true);
    const p = say('One.');
    stop();
    assert.equal(await p, false);
    assert.deepEqual(spoken, []);
    const q = say('Two.');
    setReadOn(false);
    assert.equal(await q, false);
    assert.equal(localStorage.getItem('sq.read'), null);
    assert.deepEqual(spoken, []);
  });

  test('a speech error drops the later pieces and resolves false', async () => {
    setReadOn(true);
    const p = say('Sentence number one is here. '.repeat(15));
    const before = cancels;
    spoken[0].onerror({ error: 'synthesis-failed' });
    assert.equal(await p, false);
    assert.equal(cancels, before + 1);
    assert.equal(speaking(), false);
  });

  test('after a reload, a line waits for the first tap on the page', async () => {
    localStorage.setItem('sq.read', '1');
    assert.equal(needsResume(), false, 'nothing waits yet');
    const p = say('First.');
    assert.deepEqual(spoken, []);
    assert.equal(needsResume(), true);
    unlock();
    assert.deepEqual(spoken.map(u => u.text), ['First.']);
    assert.equal(needsResume(), false);
    endAll();
    assert.equal(await p, true);
  });

  test('heard lines are remembered, the newest 50', () => {
    assert.equal(heard('m1'), false);
    markHeard('m1');
    assert.equal(heard('m1'), true);
    for (let i = 0; i < 60; i++) markHeard(`x${i}`);
    assert.equal(heard('m1'), false);
    assert.equal(heard('x59'), true);
    localStorage.setItem('sq.read.heard', 'not json');
    assert.equal(heard('x59'), false);
  });

  test('a line waiting for a tap is replaced by the newest, not dropped; heard only once spoken', async () => {
    localStorage.setItem('sq.read', '1');
    const a = say('Old.', 'm1');
    const b = say('New.', 'm2');
    assert.equal(await a, false);
    assert.equal(needsResume(), true, 'still Resume');
    assert.equal(heard('m2'), false, 'not heard while it waits');
    unlock();
    assert.deepEqual(spoken.map(u => u.text), ['New.']);
    assert.equal(heard('m2'), true);
    assert.equal(heard('m1'), false);
    endAll();
    assert.equal(await b, true);
  });

  test('stale speech left in the browser is cancelled before a line is spoken', async () => {
    setReadOn(true);
    endAll();
    const before = cancels;
    window.speechSynthesis.speaking = true; // Chrome stuck: busy with nothing of ours
    const p = say('Hello.');
    assert.equal(cancels, before + 1);
    assert.deepEqual(spoken.map(u => u.text), ['Hello.']);
    endAll();
    assert.equal(await p, true);
  });

  test('watchdog: speech that never starts is cancelled and tried once more, then given up with a warning', async () => {
    _setWatchMs(20);
    setReadOn(true);
    const warn = console.warn; const warned = [];
    console.warn = (...a) => warned.push(a.join(' '));
    try {
      const all = [], orig = window.speechSynthesis.speak;
      window.speechSynthesis.speak = u => { all.push(u.text); orig(u); };
      const p = say('Stuck line.');
      await new Promise(r => setTimeout(r, 80));
      assert.deepEqual(all, ['Stuck line.', 'Stuck line.'], 'spoken, then once more');
      assert.equal(await p, false);
      assert.ok(warned.some(w => /never started/.test(w)), JSON.stringify(warned));
    } finally { console.warn = warn; }
  });

  test('watchdog: a retry that starts is spoken; onstart stops the watchdog', async () => {
    _setWatchMs(20);
    setReadOn(true);
    const p = say('Slow start.');
    await new Promise(r => setTimeout(r, 30)); // first try never started: cancelled, spoken again
    assert.deepEqual(spoken.map(u => u.text), ['Slow start.']);
    spoken[0].onstart();
    await new Promise(r => setTimeout(r, 50));
    assert.equal(speaking(), true, 'started, so left alone');
    endAll();
    assert.equal(await p, true);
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

// The server's voice: window.fetch answers POST /api/voice/speak with a tiny blob, and window.Audio is one fake element
// whose play() the test resolves or refuses and whose end it fires. No server, no sound.
describe('the speaker, with Kokoro on the server', () => {
  let fetched, audios, spoken, answer, playResult;
  const STATE = { tts: 'kokoro', ttsVoices: [{ id: 'af_heart', name: 'Heart' }, { id: 'bf_emma', name: 'Emma' }], ttsDefault: 'af_heart' };
  const tick = () => new Promise(r => setTimeout(r, 0));
  const settle = async () => { for (let i = 0; i < 6; i++) await tick(); };
  const el = () => audios[0];
  const LONG = `Hello there. ${'This is a sentence that is long enough to need a few pieces when spoken. '.repeat(5)}`;
  beforeEach(() => {
    fetched = []; audios = []; spoken = []; answer = () => ({ ok: true, blob: async () => new Blob(['RIFF']) }); playResult = () => Promise.resolve();
    const data = new Map();
    globalThis.localStorage = { getItem: k => data.get(k) ?? null, setItem: (k, val) => data.set(k, String(val)), removeItem: k => data.delete(k) };
    globalThis.window = {
      fetch: async (url, opts) => { fetched.push({ url, headers: opts.headers, ...JSON.parse(opts.body) }); return answer(); },
      Audio: class { constructor() { audios.push(this); this.played = []; this.paused = 0; } play() { this.played.push(this.src); return playResult(); } pause() { this.paused++; } },
      SpeechSynthesisUtterance: class { constructor(text) { this.text = text; } },
      speechSynthesis: { speak: u => spoken.push(u), cancel() {}, resume() {}, getVoices: () => [] },
    };
    _resetReadAloud();
    useServer(STATE);
  });

  test('the speed (1.2 by default, or the saved one) goes with each piece and sets the browser utterance\'s rate', async () => {
    assert.equal(chosenSpeed(), 1.2);
    setReadOn(true);
    await settle();
    el().onended();
    await settle();
    fetched.length = 0;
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
    saveSpeed(1.3);
    answer = () => ({ ok: false, status: 503, json: async () => ({ noTts: true }) });
    stop();
    say('Said by the browser.', 's3');
    await settle();
    assert.equal(spoken.at(-1).rate, 1.3, 'the browser fallback takes the rate');
  });

  test('each piece fetched with the voice and played in turn, the next fetched while one plays; true at the end', async () => {
    saveServerVoice('bf_emma');
    setReadOn(true);
    await settle();
    el().onended(); // the confirmation, said by Kokoro too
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
    for (let i = 1; i < pieces.length; i++) { el().onended(); await settle(); }
    assert.deepEqual(fetched.map(f => f.text), pieces);
    el().onended();
    assert.equal(await p, true);
    assert.equal(speaking(), false);
    assert.deepEqual(spoken, [], 'the browser\'s voice never used');
    assert.equal(audios.length, 1);
  });

  test('stop() mid-line pauses it, resolves false, and fetches nothing more', async () => {
    setReadOn(true);
    await settle();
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
  });

  test('a piece the server can\'t say: the browser\'s voice says the rest; noTts forgets the server', async () => {
    const warn = console.warn; console.warn = () => {};
    try {
      setReadOn(true);
      await settle();
      el().onended();
      await settle();
      answer = () => ({ ok: false, status: 500, json: async () => ({ error: 'Couldn\'t say that.' }) });
      const p = say('One sentence here. Two sentence here.');
      await settle();
      assert.deepEqual(spoken.map(u => u.text), ['One sentence here. Two sentence here.']);
      spoken.at(-1).onend();
      assert.equal(await p, true);
      assert.ok(serverVoices(), 'a passing failure keeps the server');

      answer = () => ({ ok: false, status: 503, json: async () => ({ error: 'No Kokoro voice model yet', noTts: true }) });
      say('Again.');
      await settle();
      assert.equal(serverVoices(), null, 'not set up there any more: the browser\'s voice from now on');
      fetched.length = 0;
      say('Then.');
      await settle();
      assert.equal(fetched.length, 0);
    } finally { console.warn = warn; }
  });

  test('a play the browser refuses (no tap yet) waits for one: Resume, then the same piece', async () => {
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
    el().onended();
    assert.equal(await p, true);
  });

  test('the voice: the saved one if the server has it, else af_heart; a sample with any voice, Read on or off', async () => {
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
  });

  test('no speechSynthesis: Kokoro alone is enough to read', () => {
    delete window.speechSynthesis;
    assert.equal(readAloudSupported(), true);
    useServer({ tts: null });
    assert.equal(readAloudSupported(), false);
  });
});
