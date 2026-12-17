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
// data-motion, and mock.css lets it breathe. Settings' thumbnails (.thumb) are drawn by Settings, each in its own theme.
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
  // Reduced motion stops the clock. h: { play(i, done), cut(), shown(), reduced(), wait, unwait, random } (a clock to stand
  // in for setTimeout in a test)
  function momentClock(p, h) {
    const wait = h.wait ?? ((f, ms) => setTimeout(f, ms)), unwait = h.unwait ?? (t => clearTimeout(t)), random = h.random ?? Math.random;
    const [lo, hi] = p.every, n = p.moments.length;
    let timer = null, run = false, seen = false, now = null, last = -1;
    const arm = () => { if (timer != null) unwait(timer); timer = wait(due, (lo + random() * (hi - lo)) * 1000); };
    const cut = () => { if (now) { now = null; h.cut(); } };
    function due() {
      timer = null;
      if (h.reduced()) { run = false; seen = false; return; }
      if (!h.shown()) { seen = false; arm(); return; } // hidden: look again later
      if (!seen) { seen = true; arm(); return; } // shown since the last look: a fresh wait first
      let i = Math.floor(random() * (last < 0 || n < 2 ? n : n - 1));
      if (last >= 0 && n > 1 && i >= last) i++;
      last = i;
      const mine = now = {};
      h.play(i, () => { if (now !== mine) return; now = null; if (run) arm(); });
    }
    function check() {
      if (h.reduced()) return stop();
      if (!h.shown()) { cut(); seen = false; if (!run || timer == null) { run = true; arm(); } return; }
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

  // Every still-with-moments on the page, checked when anything that shows or hides a pose changes: a class (.speaking,
  // .busy, .asking: mock.css swaps the poses by opacity, at once), the URL's hash (the mocks' #speaking), the tab's
  // visibility, the reduced-motion setting
  const clocks = new Map(); // element → momentClock
  const REDUCED = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
  let watching = false;
  function checkClocks() {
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
  const momentsKey = p => [p.src, ...p.moments, ...p.every].join(' ');
  // A still-with-moments: a <span data-moments> sized by its still's shape (aspect-ratio), the still an <img> filling it
  // and each moment a muted <video> over it, preloaded, unseen until its first frame is drawn, which is the still's, so the
  // swap can't be seen; it fades out on ended, onto the still it ends on (mock.css .moments)
  function fillMoments(el, p) {
    clocks.get(el)?.stop();
    el.dataset.moments = momentsKey(p);
    const still = document.createElement('img');
    still.alt = ''; still.decoding = 'async';
    const ratio = () => { if (el.firstChild === still && still.naturalWidth) el.style.aspectRatio = `${still.naturalWidth} / ${still.naturalHeight}`; };
    still.addEventListener('load', ratio);
    still.src = p.src;
    el.style.removeProperty('aspect-ratio');
    el.replaceChildren(still);
    ratio(); // a still since replaced (another theme, a new file) never sets the shape: ratio() asks that it is still el's
    const clips = p.moments.map(src => {
      const v = document.createElement('video');
      Object.assign(v, { muted: true, defaultMuted: true, playsInline: true, preload: 'auto', disablePictureInPicture: true });
      v.setAttribute('aria-hidden', 'true');
      v.src = src;
      return v;
    });
    el.replaceChildren(still, ...clips);
    let playing = null;
    const off = v => { delete v.dataset.on; v.onended = v.onerror = null; };
    const clock = momentClock(p, {
      shown: () => visible(el),
      reduced: () => !!REDUCED?.matches,
      play(i, done) {
        const v = clips[i];
        playing = v;
        const end = () => { if (playing !== v) return; playing = null; off(v); done(); };
        v.onended = end; v.onerror = end;
        // shown from its first drawn frame (the still's), never a blank one
        const show = () => { if (playing === v) v.dataset.on = ''; };
        try { v.currentTime = 0; } catch {}
        const go = v.play?.();
        if (v.requestVideoFrameCallback) v.requestVideoFrameCallback(show); else v.addEventListener('playing', show, { once: true });
        go?.catch?.(end);
      },
      cut() {
        const v = playing;
        playing = null;
        if (!v) return;
        v.dataset.cut = ''; off(v); v.pause();
        try { v.currentTime = 0; } catch {}
        requestAnimationFrame(() => delete v.dataset.cut);
      },
    });
    clocks.set(el, clock);
    watch();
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
    const p = forEngine(theme.poses[pose] ?? theme.poses.idle, theme.poses);
    const el = poseElement(p, img);
    label(el, theme.alt);
    if (p.none) { el.alt = ''; delete el.dataset.motion; return el; } // nothing shown: nothing to read out or breathe
    // a still raster pose in a theme that asks for motion breathes (mock.css), one with moments too; an SVG or a video moves
    // by itself, or not at all
    if (theme.motion === 'portrait' && !p.svg && !p.video) el.dataset.motion = 'portrait';
    else delete el.dataset.motion;
    return el;
  }
  const dressAll = () => { for (const i of document.querySelectorAll(`${SEEN}, [data-pose]`)) if (!i.closest('.thumb')) dress(i); };

  function setTheme(t) {
    if (!t?.poses) return;
    theme = t;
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
    setTheme, setAccent, poseSrc, poseElement, momentClock, isWebKit, forEngine,
    // the pose this browser shows (forEngine): Settings' thumbnails
    pick: (p, poses) => forEngine(p, poses),
    // Markup made later (Party's portrait, the Purse's face) names billion.svg too: this dresses it
    refresh: dressAll,
    dress: img => (img.closest('.thumb') ? img : dress(img)),
    get theme() { return theme; },
    get accent() { return accent; },
  };
})();
