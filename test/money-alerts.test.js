// Money alerts on the Bulletin (server/money/alerts.js, docs/designs/money-v2.md M7): rules as notes, a bank's new
// login and a big charge as questions, under project Money; only alerts newer than sq_alerts_from; hidden accounts and
// the by-hand item left out; each posting recorded in sq_alert_posts so a second run posts nothing; the triage hand-off
// to Vega with Finnamon's three misses; and the user's Done or answer resolving the alert through budgets.dismiss and
// budgets.normal. On the M7 fixture (test/fixtures/money/make-alerts.py) and M2's import of the demo household, in
// scratch folders, with a stub Vega and a fake Plaid. Nothing reaches the real Bulletin; no Claude usage.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'os';
import { join } from 'path';
import { fileURLToPath } from 'url';
import { createChat } from '../server/chat.js';
import { createBulletin } from '../server/bulletin.js';
import * as store from '../server/money/store.js';
import * as detect from '../server/money/detect.js';
import * as triage from '../server/money/triage.js';
import * as budgets from '../server/money/budgets.js';
import * as alerts from '../server/money/alerts.js';
import * as secrets from '../server/money/secrets.js';
import * as imp from '../server/money/import.js';
import { createMoneyTools } from '../server/money/tools.js';
import { createPlaid } from '../server/money/plaid.js';
import { startServer } from '../server/index.js';
import { createFakePlaid, page } from './fake-plaid.js';

const FIX = fileURLToPath(new URL('./fixtures/money/', import.meta.url));
const AS_OF = JSON.parse(readFileSync(join(FIX, 'finnamon-alerts.json'), 'utf8')).runs.filter(r => !r.again).map(r => r.as_of);
const scratch = () => realpathSync(mkdtempSync(join(tmpdir(), 'sq-money-alerts-')));
const stubBillion = () => { const q = []; return { running: true, q, send(text) { q.push(text); return true; }, cancel: () => false }; };

// A config dir with Finance installed and the M7 fixture as the store, detected at every fixture as_of; a chat and a
// Bulletin wired as server/index.js wires them, with the money alerts on onQuestion
function setup({ hide = [] } = {}) {
  const dir = scratch();
  writeFileSync(join(dir, 'skill-installs.json'), JSON.stringify({ finance: { kind: 'builtin' } }));
  store.ensureMoneyDir(store.moneyDir(dir));
  copyFileSync(join(FIX, 'finnamon-alerts.db'), store.dbPath(dir));
  const db = store.connect(store.dbPath(dir));
  for (const a of hide) db.prepare("INSERT INTO sq_account_prefs (account_id, hidden_at) VALUES (?, datetime('now','localtime'))").run(a);
  for (const asOf of AS_OF) detect.run(db, asOf);
  const b = stubBillion();
  let bulletin = null;
  const money = alerts.createMoneyAlerts({ configDir: dir, bulletin: () => bulletin, send: () => line => b.send(line) });
  const chat = createChat({ configDir: dir, billion: () => b, onQuestion: q => { bulletin?.sync(q); money.settled(q); } });
  bulletin = createBulletin({ configDir: dir, chat, billion: () => b, times: 'billion' });
  return { dir, db, b, chat, bulletin, money, cleanup: () => { try { db.close(); } catch {} rmSync(dir, { recursive: true, force: true }); } };
}
const items = bulletin => bulletin.view().current.items;
const openItems = bulletin => items(bulletin).filter(i => i.status === 'open');
const postsOf = db => db.prepare('SELECT p.alert_id, p.bulletin_id, p.route, a.key, a.kind, a.sent_at FROM sq_alert_posts p JOIN alerts a ON a.id = p.alert_id ORDER BY p.alert_id').all().map(r => ({ ...r }));
const itemFor = (t, key) => { const p = postsOf(t.db).find(x => x.key === key); return p && items(t.bulletin).find(i => i.id === p.bulletin_id); };
const alertBy = (db, key) => db.prepare('SELECT * FROM alerts WHERE key=?').get(key);

