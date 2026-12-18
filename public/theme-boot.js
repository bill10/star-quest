// The theme and the accent on the page (server/theme.js, docs/themes.md). A classic script, not a module: GET /theme.js
// is this file and then starQuestTheme.start(theme, accent), in every page's <head>, so <html> has them before the first
// paint. public/billion.js calls the same functions when Settings changes either on any device (theme-state, accent-state).
//
// The theme: --set (the room's art), --scene (Home's on a desktop, if it has one: data-scene "pad" when it marks a landing pad), --veil (the vignette's tint), --menu-veil (the even layer menu screens add over it)
// and the character's placement (--t-desk-h …, mock.css) as style on <html>, and its id on data-theme-art.
// The character: every <img> of Vega the HTML names billion.svg (billion.svg#talk …: the fragment is the pose) becomes the
// theme's pose as the parser adds it, marked data-pose so a later change finds it. A pose that is a video (webm, mp4)
// is a muted looping <video> in its place (on WebKit the .mov beside a webm, or a still: forEngine); a still with moments (short clips now and then) is a <span> holding the still and
// its clips (fillMoments). A still raster pose of a theme whose character.motion is "portrait" is marked
// data-motion, and mock.css lets it breathe; "alive" moves every pose of Home's figure, videos too, very slightly and without end (alive). Settings' thumbnails (.thumb) are drawn by Settings, each in its own theme.
// A theme with character.events reacts as a person on a video call does (reactions): it listens while you type, and plays a
// one-off clip when you send, when Vega starts and when a reply ends. The pose shown is then data-show on <html>.
// The accent: --c, --c-hi, --c-lo and --on-c as style on <html>; mock.css mixes its glows from --c. An SVG pose is asked
// for in the accent (?accent=), so the server draws its rim light in it.
(() => {
  const html = document.documentElement;
  const FRAG = { '': 'idle', '#talk': 'talk', '#work': 'work', '#listen': 'listen' };
  const SEEN = 'img[src^="billion.svg"]:not(.thumb img)';
  let theme = null, accent = null, observer = null;

  const rim = () => (accent?.tokens?.c || '#c4ccd6').slice(1);
  // A pose's URL: its file, in the accent if it is an SVG (its rim light), with its fragment
  const poseSrc = p => p.src + (p.svg ? `${p.src.includes('?') ? '&' : '?'}accent=${rim()}` : '') + p.frag;

  // WebKit: Safari on a Mac, and every browser on an iPhone or iPad (Chrome and Firefox there are WebKit too). It plays a VP9
  // webm but drops its alpha, so a transparent pose shows as a dark box round the figure; its own transparent video is the
  // HEVC-with-alpha .mov a theme ships beside the webm (server/theme.js movBeside, docs/themes.md). Asked of the engine, not
  // left to <source> order or canPlayType: Safari says it plays webm, and Chrome on a Mac may say hvc1 and lose the alpha.
  // Apple's vendor string (every iOS browser has it), Safari's GestureEvent, iOS's -webkit-touch-callout
  const isWebKit = (nav = globalThis.navigator, win = globalThis) => !!nav && (nav.vendor === 'Apple Computer, Inc.'
    || (win && 'GestureEvent' in win) || !!win?.CSS?.supports?.('-webkit-touch-callout', 'none'));
  const WEBKIT = isWebKit();
  const NONE = Object.freeze({ src: '', frag: '', video: false, svg: false, none: true }); // nothing it can show without a box
  const isWebm = src => /\.webm(?:[?#]|$)/i.test(src);
  // The pose as this browser shows it. Anything but WebKit: as the theme gives it. WebKit: a webm pose with a .mov plays the
  // .mov; one without is the idle pose as WebKit shows it (its .mov, an mp4, a picture, a still with moments), else nothing, never a video
  // in a box; a still's moments are their .movs, the ones with none left out, and with none left it is the still alone.
  // mp4 has no alpha anywhere, so it plays as it is
  function forEngine(p, poses, webkit = WEBKIT) {
    if (!webkit || !p) return p;
    if (p.moments) {
      const { moments, movs, every, ...still } = p;
      const kept = moments.flatMap((src, i) => (!isWebm(src) ? [src] : movs?.[i] ? [movs[i]] : []));
      return kept.length ? { ...still, moments: kept, every } : still;
    }
    if (!p.video || !isWebm(p.src)) return p;
    if (p.mov) return { ...p, src: p.mov, frag: '' };
    const idle = poses?.idle && poses.idle !== p ? forEngine(poses.idle, null, webkit) : NONE; // idle's .mov, mp4 or picture
    return idle ?? NONE;
  }

  // Moments (server/theme.js momentsPose): a pose's still is held, and after a random wait of every[0] to every[1] seconds
  // one of its short clips plays once over it, picked at random and never the same twice in a row; then the still again and
  // a new wait. Only while the pose is the one shown (shown()) and motion is welcome (reduced() false): a pose change, a
  // hidden tab or reduced motion cuts a moment short at once (check()). A hidden pose keeps a wait running and only looks
  // again when it is up, so one shown with no change check() hears of (a face appended after it was dressed, a dialog
  // opened) still comes to life; a pose found shown after it was hidden waits afresh first, so it never opens on a moment.
  // A wait of 0 (every: [0, 0], back to back) is no wait at all: the next moment starts as the last one ends, and one starts
  // as the pose shows. So each moment is played with the one after it already picked, for the player to have it ready.
  // A moment that failed (done(true): a browser that refuses to play, a broken file) never starts another in under a second.
  // Reduced motion stops the clock. h: { play(i, done, next), cut(), shown(), reduced(), wait, unwait, random } (a clock to
  // stand in for setTimeout in a test)
  function momentClock(p, h) {
    const wait = h.wait ?? ((f, ms) => setTimeout(f, ms)), unwait = h.unwait ?? (t => clearTimeout(t)), random = h.random ?? Math.random;
    const [lo, hi] = p.every, n = p.moments.length;
    const LOOK = 500; // a hidden pose's shortest wait before it looks again
    let timer = null, run = false, seen = false, now = null, next = null;
    function arm(least = 0) {
      if (timer != null) unwait(timer);
      timer = null;
      const ms = Math.max(least, (lo + random() * (hi - lo)) * 1000);
      if (ms > 0) timer = wait(due, ms); else due();
    }
    // any moment but the one before it (last)
    const pick = last => { let i = Math.floor(random() * (last == null || n < 2 ? n : n - 1)); if (last != null && n > 1 && i >= last) i++; return i; };
    const cut = () => { if (now) { now = null; h.cut(); } };
    function due() {
      timer = null;
      if (h.reduced()) { run = false; seen = false; return; }
      if (!h.shown()) { seen = false; arm(LOOK); return; } // hidden: look again later
      if (!seen) { seen = true; arm(); return; } // shown since the last look: a fresh wait first
      const i = next ?? pick(), mine = now = {};
      next = pick(i);
      h.play(i, failed => { if (now !== mine) return; now = null; if (run) arm(failed ? 1000 : 0); }, next);
    }
    function check() {
      if (h.reduced()) return stop();
      if (!h.shown()) { cut(); seen = false; if (!run || timer == null) { run = true; arm(LOOK); } return; }
      if (!run) { run = true; seen = true; if (!now) arm(); return; }
      if (!seen) { seen = true; if (!now) arm(); } // shown again: a fresh wait
    }
    function stop() {
      run = false; seen = false;
      if (timer != null) { unwait(timer); timer = null; }
      cut();
    }
    check();
    return { check, stop, get playing() { return !!now; }, get waiting() { return timer != null; } };
  }

  // An event's clip as this browser plays it: the webm or mp4; on WebKit a webm's .mov, and null (skipped) with none
  const eventSrc = (e, webkit = WEBKIT) => (!e ? null : webkit && isWebm(e.src) ? e.mov ?? null : e.src);

  // Reactions (server/theme.js eventClips): which pose is due, and the one-off clip played over the idle still on the way to
  // it. Due: talk while a reply types; listen while you type (typed(), for LISTEN_MS after each key); work; listen while the mic
  // listens; else idle. react(name) plays an event's clip once. A clip holds the idle still up until it ends, and a pose
  // falling due meanwhile cuts it, but for one: a send's nod plays out before work (and the work clip waits for it). Talk is
  // never delayed. Nothing plays, and typing is not listened to, with reduced motion; nothing plays in a hidden tab.
  // h: { talking(), busy(), voice(), hidden(), reduced(), has(name), play(name, done), cut(), show(pose, clip: one plays next), wait, unwait }
  const LISTEN_MS = 4000;
  const HOLDS = { send: ['idle', 'work'], work: ['work'], replyEnd: ['idle'] }; // the poses that let an event's clip play out
  function reactions(h) {
    const wait = h.wait ?? ((f, ms) => setTimeout(f, ms)), unwait = h.unwait ?? (t => clearTimeout(t));
    let typing = null, now = null, thinkNext = false, wasTalking = false; // now: { name, from: the pose due as it began }
    const due = () => (h.talking() ? 'talk' : typing != null && !h.reduced() ? 'listen' : h.busy() ? 'work' : h.voice() ? 'listen' : 'idle');
    const still = () => h.reduced() || h.hidden();
    const quit = () => { thinkNext = false; if (now) { now = null; h.cut(); } };
    function start(name) {
      if (now) { now = null; h.cut(); }
      const mine = now = { name, from: due() };
      h.show('idle', true);
      h.play(name, () => { if (now !== mine) return; now = null; check(); });
    }
    function check() {
      const talking = h.talking(), ended = wasTalking && !talking;
      wasTalking = talking;
      const pose = due();
      if (still() || (now && pose !== now.from && !HOLDS[now.name].includes(pose))) quit();
      if (pose !== 'work') thinkNext = false;
      if (ended) return react('replyEnd');
      if (!now && thinkNext) { thinkNext = false; return start('work'); }
      h.show(now ? 'idle' : pose);
    }
    function react(name) {
      if (name === 'send') untype();
      if (name !== now?.name && h.has(name) && !still()) {
        const pose = due();
        if (name === 'work' && now?.name === 'send') thinkNext = pose === 'work';
        else if (name === 'send' ? pose !== 'talk' : HOLDS[name].includes(pose)) return start(name);
      }
      check();
    }
    const untype = () => { if (typing != null) { unwait(typing); typing = null; } };
    return {
      check, react,
      typed() { untype(); typing = wait(() => { typing = null; check(); }, LISTEN_MS); check(); },
      untyped() { if (typing != null) { untype(); check(); } },
      stop() { untype(); quit(); wasTalking = false; },
      get playing() { return now?.name ?? null; },
    };
  }
  // The page's: Home's idle .portrait holds the clips (fillMoments), the classes say what is due, as they do for mock.css
  const stage = () => document.querySelector('.avatar .portrait[data-pose="idle"]');
  const players = new WeakMap(); // a still-with-clips element → its { act(name, done), cut(), has(name) } (fillMoments)
  let acting = null, live = null; // acting: the element an event's clip is playing in
  const reacts = () => live ??= reactions({
    talking: () => document.body?.classList.contains('speaking') ?? false,
    busy: () => !!stage()?.closest('.busy'),
    voice: () => !!document.querySelector('.mic.listening'),
    hidden: () => document.hidden, reduced: () => !!REDUCED?.matches,
    has: name => !!players.get(stage())?.has(name),
    play(name, done) { acting = stage(); players.get(acting).act(name, () => { acting = null; done(); }); },
    cut() { const el = acting; acting = null; players.get(el)?.cut(); },
    show(pose, clip) {
      if (clip) acting = stage(); // now, or the idle coming up starts a moment first
      if (html.dataset.show !== pose) { html.dataset.show = pose; for (const c of clocks.values()) c.check(); } // every pose's moments: one is hidden, one shown
      else clocks.get(stage())?.check();
    },
  });

  // Every still-with-moments on the page, checked when anything that shows or hides a pose changes: a class (.speaking,
  // .busy, .asking: mock.css swaps the poses by opacity, at once), the URL's hash (the mocks' #speaking), the tab's
  // visibility, the reduced-motion setting
  const clocks = new Map(); // element → momentClock
  const REDUCED = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
  let watching = false;
  function checkClocks() {
    if (theme?.events && stage()) reacts().check(); // first: it says which pose shows
    for (const [el, c] of clocks) { if (el.isConnected) c.check(); else { c.stop(); clocks.delete(el); } }
  }
  function watch() {
    if (watching) return;
    watching = true;
    new MutationObserver(checkClocks).observe(html, { attributes: true, attributeFilter: ['class'], subtree: true });
    addEventListener('hashchange', checkClocks);
    addEventListener('load', checkClocks);
    document.addEventListener('visibilitychange', checkClocks);
    REDUCED?.addEventListener?.('change', checkClocks);
  }
  const visible = el => {
    if (!el.isConnected || document.hidden || !el.getClientRects().length) return false;
    const cs = getComputedStyle(el);
    return cs.opacity !== '0' && cs.visibility !== 'hidden';
  };
  const momentsKey = p => [p.src, ...p.moments, ...(p.every ?? []), ...Object.entries(p.events ?? {}).flat()].join(' ');
  // A still-with-moments: a <span data-moments> sized by its still's shape (aspect-ratio), the still an <img> filling it
  // and each moment a muted <video> over it, preloaded, unseen until its first frame is drawn, which is the still's, so the
  // swap can't be seen; it fades out on ended, onto the still it ends on (mock.css .moments). One that follows straight on
  // (every: [0, 0], a clip after an event's) was rewound while the last one played, and takes its place in one frame: the
  // last one's end frame is held until then, so there is never a frame of nothing, nor of the still
  function fillMoments(el, p) {
    clocks.get(el)?.stop();
    clocks.delete(el);
    el.dataset.moments = momentsKey(p);
    const still = document.createElement('img');
    still.alt = ''; still.decoding = 'async';
    const ratio = () => { if (el.firstChild === still && still.naturalWidth) el.style.aspectRatio = `${still.naturalWidth} / ${still.naturalHeight}`; };
    still.addEventListener('load', ratio);
    still.src = p.src;
    el.style.removeProperty('aspect-ratio');
    el.replaceChildren(still);
    ratio(); // a still since replaced (another theme, a new file) never sets the shape: ratio() asks that it is still el's
    const clip = src => {
      const v = document.createElement('video');
      Object.assign(v, { muted: true, defaultMuted: true, playsInline: true, preload: 'auto', disablePictureInPicture: true });
      v.setAttribute('aria-hidden', 'true');
      v.src = src;
      return v;
    };
    const clips = p.moments.map(clip), acts = Object.fromEntries(Object.entries(p.events ?? {}).map(([k, src]) => [k, clip(src)]));
    el.replaceChildren(still, ...clips, ...Object.values(acts));
    let playing = null, run = 0, held = null, guard = null, hold = null; // held: the clip that ended, up until the next one is
    const unhook = v => { clearTimeout(guard); clearTimeout(hold); hold = null; v.onended = v.onerror = v.onplaying = v.ontimeupdate = null; };
    const off = v => { unhook(v); delete v.dataset.on; };
    const rewind = v => { try { if (v.currentTime) v.currentTime = 0; } catch {} };
    const drop = () => { if (held && held !== playing) delete held.dataset.on; held = null; };
    const player = {
      // next: the clip to have ready for when this one ends
      play(v, done, next) {
        playing = v;
        const mine = ++run, current = () => playing === v && run === mine; // not a cut run of the same clip, heard from late
        const end = failed => {
          if (!current()) return;
          playing = null;
          unhook(v);
          if (failed) { v.pause(); drop(); delete v.dataset.on; } else held = v;
          done(failed); // may play the next one, over this one
          if (!playing) drop();
        };
        v.onended = () => { if (v.ended) end(false); }; v.onerror = () => end(true);
        // a clip that never starts, or stalls, gives up. An event's holds the next pose back, so it must start in 2 seconds and
        // end on time; a moment only holds the next moment, so it may take its time to load, and is as long as it is
        const event = Object.values(acts).includes(v);
        const within = ms => { clearTimeout(guard); guard = setTimeout(end, ms, true); };
        within(event ? 2000 : 30000);
        if (event) v.onplaying = () => within((Number.isFinite(v.duration) ? v.duration : 10) * 1000 + 1000);
        else v.onplaying = v.ontimeupdate = () => within(10000);
        // shown from its first drawn frame (the still's), never a blank one
        // an event's holds that frame while it fades in (mock.css, .12s), so a moving clip is never seen through to the still
        const show = () => {
          if (!current()) return;
          if (held) { // straight on from another clip: in its place at once, no fade
            const was = held;
            v.dataset.cut = was.dataset.cut = ''; v.dataset.on = '';
            drop();
            getComputedStyle(v).opacity; getComputedStyle(was).opacity; // the swap is made before transitions are back
            delete v.dataset.cut; delete was.dataset.cut;
            if (next && next !== v) rewind(next);
            return;
          }
          v.dataset.on = '';
          if (next && next !== v) rewind(next);
          if (event) { v.pause(); hold = setTimeout(() => { hold = null; v.play().catch(() => end(true)); }, 120); }
        };
        rewind(v);
        const go = v.play?.();
        if (v.requestVideoFrameCallback) v.requestVideoFrameCallback(show); else v.addEventListener('playing', show, { once: true });
        go?.catch?.(() => { if (hold == null) end(true); }); // not the hold's own pause
      },
      // at once, as the pose goes with it; into an event's clip on the same still (acting), by the clip's short fade instead
      cut() {
        const v = playing;
        playing = null;
        if (!v) return;
        if (acting === el) { if (held === v) held = null; off(v); v.pause(); return; } // one held stays up for the event's clip to replace
        const was = held;
        if (was) was.dataset.cut = '';
        drop();
        if (was) requestAnimationFrame(() => delete was.dataset.cut);
        v.dataset.cut = ''; off(v); v.pause();
        try { v.currentTime = 0; } catch {}
        requestAnimationFrame(() => delete v.dataset.cut);
      },
    };
    players.set(el, { has: name => !!acts[name], act: (name, done) => { clocks.get(el)?.check(); player.play(acts[name], done); }, cut: player.cut });
    // an event's clip playing here counts as not shown: it cuts a moment, and the still waits afresh after it
    if (clips.length) clocks.set(el, momentClock(p, { shown: () => acting !== el && visible(el), reduced: () => !!REDUCED?.matches, play: (i, done, next) => player.play(clips[i], done, clips[next]), cut: player.cut }));
    watch();
  }

  // character.motion "alive": a realistic figure is never frozen. Three slow movements of Home's figure (.portrait) that never
  // end, rooted at its feet (mock.css): a breath, a lean from one foot to the other and a drift. Their periods share no
  // multiple, so together they never visibly repeat, and one is always moving while another turns. Every pose, a video too, runs
  // the same ones from the page's time 0, so all are always at the same point and changing pose never moves the figure. The
  // constant .4% down keeps a cut-off foot under the box's edge as the lean lifts one end of it, for a figure up to twice as
  // wide as tall; the breath only ever grows. translate, rotate and scale alone: the compositor runs them.
  // Not with reduced motion; paused in a hidden tab
  const SINE = 'cubic-bezier(.37, 0, .63, 1)';
  const ALIVE = [
    [4100, [{ scale: '1 1' }, { scale: '1.001 1.0045', offset: .42 }, { scale: '1 1' }]], // in a little quicker than out
    [7300, [{ translate: '-1.2px .4%' }, { translate: '1.2px .4%', offset: .5 }, { translate: '-1.2px .4%' }]],
    [11300, [{ rotate: '.22deg' }, { rotate: '-.22deg', offset: .5 }, { rotate: '.22deg' }]],
  ];
  const living = new Map(); // element → its animations
  const still = el => { for (const a of living.get(el) ?? []) a.cancel(); living.delete(el); };
  function beat() {
    for (const [el, anims] of living) {
      if (!el.isConnected || REDUCED?.matches) still(el);
      else for (const a of anims) { if (document.hidden) a.pause(); else if (a.playState !== 'running') a.startTime = 0; }
    }
  }
  function alive(el, on) {
    if (!on || REDUCED?.matches || !el.animate) return still(el);
    if (!living.has(el)) living.set(el, ALIVE.map(([duration, frames]) => {
      const a = el.animate(frames.map(f => ({ ...f, easing: SINE })), { duration, iterations: Infinity });
      a.startTime = 0;
      return a;
    }));
    beat();
  }
  let beating = false;
  function keepBeat() {
    if (beating) return;
    beating = true;
    document.addEventListener('visibilitychange', beat);
    REDUCED?.addEventListener?.('change', dressAll);
  }

  // An element showing a pose: an <img>, for a video a muted looping <video> (no controls, no sound, inline on a phone), for
  // a still with moments a <span data-moments> (fillMoments)
  function poseElement(p, old) {
    const want = p.moments ? 'SPAN' : p.video ? 'VIDEO' : 'IMG';
    let el = old;
    if (!old || old.tagName !== want) {
      el = document.createElement(want);
      if (p.video) Object.assign(el, { muted: true, loop: true, autoplay: true, playsInline: true, defaultMuted: true });
      if (old) {
        if (old.dataset.moments != null) { clocks.get(old)?.stop(); clocks.delete(old); }
        for (const a of old.getAttributeNames()) if (!['src', 'alt', 'role', 'aria-label', 'aria-hidden', 'hidden', 'data-moments'].includes(a)) el.setAttribute(a, old.getAttribute(a));
        el.style.removeProperty('aspect-ratio');
        if (old.hidden) el.style.removeProperty('visibility'); // it showed nothing (forEngine NONE); this one shows a pose
        const label = old.tagName === 'IMG' ? old.getAttribute('alt') : old.getAttribute('aria-label');
        if (label) el.dataset.alt = '1';
        else if (old.dataset.alt) el.dataset.alt = old.dataset.alt;
        old.replaceWith(el);
      }
    }
    if (p.moments) {
      if (el.dataset.moments !== momentsKey(p)) fillMoments(el, p);
      return el;
    }
    // WebKit, a webm with no .mov and nothing else to show: hidden, so no alt text is drawn in the figure's place
    // (the attribute, and inline, as mock.css may set a pose's display)
    if (p.none) { el.removeAttribute('src'); el.hidden = true; el.style.setProperty('visibility', 'hidden'); return el; }
    if (el.hidden) { el.hidden = false; el.style.removeProperty('visibility'); }
    const src = poseSrc(p);
    if (el.getAttribute('src') !== src) el.setAttribute('src', src);
    if (p.video) el.play?.().catch(() => {});
    return el;
  }
  const label = (el, text) => {
    if (!el.dataset.alt) { if (el.tagName === 'IMG') el.alt = ''; else el.setAttribute('aria-hidden', 'true'); return; }
    if (el.tagName === 'IMG') el.alt = text;
    else { el.setAttribute('role', 'img'); el.setAttribute('aria-label', text); }
  };

  // One <img> of Vega, by the pose its fragment names, dressed as the theme's
  function dress(img) {
    const src = img.getAttribute('src') || '';
    const pose = img.dataset.pose || FRAG[src.slice(11)] || 'idle';
    if (!img.dataset.pose) { img.dataset.pose = pose; if (img.getAttribute('alt')) img.dataset.alt = '1'; }
    if (!theme) return img;
    let p = forEngine(theme.poses[pose] ?? theme.poses.idle, theme.poses);
    // Home's idle still holds the theme's event clips too, the ones this browser can play
    const events = theme.events && pose === 'idle' && img.matches('.avatar .portrait') ? Object.entries(theme.events).flatMap(([k, e]) => (eventSrc(e) ? [[k, eventSrc(e)]] : [])) : [];
    if (events.length) p = { ...p, moments: p.moments ?? [], events: Object.fromEntries(events) };
    const el = poseElement(p, img);
    label(el, theme.alt);
    if (el !== img) alive(img, false);
    if (p.none) { el.alt = ''; delete el.dataset.motion; alive(el, false); return el; } // nothing shown: nothing to read out or breathe
    // a still raster pose in a theme that asks for motion breathes (mock.css), one with moments too; an SVG or a video moves
    // by itself, or not at all
    if (theme.motion === 'portrait' && !p.svg && !p.video) el.dataset.motion = 'portrait';
    else if (theme.motion === 'alive' && el.matches('.portrait')) el.dataset.motion = 'alive';
    else delete el.dataset.motion;
    if (el.dataset.motion === 'alive') keepBeat();
    alive(el, el.dataset.motion === 'alive');
    return el;
  }
  const dressAll = () => { for (const i of document.querySelectorAll(`${SEEN}, [data-pose]`)) if (!i.closest('.thumb')) dress(i); };

  function setTheme(t) {
    if (!t?.poses) return;
    live?.stop(); // another theme's clip, cut
    theme = t;
    if (!t.events) delete html.dataset.show; // the classes alone choose the pose (mock.css)
    html.dataset.themeArt = t.id;
    // a still picture (png, jpg, webp…) is trimmed to the character, an SVG has its headroom drawn in: mock.css places them apart
    const idle = forEngine(t.poses.idle, t.poses);
    if (!idle.svg && !idle.video) html.dataset.figure = 'picture'; else delete html.dataset.figure;
    const s = html.style;
    s.setProperty('--set', `url("${t.background}")`);
    s.setProperty('--veil', t.veil);
    s.setProperty('--menu-veil', String(t.menuVeil));
    // Home's scene on a desktop (mock.css: data-scene; "pad" when it marks a landing pad: public/colony.js)
    s.removeProperty('--scene'); s.removeProperty('--scene-veil'); s.removeProperty('--scene-x'); s.removeProperty('--scene-y'); s.removeProperty('--scene-zoom');
    delete html.dataset.scene;
    if (t.scene) {
      s.setProperty('--scene', `url("${t.scene.src}")`);
      if (t.scene.veil) s.setProperty('--scene-veil', t.scene.veil); // the scene's own theme's tint
      if (t.scene.focus) { s.setProperty('--scene-x', t.scene.focus[0] + '%'); s.setProperty('--scene-y', t.scene.focus[1] + '%'); }
      if (t.scene.zoom) s.setProperty('--scene-zoom', String(t.scene.zoom));
      html.dataset.scene = t.scene.pad ? 'pad' : 'art';
    }
    for (const v of [...s]) if (v.startsWith('--t-')) s.removeProperty(v);
    for (const [k, v] of Object.entries(t.vars || {})) s.setProperty(k, v);
    dressAll();
    if (t.events) { watch(); checkClocks(); }
  }
  function setAccent(a) {
    if (!a?.tokens) return;
    const same = accent?.tokens?.c === a.tokens.c;
    accent = a;
    html.dataset.accent = a.value ?? 'theme';
    const s = html.style, k = a.tokens;
    s.setProperty('--c', k.c); s.setProperty('--c-hi', k.hi); s.setProperty('--c-lo', k.lo); s.setProperty('--on-c', k.on);
    if (!same) dressAll();
  }

  window.starQuestTheme = {
    start(t, a) {
      setAccent(a);
      setTheme(t);
      // the parser is still adding the page: dress each Vega as it comes, so the HTML's billion.svg never shows first
      observer = new MutationObserver(dressAll);
      observer.observe(document, { childList: true, subtree: true });
      document.addEventListener('DOMContentLoaded', () => { dressAll(); observer.disconnect(); });
    },
    setTheme, setAccent, poseSrc, poseElement, momentClock, reactions, eventSrc, isWebKit, forEngine,
    // Home tells the character what happens (home.js): an event ('send', 'work', 'replyEnd'), a key typed into the box, the
    // box emptied or left. A theme with no events takes no notice
    react: name => { if (theme?.events && stage()) reacts().react(name); },
    typed: () => { if (theme?.events && stage()) reacts().typed(); },
    untyped: () => { live?.untyped(); },
    // the pose this browser shows (forEngine): Settings' thumbnails
    pick: (p, poses) => forEngine(p, poses),
    // Markup made later (Party's portrait, the Purse's face) names billion.svg too: this dresses it
    refresh: dressAll,
    dress: img => (img.closest('.thumb') ? img : dress(img)),
    get theme() { return theme; },
    get accent() { return accent; },
  };
})();
