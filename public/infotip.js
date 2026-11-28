// The info mark: a small (i) after a label, for a secondary fact that would otherwise be a sentence beside a number
// (docs/designs/money-v2.md, "Rules for money UI copy"). Its words show on hover, on keyboard focus and on a tap; a
// tap or click keeps them up until the next press elsewhere, Escape or a scroll. It is a quiet mark, not a control: no
// border, no fill, the secondary ink. Never put it inside another button: put it beside one.
//   import { infotip } from './infotip.js';
//   th.append(rowButton, infotip('Your estimate, set by hand', 'About Property'));
const open = new Set();
const prune = () => { for (const t of [...open]) if (!t.b.isConnected) t.hide(true); }; // its mark was redrawn away
const shut = () => { for (const t of [...open]) t.hide(true); };
// pointerdown, not click: iOS Safari sends no click for a tap on plain text, and doesn't focus a tapped button
addEventListener('pointerdown', e => { if (!e.target.closest?.('.tip, .tip-pop')) shut(); }, { capture: true });
addEventListener('scroll', shut, { capture: true, passive: true });
addEventListener('resize', shut);
// Escape puts away a tip the user chose (tapped, or focused from the keyboard) and stops there; a tip under a resting
// mouse closes too, but the key still reaches the dialog or page
addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  prune();
  if (!open.size) return;
  const chosen = [...open].some(t => t.pinned || document.activeElement === t.b);
  shut();
  if (chosen) { e.preventDefault(); e.stopPropagation(); }
}, { capture: true });
// A redraw that removes a showing mark takes its tip with it
const watch = new MutationObserver(prune);

export function infotip(text, label) {
  const wrap = document.createElement('span'), b = document.createElement('button'), pop = document.createElement('span');
  // The words are on the button for a screen reader; the popover is put on the page only while it shows, so the row's
  // text stays the row's
  wrap.className = 'tipw';
  b.type = 'button';
  b.className = 'tip';
  b.setAttribute('aria-label', label);
  b.setAttribute('aria-description', text);
  b.innerHTML = '<i class="i i-info" aria-hidden="true"></i>';
  pop.className = 'tip-pop';
  pop.popover = 'manual';
  pop.setAttribute('aria-hidden', 'true');
  pop.textContent = text;
  const t = {
    b,
    pinned: false,
    show() {
      if (!b.isConnected) { t.hide(true); return; }
      // Inside its modal dialog, never on the body: the body is inert while a modal is open, so a press on the tip
      // would fall through to whatever is under it
      const home = b.closest('dialog') ?? document.body;
      if (pop.parentNode !== home) home.append(pop);
      if (!pop.matches(':popover-open')) pop.showPopover();
      if (!open.size) watch.observe(document.body, { childList: true, subtree: true });
      open.add(t);
      const r = b.getBoundingClientRect(), w = pop.offsetWidth, h = pop.offsetHeight;
      const below = r.bottom + 6 + h <= innerHeight - 8;
      pop.style.left = `${Math.round(Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2)))}px`;
      pop.style.top = `${Math.round(below ? r.bottom + 6 : r.top - 6 - h)}px`;
    },
    hide(force = false) {
      if (t.pinned && !force) return;
      t.pinned = false;
      open.delete(t);
      if (!open.size) watch.disconnect();
      if (pop.matches(':popover-open')) pop.hidePopover();
      pop.remove();
    },
  };
  b.addEventListener('mouseenter', () => t.show());
  b.addEventListener('mouseleave', () => t.hide());
  b.addEventListener('focus', () => { if (b.matches(':focus-visible')) t.show(); });
  b.addEventListener('blur', () => t.hide(true));
  b.addEventListener('click', e => { // a tap or a click keeps it up; again puts it away
    e.stopPropagation();
    e.preventDefault();
    if (t.pinned) t.hide(true);
    else { shut(); t.pinned = true; t.show(); }
  });
  wrap.append(b);
  return wrap;
}