// Value: protects=the routing rules (rules as notes, a bank's new login as a question, project Money, hidden accounts out, anomalies only once judged) and the done-when "a second run posts nothing new"; fails_when=a rule becomes a question or is lost, an unjudged anomaly is posted, an alert on a hidden account or the by-hand item reaches the Bulletin, a posting isn't recorded or sent_at isn't set, or a second run posts again; why_new=the routing is new; seam=the real chat and Bulletin on a scratch dir; no_claim=Vega's own words around an item
test('rules become notes and a bank\'s new login a question, under Money; hidden accounts and the by-hand item stay off; a second run posts nothing', () => {
  const t = setup({ hide: ['demo-chk'] });
  try {
    // The by-hand item's health, and a bank whose every account is hidden: never posted
    t.db.exec("INSERT INTO items (item_id, institution, owner, source) VALUES ('manual:by-hand', 'By hand', (SELECT owner FROM owners LIMIT 1), 'manual')");
    t.db.exec("INSERT INTO alerts (tier, kind, key, payload_json, as_of) VALUES ('rule','sync_health','health:manual:by-hand:import:x', json_object('item_id','manual:by-hand','status','good','source','manual'), '2026-11-03 13:00:00')");
    t.db.prepare("INSERT INTO sq_account_prefs (account_id, hidden_at) VALUES ('demo-mtg', datetime('now','localtime'))").run();

    const posted = alerts.post(t.db, t.bulletin);
    const open = openItems(t.bulletin);
    assert.equal(open.length, posted.length);
    assert.ok(open.every(i => i.project === 'Money'), 'every item is under Money');
    const rules = t.db.prepare("SELECT * FROM alerts WHERE tier='rule'").all();
    const skippedKeys = ['health:manual:by-hand:import:x', 'health:demo-rocket:stale:2026-11-01 08:00:00']; // by hand; every account hidden
    const want = rules.filter(a => a.account_id !== 'demo-chk' && !skippedKeys.includes(a.key)).map(a => a.key).sort();
    assert.deepEqual(postsOf(t.db).map(p => p.key).sort(), want, 'every rule but those on hidden accounts and the by-hand item, and no anomaly yet');
    assert.ok(rules.some(a => a.account_id === 'demo-chk'), 'the fixture does have a rule on the hidden account');
    assert.ok(postsOf(t.db).every(p => p.sent_at), 'sent_at says delivered');

    const login = itemFor(t, 'health:demo-amex:ITEM_LOGIN_REQUIRED:2026-11-01 08:00:00');
    assert.equal(login.kind, 'question');
    assert.equal(login.title, 'A bank needs a new login');
    assert.deepEqual([login.choices, login.recommended], [['Reconnect', 'Later'], 'Reconnect']);
    assert.match(login.text, /^American Express asked for a new login/);
    const notes = open.filter(i => i.kind === 'note');
    assert.equal(notes.length, open.length - 1, 'everything else is a note');
    assert.deepEqual(notes.map(n => n.title).sort(), ['A bank isn\'t counting', 'A bank isn\'t counting', 'A new subscription', 'A price went up', 'On pace to go over', 'Over budget'].sort());
    assert.match(itemFor(t, 'recprice:fx-streamly-2').text, /^Streamly went from \$12\.99 to \$15\.99 on Blue Cash Preferred/);
    assert.ok(!open.some(i => /[\u{1F300}-\u{1FAFF}☀-➿]/u.test(i.text)), 'no emoji (DESIGN.md)');

    assert.deepEqual(alerts.post(t.db, t.bulletin), [], 'a second run posts nothing new');
    assert.equal(openItems(t.bulletin).length, open.length);
    detect.run(t.db, AS_OF.at(-1));
    assert.deepEqual(alerts.post(t.db, t.bulletin), [], 'nor does a second detect and post');
  } finally { t.cleanup(); }
});

// Value: protects=triage via Vega: the hand-off line, verdicts through set_verdict reaching the Bulletin (promoted high a question, low a note, suppressed never), one item per transaction, and Finnamon's three misses; fails_when=Vega isn't told, a group on a hidden account is handed, a verdict doesn't post (or posts twice for one transaction), misses aren't counted, or the third doesn't give up with a triage_error note; why_new=the hand-off is new; seam=the money_triage tool and the real Bulletin; no_claim=Vega's judgement itself
test('unjudged charges go to Vega; its verdicts reach the Bulletin through money_triage; three misses give up loudly', () => {
  const t = setup({ hide: ['demo-chk'] });
  try {
    alerts.post(t.db, t.bulletin);
    const before = openItems(t.bulletin).length;
    const groups = alerts.triageGroups(t.db);
    assert.ok(!groups.some(g => g.group === 'fx-xfer'), 'a charge on a hidden account is not handed');
    const r1 = alerts.handOff(t.db, line => t.b.send(line));
    assert.deepEqual(r1, { handed: groups.length, bumped: 0, gave_up: 0 });
    assert.match(t.b.q.at(-1), new RegExp(`^\\[Money\\] ${groups.length} unusual charges from the count wait for your verdict`));
    assert.match(t.b.q.at(-1), /money_triage/);
    assert.equal(alerts.handOff(t.db, null).handed, 0, 'with Vega away nothing is handed or counted');

    let routed = 0;
    const tools = createMoneyTools({ configDir: t.dir, afterWrite: () => { routed++; alerts.post(t.db, t.bulletin); } });
    const said = tools.call('money_triage', { group: 'fx-cafe-big', verdict: 'promote', confidence: 'high', reason: 'Five times what you usually spend at Corner Cafe.' });
    assert.match(said, /"candidates":1/);
    tools.call('money_triage', { group: 'fx-pos', verdict: 'promote', confidence: 'low', reason: 'A shop you have not used before.' });
    tools.call('money_triage', { group: 'anom:first:fx-kiosk', verdict: 'suppress', confidence: 'high', reason: 'A small kiosk charge.' });
    assert.equal(routed, 3, 'each verdict routes at once, not at the next count');
    assert.match(JSON.stringify(tools.call('money_triage', { group: 'fx-cafe-big', verdict: 'suppress', confidence: 'high', reason: 'x' })), /no unusual charge waiting/);

    const big = itemFor(t, 'anom:outlier:fx-cafe-big');
    assert.equal(big.kind, 'question');
    assert.equal(big.title, 'A big charge');
    assert.deepEqual(big.choices, ['It was me', 'Not me', 'Not sure yet']);
    assert.match(big.text, /^\$60\.00 at Corner Cafe on Sapphire Preferred …7710, 30 October\. Five times what you usually spend at Corner Cafe\. Was it you\?/);
    assert.match(big.text, /I can't freeze it/);
    const low = itemFor(t, 'anom:first:fx-pos');
    assert.equal(low.kind, 'note');
    assert.equal(low.title, 'An unusual charge');
    assert.equal(itemFor(t, 'anom:cat:fx-pos').id, low.id, 'two alerts on one charge are one item');
    assert.equal(itemFor(t, 'anom:nosrc:fx-kiosk'), undefined, 'suppressed never reaches the Bulletin');
    assert.equal(openItems(t.bulletin).length, before + 2);

    // The rest stay unjudged: each later count is a miss, the third gives up
    const left = alerts.triageGroups(t.db).map(g => g.group);
    assert.ok(left.length > 0);
    for (const n of [1, 2]) assert.deepEqual(alerts.handOff(t.db, () => {}), { handed: left.length, bumped: left.length, gave_up: 0 }, `miss ${n}`);
    assert.deepEqual(alerts.handOff(t.db, () => {}), { handed: 0, bumped: left.length, gave_up: left.length });
    for (const g of left) assert.equal(t.db.prepare(`SELECT reason FROM alerts WHERE ${store.ALERT_GROUP} = ?`).get(g).reason, 'triage_unavailable');
    alerts.post(t.db, t.bulletin);
    const gaveUp = openItems(t.bulletin).find(i => i.title === 'Unusual charges I couldn\'t judge');
    assert.ok(gaveUp, 'the give-up is a note');
    assert.equal(gaveUp.kind, 'note');
  } finally { t.cleanup(); }
});

// Value: protects=triage of a recurring stream whose hash holds a long digit run; fails_when=the untriaged list masks its group, key or stream id, or the group or alert_id it shows can't be judged, or a number in bank text stops being masked; why_new=the masker cut such a group, so it could never be judged; seam=the money tools on a real store; no_claim=the detector that writes the alert
test('a group with a long digit run in its id is listed whole and judged by group or by alert_id; bank text stays masked', () => {
  const t = setup();
  try {
    const stream = 'sq:ab1234567890123456cd'; // made up
    const add = t.db.prepare("INSERT INTO alerts (tier, kind, key, account_id, payload_json, as_of) VALUES ('anomaly', 'anomaly:recurring_changed', ?, 'demo-chk', ?, '2026-11-03 12:00:00')");
    const key = month => `anom:rec:${stream}:${month}`;
    for (const month of ['2026-10', '2026-11']) add.run(key(month), JSON.stringify({ merchant: 'Example Gym 000011112222', memo: 'import:11112222333344445555 sq:a123456789012345', stream_id: stream }));
    // A charge with no transaction id: its "tx:" group ends in the merchant's name, which is bank text
    add.run('anom:outlier:made-up-1', JSON.stringify({ merchant: 'Example Pay 000033334444', date: '2026-11-02', amount: 12 }));
    const tools = createMoneyTools({ configDir: t.dir });
    const read = () => {
      const text = tools.call('money_alerts', { view: 'untriaged', limit: 200 });
      return { text, groups: JSON.parse(text.slice(text.indexOf('\n') + 1)).groups };
    };
    const verdict = by => tools.call('money_triage', { ...by, verdict: 'suppress', confidence: 'low', reason: 'A made-up charge.' });

    const { text, groups } = read();
    const byKey = k => groups.find(g => g.candidates.some(c => c.key === k));
    const first = byKey(key('2026-10')), second = byKey(key('2026-11'));
    assert.equal(first.group, key('2026-10'));
    assert.equal(first.candidates[0].payload.stream_id, stream);
    assert.equal(first.candidates[0].payload.merchant, 'Example Gym …2222');
    assert.equal(first.candidates[0].payload.memo, 'import:…5555 sq:a…2345', 'bank text shaped like an id is still bank text');
    assert.equal(byKey('anom:outlier:made-up-1').group, 'anom:outlier:made-up-1', 'named by its key, not by the merchant');
    assert.ok(!text.includes('000011112222') && !text.includes('000033334444'));

    assert.match(verdict({ group: first.group }), /"candidates":1/);
    const alertId = second.candidates[0].alert_id;
    const said = verdict({ alert_id: alertId });
    assert.match(said, /"candidates":1/);
    assert.ok(said.includes(`"group":"${key('2026-11')}"`), said);
    assert.match(verdict({ alert_id: byKey('anom:outlier:made-up-1').candidates[0].alert_id }), /"candidates":1/);
    for (const k of [key('2026-10'), key('2026-11'), 'anom:outlier:made-up-1']) assert.equal(alertBy(t.db, k).verdict, 'suppress', k);

    // refusals: they name the id whole, and change nothing
    assert.ok(verdict({ alert_id: alertId }).error.includes('no unusual charge waiting'));
    assert.ok(verdict({ group: key('2026-11') }).error.includes(key('2026-11')));
    const rule = t.db.prepare("SELECT id FROM alerts WHERE tier='rule' LIMIT 1").get().id;
    assert.match(verdict({ alert_id: rule }).error, /is not an unusual charge/);
    assert.match(verdict({ alert_id: 1.5 }).error, /alert_id must be/);
    assert.match(verdict({}).error, /one of the two/);
    assert.match(verdict({ group: first.group, alert_id: alertId }).error, /one of the two/);
  } finally { t.cleanup(); }
});

// Value: protects=the way back: Done and answers on a Bulletin item resolving the alert through the M6 functions, and items taken down once their alert is resolved elsewhere; fails_when=Done doesn't dismiss, "It was me" doesn't dismiss, "it's normal" writes no rule, Not me resolves anything, or an item stays up after Vega resolved its alert; why_new=new; seam=the real chat's answer and closeNote, the real Bulletin's done and drop; no_claim=Vega's reply to the answer
test('Done and answers on the Bulletin resolve the alert (dismiss, normal); an alert resolved elsewhere takes its item down', () => {
  const t = setup();
  try {
    for (const g of ['fx-cafe-big', 'demo-00273', 'demo-00276']) triage.setVerdict(t.db, g, 'promote', 'high', 'Bigger than usual.');
    alerts.post(t.db, t.bulletin);

    const dup = itemFor(t, 'dup:demo-00274:demo-00275');
    assert.deepEqual(t.bulletin.done([dup.id]), { ok: true });
    assert.equal(alertBy(t.db, 'dup:demo-00274:demo-00275').resolution, 'dismissed', 'Done on a note: fine this once');

    const cafe = itemFor(t, 'anom:outlier:fx-cafe-big');
    assert.deepEqual(t.chat.answer(cafe.id, 'It was me'), { ok: true });
    assert.equal(alertBy(t.db, 'anom:outlier:fx-cafe-big').resolution, 'dismissed');
    assert.match(t.b.q.at(-1), /^\[User via app\] Q\d+: It was me/, 'Vega hears the answer too');

    const first = itemFor(t, 'anom:first:demo-00273');
    t.chat.answer(first.id, "It's normal there, I go every week", { typed: true });
    const a = alertBy(t.db, 'anom:first:demo-00273');
    assert.equal(a.resolution, 'normal');
    const rule = t.db.prepare('SELECT * FROM suppressions WHERE id=?').get(a.suppression_id);
    assert.equal(rule.kind, 'anomaly:first_merchant');
    assert.equal(rule.note, 'from the Bulletin');
    assert.equal(alertBy(t.db, 'anom:cat:demo-00273').resolution, 'normal', 'the whole transaction resolves together');

    const other = itemFor(t, 'anom:first:demo-00276');
    t.chat.answer(other.id, 'Not me');
    assert.equal(alertBy(t.db, 'anom:first:demo-00276').resolved_at, null, 'Not me leaves it open for Vega and the user');

    // Vega resolves one through money_resolve: its item comes down at the next routing
    const low = itemFor(t, 'low' + 'bal:demo-chk:2026-10-25 06:00:00');
    budgets.dismiss(t.db, alertBy(t.db, 'lowbal:demo-chk:2026-10-25 06:00:00').id);
    assert.equal(t.bulletin.isOpen(low.id), true);
    t.money.route();
    assert.equal(t.bulletin.isOpen(low.id), false);
    assert.equal(items(t.bulletin).find(i => i.id === low.id).status, 'dismissed');
    assert.equal(alertBy(t.db, 'lowbal:demo-chk:2026-10-25 06:00:00').resolution, 'dismissed', 'taking it down changes nothing more');
  } finally { t.cleanup(); }
});

// Value: protects=money in worded as a deposit, and its answers resolving the alert as a charge's do; fails_when=a deposit is called a charge or asks "Was it you?", "I expected it" doesn't dismiss, "Not expected" or "Not sure yet" resolves anything, "it's normal" writes no rule, or a charge's or a transfer's words change; why_new=a deposit was titled "An unusual charge"; seam=render, post and the real chat's answer; no_claim=the detector that writes the alert
test('money in is a deposit, as a note and as a question', () => {
  const render = (confidence, p, kind = 'anomaly:no_source') => alerts.render({ tier: 'anomaly', kind, verdict: 'promote', confidence, payload_json: JSON.stringify({ amount: -640, date: '2026-11-01', ...p }) });
  assert.deepEqual(render('low', { name: 'Lantern Supply' }), { title: 'An unusual deposit', text: '$640.00 from Lantern Supply, 1 November.' });
  assert.equal(render('low', {}).text, '$640.00 from a sender with no name, 1 November.');
  const q = render('high', { name: 'Lantern Supply' });
  assert.equal(q.title, 'A big deposit');
  assert.deepEqual(q.choices, ['I expected it', 'Not expected', 'Not sure yet']);
  assert.match(q.text, /^\$640\.00 from Lantern Supply, 1 November\. Were you expecting it\? If not, ask the bank or the sender about it before you spend it/);
  assert.doesNotMatch(q.text, /Was it you|card|freeze|charge/);

  // Money out, and transfers either way, read as they did
  assert.deepEqual(render('low', { amount: 640 }), { title: 'An unusual charge', text: '$640.00 at a charge with no name, 1 November.' });
  assert.deepEqual(render('high', { amount: 640, name: 'Lantern Supply' }), { title: 'A big charge', choices: ['It was me', 'Not me', 'Not sure yet'],
    text: "$640.00 at Lantern Supply, 1 November. Was it you? If it wasn't, call the number on the back of the card or the bank: I can't freeze it. If it's normal there, say so and I won't ask about it again." });
  for (const amount of [640, -640]) for (const c of ['low', 'high']) assert.equal(render(c, { amount, name: 'Lantern Supply' }, 'anomaly:unmatched_transfer').title, 'A transfer');
});

test('answers on a deposit: "I expected it" dismisses, "it\'s normal" writes the rule, anything else changes nothing', () => {
  const t = setup();
  try {
    const add = t.db.prepare("INSERT INTO alerts (tier, kind, key, account_id, payload_json, as_of, verdict, confidence) VALUES ('anomaly', 'anomaly:no_source', ?, 'demo-chk', ?, '2026-11-03 12:00:00', 'promote', 'high')");
    const answers = { 'I expected it': 'dismissed', "It's normal": 'normal', 'Not expected': null, 'Not sure yet': null,
      'Yes, it was expected': 'dismissed', "I don't think that was expected": null, 'I expected it next month, not now': null };
    const keys = Object.keys(answers);
    keys.forEach((a, i) => add.run(`anom:nosrc:in-${i}`, JSON.stringify({ name: `Lantern Supply ${i}`, amount: -640, date: '2026-11-02' })));
    alerts.post(t.db, t.bulletin);
    keys.forEach((answer, i) => {
      const key = `anom:nosrc:in-${i}`, item = itemFor(t, key);
      assert.equal(item.title, 'A big deposit');
      assert.deepEqual(t.chat.answer(item.id, answer, { typed: !alerts.DEPOSIT_CHOICES.includes(answer) }), { ok: true });
      assert.equal(alertBy(t.db, key).resolution, answers[answer], answer);
    });
  } finally { t.cleanup(); }
});

// Value: protects=bank text staying data on the Bulletin; fails_when=a merchant name's markdown marks reach the item's words; why_new=new; seam=render; no_claim=every Plaid field
test('bank text on an item is plain: no markdown marks or links from a merchant name', () => {
  const w = alerts.render({ tier: 'rule', kind: 'duplicate_charge', payload_json: JSON.stringify({ merchant: '**[click](http://x)** _now_', amount: 12, account: 'Card', mask: '1234', date_a: '2026-11-01', date_b: '2026-11-01' }) });
  assert.equal(w.text.startsWith('click(x) _now_, $12.00 on Card …1234, twice on 1 November.'), true, w.text);
});

// Value: protects=Vega's triage reason reaching the user whole; fails_when=the reason is clipped like bank text, or a cut one ends mid-word or looks finished; why_new=it was cut at 80 characters; seam=render and setVerdict's clip; no_claim=the Bulletin's own layout
test('a long triage reason renders whole; past the cap it is cut between words with an ellipsis', () => {
  const alert = reason => ({ tier: 'anomaly', kind: 'anomaly:first_merchant', verdict: 'promote', confidence: 'low', reason, payload_json: JSON.stringify({ merchant: 'Lantern Supply', amount: 412.5, date: '2026-11-01' }) });
  const long = 'This is the first charge from this shop on any of your accounts. '.repeat(5).slice(0, 299).trim().padEnd(300, 's');
  assert.equal(long.length, 300);
  assert.equal(alerts.render(alert(long)).text, `$412.50 at Lantern Supply, 1 November, the first time there. ${long}.`);
  assert.ok(alerts.render(alert('Is this **yours**?')).text.endsWith(' Is this yours?'), 'marks stripped, no period after a question');

  const cut = alerts.render(alert('lantern '.repeat(100))).text;
  assert.ok(cut.endsWith('lantern lantern…'), cut.slice(-40));
  assert.ok(triage.clipReason('lantern '.repeat(100)).length <= triage.MAX_REASON_CHARS);
});

// Value: protects=a short merchant name on an unusual charge, with no account holder's name from the bank's ACH line; fails_when=DES:/INDN:/ID: fields reach the item, or an alias set since the count is ignored; why_new=the raw bank string was shown; seam=render and post's tx_now lookup; no_claim=every bank's ACH format
test('an ACH merchant renders as a short name, and an alias set since the count wins', () => {
  const ach = 'ACME AUTOPAY DES:PAYMENT ID:XXXXXXXXXX12345 INDN:PAT EXAMPLE CO ID:ACMEAP WEB';
  const text = (kind, p) => alerts.render({ tier: 'anomaly', kind, verdict: 'promote', confidence: 'low', payload_json: JSON.stringify(p) }).text;
  assert.equal(text('anomaly:no_source', { name: ach, amount: 90 }), '$90.00 at ACME AUTOPAY.');
  assert.equal(text('anomaly:unmatched_transfer', { name: 'ACME AUTOPAY INDN:PAT EXAMPLE CO ID:ACMEAP', amount: 90 }), '$90.00 to ACME AUTOPAY.');
  assert.match(text('anomaly:recurring_changed', { merchant: ach }), /^ACME AUTOPAY usually charges/);
  assert.equal(text('anomaly:no_source', { name: 'Acme Autopay Des:Payment Id:123 Indn:Pat Example', amount: 90 }), '$90.00 at Acme Autopay.');
  assert.equal(text('anomaly:no_source', { name: 'ORIG CO NAME:ACME AUTOPAY ORIG ID:123 IND NAME:PAT EXAMPLE', amount: 90 }), '$90.00 at ACME AUTOPAY.');

  const t = setup();
  try {
    const a = alertBy(t.db, 'anom:first:demo-00273');
    const { name } = t.db.prepare('SELECT name FROM transactions WHERE transaction_id = ?').get(a.transaction_id);
    budgets.aliasSet(t.db, name, 'Lantern Supply');
    assert.equal(alerts.merchantNow(t.db, a), 'Lantern Supply');
    triage.setVerdict(t.db, a.transaction_id, 'promote', 'low', 'A first purchase there.');
    alerts.post(t.db, t.bulletin);
    assert.match(itemFor(t, a.key).text, / at Lantern Supply on /);
    assert.doesNotMatch(itemFor(t, a.key).text, /the first time there/, 'the new name may be a place you know');
  } finally { t.cleanup(); }
});

// Value: protects=no account holder's name or bank IDs on the duplicate, new-subscription, price-change and budget notes; fails_when=INDN:/ID: text from an ACH line reaches one of them, an alias set since the count is ignored, or one payee's ACH lines are listed apart in a budget's "mostly"; why_new=only unusual charges were trimmed; seam=render, post's tx_now lookup and budgetTop; no_claim=every bank's ACH format
const ACH = id => `ACME AUTOPAY DES:PAYMENT ID:${id} INDN:PAT EXAMPLE CO ID:ACMEAP WEB`;
const noBankFields = text => assert.doesNotMatch(text, /INDN|DES:|ID:|PAT EXAMPLE/i);
const ruleText = (kind, p, opts) => alerts.render({ tier: 'rule', kind, payload_json: JSON.stringify(p) }, opts).text;

test('a duplicate charge note names the payee, not the ACH line', () => {
  const text = ruleText('duplicate_charge', { merchant: ACH('111'), amount: 90, date_a: '2026-11-01', date_b: '2026-11-01' });
  assert.match(text, /^ACME AUTOPAY, \$90\.00 on an account, twice/);
  noBankFields(text);
});

test('a line whose holder name follows IND NAME alone is trimmed too', () => {
  const text = ruleText('duplicate_charge', { merchant: 'ORIG CO NAME:ACME AUTOPAY CO ENTRY DESCR:PAYMENT IND NAME:PAT EXAMPLE', amount: 90 });
  assert.match(text, /^ACME AUTOPAY, /);
  assert.doesNotMatch(text, /IND NAME|DESCR|PAT EXAMPLE/);
});

test('a new subscription note names the payee, not the ACH line', () => {
  const text = ruleText('new_recurring', { merchant: ACH('111'), amount: 90, frequency: 'MONTHLY', first_date: '2026-11-01' });
  assert.match(text, /^ACME AUTOPAY, \$90\.00 monthly/);
  noBankFields(text);
});

test('a price change note names the payee, not the ACH line', () => {
  const text = ruleText('recurring_price', { merchant: ACH('111'), old_amount: 80, amount: 90, date: '2026-11-01' });
  assert.match(text, /^ACME AUTOPAY went from \$80\.00 to \$90\.00/);
  noBankFields(text);
});

test('a posted duplicate or price change takes the name its transaction has now', () => {
  const t = setup();
  try {
    for (const key of ['dup:demo-00274:demo-00275', 'recprice:fx-streamly-2']) {
      const a = alertBy(t.db, key);
      t.db.prepare('UPDATE transactions SET name = ?, merchant_name = NULL WHERE transaction_id = ?').run(ACH('111'), a.transaction_id);
      assert.equal(alerts.merchantNow(t.db, a), ACH('111'));
    }
    budgets.aliasSet(t.db, ACH('111'), 'Lantern Supply');
    alerts.post(t.db, t.bulletin);
    assert.match(itemFor(t, 'dup:demo-00274:demo-00275').text, /^Lantern Supply, /);
    assert.match(itemFor(t, 'recprice:fx-streamly-2').text, /^Lantern Supply went from /);
  } finally { t.cleanup(); }
});

test('a budget note adds up one payee\'s ACH lines and names it once', () => {
  const t = setup();
  try {
    const a = t.db.prepare("SELECT * FROM alerts WHERE kind='budget_pace' ORDER BY id").all().find(x => alerts.budgetTop(t.db, x).length);
    const [first] = alerts.budgetTop(t.db, a);
    const ids = t.db.prepare('SELECT transaction_id FROM tx_now WHERE display = ?').all(first.merchant).map(r => r.transaction_id);
    assert.ok(ids.length > 1, 'the fixture has several charges from the biggest merchant');
    const set = t.db.prepare('UPDATE transactions SET name = ?, merchant_name = NULL WHERE transaction_id = ?');
    ids.forEach((id, i) => set.run(ACH(i), id));
    const top = alerts.budgetTop(t.db, a);
    assert.deepEqual(top.filter(x => x.merchant === 'ACME AUTOPAY'), [{ merchant: 'ACME AUTOPAY', total: first.total }]);
    const text = alerts.render(a, { top }).text;
    assert.match(text, /ostly ACME AUTOPAY \(/);
    noBankFields(text);
    noBankFields(alerts.render(a, { top: [{ merchant: ACH('111'), total: 5 }] }).text);
    // Lines with no payee before their fields stay apart
    ids.forEach((id, i) => set.run(`DES:PAYMENT ID:${i}`, id));
    const unnamed = alerts.budgetTop(t.db, a).filter(x => x.merchant === 'a merchant');
    assert.ok(unnamed.every(x => x.total < first.total), 'not summed into one');
  } finally { t.cleanup(); }
});

// --- the done-when on an imported database, through the real server ------------------------------------

function dropped() {
  const configDir = scratch();
  const dir = imp.importDir(configDir);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  copyFileSync(join(FIX, 'finnamon-demo.db'), join(dir, 'finnamon.db'));
  copyFileSync(join(FIX, 'finnamon-secrets.toml'), join(dir, 'secrets.toml'));
  writeFileSync(join(configDir, 'skill-installs.json'), JSON.stringify({ finance: { kind: 'builtin' } }));
  const db = new DatabaseSync(join(dir, 'finnamon.db'), { readOnly: true });
  const items = {};
  for (const it of db.prepare("SELECT item_id FROM items WHERE source='plaid'").all()) {
    items[it.item_id] = db.prepare('SELECT account_id, name, official_name, type, subtype, mask FROM accounts WHERE item_id=?').all(it.item_id).map(a => ({ ...a, balances: { current: 1000, available: 3000 } }));
  }
  const old = db.prepare('SELECT key FROM alerts').all().map(r => r.key);
  db.close();
  const tokens = secrets.parse(readFileSync(join(FIX, 'finnamon-secrets.toml'), 'utf8')).items;
  const known = {};
  for (const [itemId, token] of Object.entries(tokens)) if (items[itemId]) known[token] = { item_id: itemId, accounts: items[itemId] };
  const fp = createFakePlaid({ client_id: 'client-fixture-0001', secret: 'sandbox-secret-fixture', items: known });
  fp.on('/transactions/sync', b => page({ cursor: b.cursor || 'c1' }));
  return { configDir, fp, old };
}

// Value: protects=the done-when "an imported DB's old alerts never reach the Bulletin", and "a second run posts nothing new" through the real cycle; fails_when=any alert from the other Mac (open or not) is posted after Bring it over and its proving sync, a posted alert is older than sq_alerts_from, the proving sync's own alerts aren't posted, or a second count posts again; why_new=new; seam=the real server, M2's import, the timer's cycle with afterCycle, a fake Plaid; no_claim=real Plaid
test('Bring it over: the proving sync posts only its own new alerts, never the old ones, and a second count posts nothing', async () => {
  const { configDir, fp, old } = dropped();
  const plaid = createPlaid({ configDir, env: 'sandbox', fetch: fp.fetch });
  const app = await startServer({ configDir, port: 0, billion: false, money: { plaid, tickMs: 3600e3 } });
  const base = `http://127.0.0.1:${app.port}`;
  const own = { cookie: app.cookie, origin: base, 'X-Star-Quest': '1', 'Content-Type': 'application/json' };
  try {
    assert.ok(old.length >= 7, 'the other Mac left alerts behind, some still open');
    const r = await fetch(`${base}/api/money/import/run`, { method: 'POST', headers: own, body: '{}' });
    assert.equal(r.status, 200, await r.clone().text());
    const db = store.connect(store.dbPath(configDir));
    try {
      const from = Number(store.getState(db, 'sq_alerts_from'));
      assert.ok(from > 0);
      const posts = postsOf(db);
      assert.ok(posts.length > 0, 'the proving sync found something new (Rocket Mortgage has no token)');
      assert.ok(posts.every(p => p.alert_id > from), 'every posted alert is newer than the import');
      assert.ok(!posts.some(p => old.includes(p.key)), 'no alert from the other Mac');
      const view = app.bulletin.view().current.items;
      assert.ok(view.every(i => i.project === 'Money'));
      assert.equal(view.length, new Set(posts.map(p => p.bulletin_id)).size);
      const rocket = view.find(i => /Rocket Mortgage/.test(i.text));
      assert.equal(rocket?.kind, 'note', 'NO_TOKEN is a fault no new login fixes: a note');
      assert.match(rocket.text, /couldn't sync: the connection's key is missing \(NO_TOKEN\)/);
      const oldOpen = db.prepare('SELECT count(*) AS n FROM alerts WHERE id <= ? AND resolved_at IS NULL').get(from).n;
      assert.ok(Number(oldOpen) > 0, 'old open alerts exist, and stay off the Bulletin');

      const count = view.length;
      await app.moneyTimer.pauseFor(() => app.moneyTimer.prove());
      assert.equal(app.bulletin.view().current.items.length, count, 'a second count posts nothing new');
      assert.deepEqual(postsOf(db).map(p => p.alert_id), posts.map(p => p.alert_id));
    } finally { db.close(); }
  } finally { await app.close(); }
});
