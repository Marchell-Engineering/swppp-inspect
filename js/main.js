// SWPPP Inspect: the screens. Sign in -> sites -> the inspection form -> sign -> PDF -> upload queue.
// Everything is saved on the phone as it is typed; nothing needs signal until the upload.

import { kv, reports, blobs, persist, uid } from './store.js';
import { signIn, refreshConfig, flushQueue, askBackgroundUpload, backgroundPermission, trailNote, net, act, rememberBackend, historyPdf, qspSource, qspPhoto } from './api.js';
import { fetchForecast, fetchGauges, lastRain, classify, whatsDue, mergeSeen, unionSeen, typeReasons, eventText, localDate, fmtLocal } from './weather.js';
import { SECTIONS, ALL_QUESTIONS, TYPES, PHASES, PRIORITY_DAYS, NAL, shownSections, shownQuestions, TYPE_SECTIONS, LEADS, MISSED_REASONS } from './checklist.js';
import { shrinkPhoto, photoDataUrl, blobToDataUrl, where, exifGps, metres, SigPad } from './media.js';
import { buildPdf } from './pdf.js';
import { APP_VERSION } from './settings.js';
import { SEEN, NOTES, WEATHER_PICKS, DUMP_PICKS, money, mapUrl, walkPdfName, looseWalk, isLoose, seenGood, progressText, bankState, bankWords, walkedText, drawName, earlyFolder } from './bank.js';
import { Recorder, supported as canRecord, closeStale, clipKey, extFor, fmtSecs, totalSecs } from './voice.js';
import { h, segBtn } from './dom.js';
import { historyView, reportRow } from './history.js';
import { fillTest, testPhoto, testSignature, TEST_PHOTOS } from './selftest.js';
import { siteWindows, stormLine, stormHead, rainText, ageText, when, OLD_HOURS } from './rain.js';
import { OBS, POINTS, READ_KINDS, READ_AT, LOG_PICKS, newCreek, photoId, creekPdfName, creekMissing } from './creek.js';

const $app = document.getElementById('app');
const $title = document.getElementById('title');
const $back = document.getElementById('back');
const $jump = document.getElementById('jump');
const $net = document.getElementById('net');
const $toast = document.getElementById('toast');
const LOCAL = ['localhost', '127.0.0.1'].includes(location.hostname);
const HOUR = 3600e3;

let view = { name: 'boot' };
let cur = null;          // the open inspection: { rec, R, site }
let saveTimer = null;
let swWaiting = null;
let voiceRec = null;     // the voice recorder while a walk's Record is on (lives outside the cards, so a repaint keeps it)
const uploadNote = {};   // report id -> latest upload message

function toast(text, ms = 2600) {
  $toast.textContent = text;
  $toast.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => { $toast.hidden = true; }, ms);
}

function netBadge() {
  const off = !navigator.onLine;
  const weak = !off && net.fail_ms > net.ok_ms;
  $net.textContent = off ? 'No signal' : weak ? 'Weak signal' : 'Online';
  $net.className = 'top-net' + (off ? ' off' : weak ? ' weak' : '');
}

const shortDate = (ms, tz) => fmtLocal(ms, tz, { weekday: 'short', hour: undefined, minute: undefined });
// the SWPPP inspection and its couldn't-inspect record have the weather, the type and the checklist; a bank walk and a
// creek log have none of them
const swpppKind = (R) => !R.kind || R.kind === 'inspection' || R.kind === 'missed';
const swpppSite = (s) => !s.kind || s.kind === 'swppp';
const kindWord = (k) => (k === 'missed' ? 'record' : k === 'bank' ? 'walk notes' : k === 'creek' ? 'log' : 'report');
const shortTime = (ms, tz) => fmtLocal(ms, tz, { weekday: undefined, month: undefined, day: undefined });
const mdy = (iso) => { const [y, m, d] = iso.split('-').map(Number); return `${m}/${d}/${String(y).slice(2)}`; };
const md = (iso) => mdy(iso).replace(/\/\d+$/, '');
// 'Wed 12/9'
const dayMd = (ms, tz) => fmtLocal(ms, tz, { weekday: 'short', month: 'numeric', day: 'numeric', hour: undefined, minute: undefined }).replace(',', '');
const addDays = (iso, n) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

// ---------------------------------------------------------------------------------------------
// navigation (the phone's back button works through history)

// leaving the walk's screen stops a recording; what was said is already saved
function stopVoice() {
  if (voiceRec && voiceRec.state === 'recording') voiceRec.stop();
  voiceRec = null;
}

function go(v, replace = false) {
  if (!(v.name === 'inspect' && view.name === 'inspect' && v.id === view.id)) stopVoice();
  view = v;
  if (replace) history.replaceState(v, '');
  else history.pushState(v, '');
  render();
}

window.addEventListener('popstate', (e) => {
  stopVoice();
  if (cur) saveNow();
  view = e.state || { name: 'home' };
  render();
});

async function render() {
  window.scrollTo(0, 0);
  $jump.hidden = true;
  $back.hidden = true;
  if (view.name === 'signin') return renderSignIn();
  if (view.name === 'home') return renderHome();
  if (view.name === 'inspect') return renderInspect(view.id);
  if (view.name === 'done') return renderDone(view.id);
  if (view.name === 'history') return renderHistory(view.id);
  if (view.name === 'rain') return renderRain();
}

$back.addEventListener('click', () => history.back());

// ---------------------------------------------------------------------------------------------
// sign in

// A sign-in link: the app's address with #join=<code> (tools/sign_in_link.py; Brandon 11/5). The code sits after the #, so
// it never reaches the web host; boot() takes it off the address bar right away. The box takes a pasted link too.
function joinCode(text) {
  const m = /[#&?]join=([^&\s]+)/.exec(text || '');
  if (!m) return null;
  try { return decodeURIComponent(m[1]); } catch (e) { return m[1]; }
}
let pendingJoin = null;

function renderSignIn(error) {
  cur = null;
  $title.textContent = 'SWPPP Inspect';
  const input = h('input', { type: 'password', autocomplete: 'off', inputmode: 'text', placeholder: 'Inspector code' });
  const btn = h('button', { class: 'btn primary block big' }, 'Sign in');
  const msg = h('p', { class: 'hint' }, error || 'Enter the code Brandon gave you. You only do this once on this phone.');
  btn.addEventListener('click', async () => {
    if (!input.value.trim()) return;
    btn.disabled = true;
    btn.textContent = 'Signing in…';
    try {
      const out = await signIn(joinCode(input.value) || input.value);
      // the storms the script knows (other phones, the laptop's record), so the first report has them too
      for (const site of out.sites) await kv.set('seen:' + site.id, unionSeen(await kv.get('seen:' + site.id), site.qpes || []));
      go({ name: 'home' }, true);
      prefetchWeather();
    } catch (e) {
      btn.disabled = false;
      btn.textContent = 'Sign in';
      msg.textContent = navigator.onLine ? `That didn't work: ${e.message}` : 'Signing in needs signal. Try again once you have some.';
      msg.style.color = 'var(--red)';
    }
  });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') btn.click(); });
  $app.replaceChildren(h('div', { class: 'signin' },
    h('img', { src: 'img/logo.png', alt: 'Marchell Engineering' }),
    h('div', { class: 'card' }, h('h2', {}, 'SWPPP inspections'), input, h('div', { style: 'height:10px' }), btn, msg),
  ));
  if (pendingJoin) {   // came in on a sign-in link: nothing to type
    input.value = pendingJoin;
    pendingJoin = null;
    btn.click();
  }
}

// ---------------------------------------------------------------------------------------------
// home: the sites, anything waiting to upload, recent reports

// the one-tap upload test (card 411), on the TEST site only; it waits for any report still uploading, so the
// test's trail is its own
function testButton(site, waiting) {
  const btn = h('button', { class: 'btn ghost block', style: 'margin-top:6px', disabled: !!waiting }, waiting ? 'Send a test report (once the upload above is done)' : 'Send a test report');
  btn.addEventListener('click', () => sendTestReport(site, btn));
  return btn;
}

async function renderHome() {
  cur = null;
  const cfg = await kv.get('config');
  if (!cfg) return go({ name: 'signin' }, true);
  $title.textContent = 'SWPPP Inspect';
  const all = (await reports.all()).sort((a, b) => b.created_ms - a.created_ms);
  const waiting = all.filter((r) => r.status === 'signed');
  const drafts = all.filter((r) => r.status === 'draft');
  const done = all.filter((r) => r.status !== 'draft').slice(0, 12);
  const out = [];

  if (swWaiting) {
    out.push(h('div', { class: 'banner blue row' }, h('span', { class: 'grow' }, 'A new version of the app is ready.'),
      h('button', { class: 'btn sm primary', onclick: () => swWaiting.postMessage('skipWaiting') }, 'Update')));
  }
  if (waiting.length) {
    const note = waiting.map((r) => uploadNote[r.id]).filter(Boolean)[0];
    out.push(h('div', { class: 'banner amber' },
      h('div', { class: 'row' },
        h('strong', { class: 'grow' }, `${waiting.length} report${waiting.length > 1 ? 's' : ''} waiting to upload`),
        h('button', { class: 'btn sm', onclick: () => flush(true) }, 'Upload now')),
      h('div', { class: 'small' }, note || 'They go up on their own once the phone has signal. Open the app when you have bars.')));
  }
  // Brave turns down Background Sync and seldom delivers the alerts (12/8: his Pixel's copy was installed from Brave)
  if (navigator.brave) out.push(h('div', { class: 'banner amber', id: 'brave-note' }, "Alerts and background uploads don't work in Brave. Use the Chrome copy."));

  if (drafts.length) {
    out.push(h('div', { class: 'card' }, h('h2', {}, 'In progress'),
      h('ul', { class: 'list' }, drafts.map((r) => {
        const del = h('button', { class: 'btn sm ghost danger' }, 'Delete');
        del.addEventListener('click', async () => {
          if (del.dataset.armed) {
            await deleteReport(r);
            renderHome();
          } else {
            del.dataset.armed = '1';
            del.textContent = 'Tap again to delete';
          }
        });
        return h('li', {},
          h('div', { class: 'grow' }, h('div', { style: 'font-weight:650' }, r.data.site.name),
            h('div', { class: 'sub' }, r.data.revises ? `Correction of the ${mdy(r.data.date)} ${r.data.kind === 'missed' ? 'report' : kindWord(r.data.kind)}` : `Started ${fmtLocal(r.data.started_ms, r.data.tz)}`)),
          del,
          h('button', { class: 'btn sm primary', onclick: () => go({ name: 'inspect', id: r.id }) }, 'Resume'));
      }))));
  }

  const strip = await rainStrip(cfg);
  if (strip) out.push(strip);
  // The sites (Brandon, 12/8: "a better homepage with just the inspections that are actually due shown up", and the
  // bank walks "kind of like their own category"). Due now: a full card for each SWPPP site with something urgent and
  // each bank walk owed. Then the bank walks, the SWPPP sites not due, and the creek and test sites, one folded row each
  // that opens to its card. Each site shows once.
  const dueNow = [];
  const banks = [];
  const swppps = [];
  const others = [];
  let nextDue = null;   // the soonest weekly among the sites not due: { site, ms }
  for (const site of cfg.sites) {
    const tz = site.tz || 'America/Los_Angeles';
    const today = localDate(Date.now(), tz);
    if (site.kind === 'bank') {
      const st = bankState(site);
      const words = bankWords(st, { today, me: cfg.inspector.short });
      const full = bankSiteCard(site, st, words);
      if (st.state === 'owed') dueNow.push(full);
      else banks.push(foldRow(site, words.badge, words.line, full));
      continue;
    }
    if (site.kind === 'creek') {
      const l = site.last || {};
      const line = l.date ? `Last log ${md(l.date)} ${l.inspector || ''}${l.water === 'no' ? ', creek dry' : l.water === 'yes' ? ', water in it' : ''}` : 'No log on file yet.';
      others.push(foldRow(site, { text: 'Creek log', tone: 'blue' }, line, creekSiteCard(site)));
      continue;
    }
    if (!swpppSite(site)) continue;   // a kind this version doesn't know (the script holds those back anyway)
    const wx = await kv.get('wx:' + site.id);
    const chips = [];
    const open = site.open_items || [];
    const late = open.filter((x) => x.due && x.due < today).length;
    if (site.trial) chips.push(h('span', { class: 'chip blue' }, 'Trial: ComplianceGo is still the record'));
    if (site.last && site.last.date) chips.push(h('span', { class: 'chip' }, `Last: ${mdy(site.last.date)} ${site.last.inspector || ''}`));
    if (open.length) chips.push(h('span', { class: 'chip ' + (late ? 'red' : 'amber') }, `${open.length} open item${open.length > 1 ? 's' : ''}${late ? `, ${late} late` : ''}`));
    if (wx && wx.forecast) {
      const f = wx.forecast;
      const age = Math.round((Date.now() - wx.forecast.fetched_ms) / HOUR);
      if (f.qpes.length) chips.push(h('span', { class: 'chip red' }, `QPE ${shortDate(f.qpes[0].start_ms, f.tz)}, ${f.qpes[0].total.toFixed(2)}"`));
      else chips.push(h('span', { class: 'chip ' + (f.status === 'rain' ? 'amber' : 'green') }, f.status === 'rain' ? 'Rain in forecast' : 'Dry forecast'));
      if (age >= 3) chips.push(h('span', { class: 'chip' }, `weather ${age} h old`));
    }
    const due = whatsDue(Date.now(), wx && wx.forecast, await kv.get('seen:' + site.id), site.last, tz);
    const full = h('div', { class: 'card site' },
      h('div', { class: 'name' }, site.name),
      h('div', { class: 'meta' }, mapLink(site), [site.wdid ? `WDID ${site.wdid}` : '', site.risk_level ? `Risk Level ${site.risk_level}` : ''].filter(Boolean).map((t) => ' · ' + t).join('')),
      h('ul', { class: 'due' }, due.map((d) => h('li', { class: d.urgent ? 'urgent' : '' }, d.text,
        d.qsp && cfg.inspector.role !== 'qsp' ? h('span', { class: 'sub' }, ' (a QSP does this one)') : null))),
      h('div', { class: 'chips' }, chips),
      h('button', { class: 'btn primary block', onclick: () => startInspection(site) }, 'Start inspection'),
      historyButton(site),
      site.test ? testButton(site, waiting.length) : null,
      missedButton(site));
    if (site.test) {
      others.push(foldRow(site, { text: 'Test', tone: '' }, site.last && site.last.date ? `For trying things out. Last ${md(site.last.date)} ${site.last.inspector || ''}`.trim() : 'For trying things out.', full, site.name));
      continue;
    }
    if (due.some((d) => d.urgent)) {
      dueNow.push(full);
      continue;
    }
    const byMs = site.last && site.last.date ? Date.parse(addDays(site.last.date, 7) + 'T12:00:00Z') : null;
    if (byMs !== null && (!nextDue || byMs < nextDue.ms)) nextDue = { site, ms: byMs };
    const line = [byMs !== null ? `Weekly due by ${dayMd(byMs, tz)}` : due[0] ? due[0].text : '',
      site.last && site.last.date ? `last ${md(site.last.date)} ${site.last.inspector || ''}`.trim() : '',
      open.length ? `${open.length} open item${open.length > 1 ? 's' : ''}` : ''].filter(Boolean).join(' · ');   // the badge says how many are late
    swppps.push(foldRow(site, late ? { text: `${late} item${late > 1 ? 's' : ''} late`, tone: 'red' } : { text: 'Not due yet', tone: 'green' }, line, full));
  }
  out.push(h('h2', { class: 'sec' }, 'Due now'));
  if (dueNow.length) out.push(...dueNow);
  else {
    out.push(h('div', { class: 'card nothing-due' }, h('strong', {}, 'Nothing due right now.'),
      nextDue ? h('div', { class: 'sub' }, `Next: ${nextDue.site.short_name || nextDue.site.name} weekly, by ${dayMd(nextDue.ms, nextDue.site.tz || 'America/Los_Angeles')}.`) : null));
  }
  if (banks.length) out.push(h('h2', { class: 'sec' }, 'Bank walks'), h('div', { class: 'card folds' }, banks));
  if (swppps.length) out.push(h('h2', { class: 'sec' }, 'SWPPP sites'), h('div', { class: 'card folds' }, swppps));
  if (others.length) out.push(h('h2', { class: 'sec' }, 'Other sites'), h('div', { class: 'card folds' }, others));

  const alerts = await alertsCard(cfg);
  if (alerts) out.push(alerts);

  if (done.length) {
    out.push(h('div', { class: 'card' }, h('h2', {}, 'Reports on this phone'),
      h('ul', { class: 'list' }, done.map((r) => h('li', {},
        h('div', { class: 'grow' }, h('div', { style: 'font-weight:650' }, `${r.data.site.name}`),
          h('div', { class: 'sub' }, `${mdy(r.data.date)} · ${r.data.kind === 'bank' ? `${r.data.draw && r.data.draw.pr ? `PR#${r.data.draw.pr} ` : ''}bank walk` : r.data.kind === 'creek' ? 'creek log' : r.data.types.map((t) => TYPES.find((x) => x.id === t).label).join(', ')}${r.data.revision ? ` · Rev ${r.data.revision}` : ''}`)),
        superseded(r, all) ? h('span', { class: 'chip' }, 'Corrected') : h('span', { class: 'chip ' + (r.status === 'filed' ? 'green' : 'amber') }, r.status === 'filed' ? 'Filed' : 'Waiting'),
        h('button', { class: 'btn sm', onclick: () => go({ name: 'done', id: r.id }) }, 'Open'))))));
  }

  const signOut = h('button', { class: 'btn sm ghost' }, 'Sign out');
  signOut.addEventListener('click', async () => {
    if (waiting.length) return toast('Upload the waiting reports before signing out.');
    if (!signOut.dataset.armed) {
      signOut.dataset.armed = '1';
      signOut.textContent = 'Tap again to sign out';
      return;
    }
    await alertsOff().catch(() => {});
    await kv.del('code');
    await kv.del('config');
    go({ name: 'signin' }, true);
  });
  out.push(h('p', { class: 'hint', style: 'text-align:center' },
    `Signed in as ${cfg.inspector.name}, ${cfg.inspector.title} · v${APP_VERSION} `, signOut));
  // a late refresh (the config sync on open) can finish after a Start tap has opened a form: it leaves the form be
  // rather than painting the sites over it (12/2, 0.3.5)
  if (view.name !== 'home') return;
  // a repaint (the weather pull, the config sync) keeps the rows he opened open
  const opened = new Set([...$app.querySelectorAll('details.fold[open]')].map((d) => d.dataset.site));
  $app.replaceChildren(...out);
  for (const d of $app.querySelectorAll('details.fold')) if (opened.has(d.dataset.site)) d.open = true;
}

// ---------------------------------------------------------------------------------------------
// rain windows (Brandon, 12/23): "an at-a-glance of what the windows are for pre, during, and post-rain inspections."
// A strip at the top of the home screen, one line per storm at each SWPPP site; a tap opens every window. Both draw from
// what the phone last saved (js/rain.js), so they read with no signal and say how old the forecast is.

async function rainSites(cfg) {
  const now = Date.now();
  const out = [];
  for (const site of cfg.sites.filter((s) => swpppSite(s) && !s.test)) {
    const tz = site.tz || 'America/Los_Angeles';
    const wx = await kv.get('wx:' + site.id);
    out.push({ site, tz, now, ...siteWindows(now, wx && wx.forecast, await kv.get('seen:' + site.id), site.last, tz) });
  }
  return out;
}

// the forecast's age over all the sites, by the oldest pull; { text, old } for the strip
function rainAge(sites) {
  const ages = sites.map((x) => x.age_ms).filter((a) => a !== null);
  const off = !navigator.onLine;
  if (!ages.length) return { text: off ? 'No signal' : '', old: off };
  const oldest = Math.max(...ages);
  return { text: `${off ? 'No signal, forecast' : 'Forecast'} ${ageText(oldest)}`, old: off || oldest >= OLD_HOURS * HOUR };
}

async function rainStrip(cfg) {
  const sites = await rainSites(cfg);
  if (!sites.length) return null;
  const age = rainAge(sites);
  return h('button', { class: 'card rain-strip', id: 'rain-strip', onclick: () => go({ name: 'rain' }) },
    h('span', { class: 'rain-top' }, h('span', { class: 'rain-title' }, 'Rain windows'), h('span', { class: 'sub small' + (age.old ? ' rain-old' : '') }, age.text)),
    sites.map((x) => h('span', { class: 'rain-site' },
      h('span', { class: 'rain-name' }, x.site.short_name || x.site.name),
      h('span', { class: 'rain-lines' }, x.storms.length
        ? x.storms.map((s) => h('span', { class: [s.pre, ...s.during, s.post].some((w) => w && w.tag === 'due') ? 'due-now' : '' }, stormLine(s, x.now, x.tz)))
        : h('span', { class: 'sub' }, x.none)))));
}

// the strip or the screen again, when the signal or the clock has moved and nothing else has
async function paintRain() {
  if (view.name === 'rain') return renderRain();
  const strip = view.name === 'home' && document.getElementById('rain-strip');
  const cfg = strip && await kv.get('config');
  const fresh = cfg && await rainStrip(cfg);
  if (fresh && strip.isConnected) strip.replaceWith(fresh);
}

// one kind of inspection: its name, a chip when it is due or done, and its window (or windows: only the first can be open)
function windowRow(label, windows, note, done) {
  const { tag } = windows[0];
  return h('div', { class: 'win' },
    h('div', { class: 'win-head' }, h('span', { class: 'grow' }, label),
      tag ? h('span', { class: 'chip ' + (tag === 'due' ? 'red' : 'green') }, tag === 'due' ? 'Due now' : done) : null),
    windows.map((w) => h('div', { class: 'win-time' + (w.tag ? ' open' : '') }, w.text)),
    note ? h('div', { class: 'sub small' }, note) : null);
}

async function renderRain() {
  const cfg = await kv.get('config');
  if (!cfg) return go({ name: 'signin' }, true);
  const sites = await rainSites(cfg);
  if (view.name !== 'rain') return;
  cur = null;
  $title.textContent = 'Rain windows';
  $back.hidden = false;
  const qsp = cfg.inspector.role === 'qsp';
  const btn = h('button', { class: 'btn block' }, 'Refresh');
  btn.addEventListener('click', () => refreshRain(btn));
  $app.replaceChildren(
    navigator.onLine ? '' : h('div', { class: 'banner amber' }, 'No signal. These windows come from the last forecast saved on this phone.'),
    ...sites.map((x) => {
      const { site, tz, now } = x;
      const span = (w) => `${when(w.from_ms, tz)} to ${when(w.to_ms, tz)}`;
      const did = site.last && site.last.date ? `Done ${md(site.last.date)}` : 'Done';
      return h('section', { class: 'card rain-card', 'data-site': site.id },
        h('h2', {}, site.short_name || site.name),
        x.age_ms === null ? null : h('div', { class: 'sub small' + (x.age_ms >= OLD_HOURS * HOUR ? ' rain-old' : '') },
          `NWS forecast pulled ${fmtLocal(now - x.age_ms, tz)}, ${ageText(x.age_ms)}`),
        x.storms.length ? x.storms.map((s) => h('div', { class: 'storm' },
          h('div', { class: 'storm-head' }, stormHead(s, tz)),
          rainText(s) ? h('div', { class: 'sub' }, rainText(s)) : null,
          s.pre ? windowRow('Pre-storm', [{ ...s.pre, text: span(s.pre) }], qsp ? '' : 'A QSP does this one.', did) : null,
          s.during.length ? windowRow('During storm', s.during.map((w) => ({ ...w, text: span(w) })),
            s.during.length > 1 ? 'One inspection in each 24 hours.' : 'One inspection.', 'Inspected today') : null,
          windowRow('Post-storm', [{ ...s.post, text: span(s.post) }], 'Only if the site gauge caught 0.5" or more.', did)))
          : h('div', { class: 'rain-none' }, x.none));
    }),
    btn,
    h('button', { class: 'btn block', style: 'margin-top:8px', onclick: () => go({ name: 'home' }) }, 'Back to sites'));
}

async function refreshRain(btn) {
  if (!navigator.onLine) return toast('No signal: showing the last saved forecast.');
  btn.disabled = true;
  btn.textContent = 'Pulling the forecast…';
  const cfg = await kv.get('config');
  const got = await Promise.all(cfg.sites.filter((s) => swpppSite(s) && !s.test).map((s) => pullWeather(s).catch(() => null)));
  if (got.some((x) => !x || !x.fresh)) toast("Couldn't get a new forecast for every site. The saved one still shows.");
  if (view.name === 'rain') renderRain();
}

// Refresh the site list, sending this phone's storms and taking everyone else's back.
async function syncConfig() {
  const cfg = await kv.get('config');
  const seen = {};
  for (const site of (cfg && cfg.sites) || []) if (swpppSite(site)) seen[site.id] = (await kv.get('seen:' + site.id)) || [];
  const out = await refreshConfig(seen);
  if (out) for (const site of out.sites) await kv.set('seen:' + site.id, unionSeen(seen[site.id], site.qpes || []));
  return out;
}

async function deleteReport(r) {
  for (const p of r.data.photos) await blobs.del(`photo:${r.id}:${p.id}`);
  await blobs.del(`sig:${r.id}`);
  await blobs.del(`pdf:${r.id}`);
  await reports.del(r.id);
}

// Pull the forecast and the gauges for every site while there's signal, so a site with none still has them.
async function prefetchWeather() {
  const cfg = await kv.get('config');
  if (!cfg || !navigator.onLine) return;
  let changed = false;
  for (const site of cfg.sites.filter(swpppSite)) {
    const old = await kv.get('wx:' + site.id);
    if (old && old.forecast && Date.now() - old.forecast.fetched_ms < 45 * 60e3) continue;
    const wx = await pullWeather(site).catch(() => null);
    if (wx && wx.forecast) changed = true;
  }
  if (changed && view.name === 'home') renderHome();
  if (changed && view.name === 'rain') renderRain();
}

async function pullWeather(site, timeoutMs = 20000) {
  const tz = site.tz || 'America/Los_Angeles';
  const now = Date.now();
  const limit = (p) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timed out')), timeoutMs))]);
  const [forecast, gauges] = await Promise.all([
    limit(fetchForecast(site, now)).catch(() => null),
    limit(fetchGauges(site, now, tz)).catch(() => null),
  ]);
  if (forecast || gauges) net.ok_ms = Date.now();
  else net.fail_ms = Date.now();
  netBadge();
  const old = (await kv.get('wx:' + site.id)) || {};
  const wx = { forecast: forecast || old.forecast || null, gauges: gauges || old.gauges || null };
  await kv.set('wx:' + site.id, wx);
  if (forecast) {
    // remember every QPE seen forecast, for the post-QPE call after it drops off the forecast
    await kv.set('seen:' + site.id, mergeSeen(await kv.get('seen:' + site.id), forecast.fetched_ms, forecast.qpes, forecast.bins));
  }
  return { ...wx, fresh: !!forecast };
}

// ---------------------------------------------------------------------------------------------
// starting an inspection

async function startInspection(site, kind = 'inspection') {
  if (site.kind === 'bank') return startBankWalk(site);
  if (site.kind === 'creek') return startCreekLog(site);
  const rec = await newDraft(site, kind);
  go({ name: 'inspect', id: rec.id });
  where().then((g) => keepFix(rec.id, g));
}

// a new inspection or couldn't-inspect record for a site, saved on the phone as a draft
async function newDraft(site, kind) {
  const cfg = await kv.get('config');
  const now = Date.now();
  const tz = site.tz || 'America/Los_Angeles';
  const id = uid();
  const last = site.last || {};
  const R = {
    id,
    kind,
    app_version: APP_VERSION,
    tz,
    site: {
      id: site.id, name: site.name, address: site.address, wdid: site.wdid, risk_level: site.risk_level,
      permit: site.permit || {}, lat: site.lat, lon: site.lon,
      trial: !!site.trial, test: !!site.test, email_to: site.email_to === undefined ? null : site.email_to,
    },
    inspector: { ...cfg.inspector },
    started_ms: now,
    opened_ms: now,   // when Start was tapped; started_ms is the walk's start, which the inspector can set (card 652)
    finished_ms: null,
    date: localDate(now, tz),
    gps: null,
    types: ['weekly'],
    types_touched: false,
    storm_gauge_in: '',
    forecast_checked: false,
    weather: { forecast: null, gauges: null, note: 'Pulling the forecast…' },
    answers: Object.fromEntries((last.na || []).filter((id) => ALL_QUESTIONS.some((q) => q.id === id && q.options.includes('na'))).map((id) => [id, 'na'])),
    na_from_last: (last.na || []).slice(),
    notes: {},
    site_info: {
      phase: last.phase || '', activities: last.activities || '', area: last.area || '', completed: '',
      weather_today: '', gauge_in: '', event: '', event_auto: true, comments: '',
    },
    carried: (site.open_items || []).map((x) => ({ ...x, status: null, closed_on: '', close_note: '' })),
    items: [],
    photos: [],
    sampling: null,
    signature: null,
    vehicle: null,
  };
  await sameDayVehicle(R);
  if (kind === 'missed') {
    // Couldn't inspect (Att. D III.B.1): the reason and the story, for the Annual Report (III.B.2)
    Object.assign(R, { answers: {}, na_from_last: [], carried: [], items: [], missed: { reason: '', explain: '' } });
  }
  const rec = { id, site_id: site.id, status: 'draft', created_ms: now, updated_ms: now, data: R, files: [], meta: { pdf_name: site.pdf_name } };
  await reports.put(rec);
  return rec;
}

// The one-tap upload test on the TEST site (Brandon 12/2, card 411; selftest.js): a weekly filled in the good way,
// made-up photos and signature, signed through the same steps as Sign & finish and queued. He swipes the app away.
async function sendTestReport(site, btn) {
  btn.disabled = true;
  btn.textContent = 'Making the test report…';
  try {
    const rec = await newDraft(site, 'inspection');
    const R = rec.data;
    fillTest(R);
    for (let n = 1; n <= TEST_PHOTOS; n++) {
      const id = uid().slice(0, 8);
      await blobs.put(`photo:${rec.id}:${id}`, await testPhoto(n, TEST_PHOTOS));
      R.photos.push({ id, ref: 'site', caption: `Test photo ${n}`, taken_ms: Date.now(), gps: null });
    }
    await sealReport(rec, R, await testSignature());
    go({ name: 'done', id: rec.id }, true);
    flush();
  } catch (e) {
    btn.disabled = false;
    btn.textContent = 'Send a test report';
    toast('Something went wrong making the test report: ' + e.message, 6000);
    console.error(e);
  }
}

// the phone's fix after Start. Once the inspector has put the report on the site's own point (a write-up away
// from the site, card 652), a late fix is kept beside it, never over it.
function keepFix(id, g, tries = 0) {
  if (!g) return;
  // a fix the phone had cached comes back before the new report's screen is drawn: wait a moment for it (12/2)
  if ((!cur || cur.R.id !== id) && tries < 20) { setTimeout(() => keepFix(id, g, tries + 1), 250); return; }
  if (!cur || cur.R.id !== id) return;
  if (cur.R.gps && cur.R.gps.set === 'site') cur.R.gps_phone = g;
  else cur.R.gps = g;
  save();
  if (document.getElementById('card-when')) repaint(['when']);
}

// whose vehicle (Brandon, 10/31): one tap at sign-off for an inspector set up to be asked; it feeds his bill
// (own car) or Brandon's miles bill (the truck). A second site the same day (a bank walk on the SWPPP loop
// too) starts with the first one's answer.
async function sameDayVehicle(R) {
  if (!asksVehicle(R)) return;
  const sameDay = (await reports.all()).filter((x) => x.status !== 'draft' && x.data.date === R.date && x.data.vehicle
    && x.data.inspector.id === R.inspector.id).sort((a, b) => b.data.finished_ms - a.data.finished_ms)[0];
  if (sameDay) Object.assign(R, { vehicle: sameDay.data.vehicle, vehicle_from: sameDay.data.site.name });
}

// A PACS bank walk (Brandon, 11/4): walked against the draw on the site card, which comes along in the
// record so the notes say which draw they checked. `mode` 'early' (12/8) walks the next PR ahead of its package: no
// billing to check, filed to that PR's own month folder ('26.12 PR20'), the draw it follows named as the last visit.
async function startBankWalk(site, mode = 'draw') {
  const cfg = await kv.get('config');
  const now = Date.now();
  const tz = site.tz || 'America/Los_Angeles';
  const id = uid();
  const st = bankState(site);
  const early = mode === 'early' && !!st.next;
  const date = localDate(now, tz);
  const d = early
    ? { pr: st.next, label: 'Package not in yet', folder: earlyFolder(date, st.next), amount: null, work_dates: '', ask: '', items: [], not_walked: [],
      // the newest walk: an earlier early walk of this same PR (Emerald's PR#20, 12/7) before the loaded draw's
      last_visit: st.ahead ? `PR#${st.next}, ${walkedText(st.ahead)}, before its package` : st.walk ? `${drawName(st.pr, st.label)}, ${walkedText(st.walk)}` : (site.draw && site.draw.last_visit) || '' }
    : site.draw || {};
  const R = {
    id,
    kind: 'bank',
    app_version: APP_VERSION,
    tz,
    site: {
      id: site.id, kind: 'bank', name: site.name, short_name: site.short_name || '', address: site.address, lat: site.lat, lon: site.lon,
      client: site.client || '', lender: site.lender || '', scope: site.scope || '', contact: site.contact || null,
      trial: false, test: !!site.test, email_to: null,
    },
    draw: {
      pr: d.pr || '', label: d.label || '', folder: d.folder || '', amount: d.amount === undefined ? null : d.amount,
      work_dates: d.work_dates || '', last_visit: d.last_visit || '', ask: d.ask || '',
      // for the banner at the top of the walk (12/8): an early walk, the day the package came, or the walk before this one
      ...(early ? { early: true } : { in: d.in || '', again: st.walk ? walkedText(st.walk, cfg.inspector.short) : '' }),
    },
    inspector: { ...cfg.inspector },
    started_ms: now,
    opened_ms: now,   // when Start was tapped; started_ms is the walk's start, which the inspector can set (card 652)
    finished_ms: null,
    date,
    gps: null,
    types: [],
    answers: {},
    notes: {},
    carried: [],
    items: [],
    billed: (d.items || []).map((x) => ({
      id: x.id, area: x.area || '', work: x.work || '', billed: x.billed === undefined ? null : x.billed,
      budget: x.budget === undefined ? null : x.budget, to_date: x.to_date === undefined ? null : x.to_date, about: x.about || '',
      seen: null, note: '',
    })),
    // the draw's lines not walked (services and temporary items, Brandon 11/17: "don't include any of the soft cost
    // stuff"): kept so the PDF still adds up to the draw
    not_walked: (d.not_walked || []).map((x) => ({ work: x.work || '', billed: x.billed === undefined ? null : x.billed })),
    walk: { met: '', phone_with: '', weather: '', pct: '', ...Object.fromEntries(NOTES.map((n) => [n.id, ''])), ...(looseWalk(cfg.inspector) ? { form: 'loose', dump: '' } : {}) },
    voice: [],
    photos: [],
    signature: null,
    vehicle: null,
  };
  await sameDayVehicle(R);
  const rec = { id, site_id: site.id, status: 'draft', created_ms: now, updated_ms: now, data: R, files: [], meta: { pdf_name: site.pdf_name } };
  await reports.put(rec);
  go({ name: 'inspect', id });
  where().then((g) => keepFix(id, g));
  // the weather line starts from the NWS current conditions when there's signal; the walker can type over it
  if (navigator.onLine) {
    pullWeather(site, 12000).then((wx) => {
      const c = wx && wx.forecast && wx.forecast.current;
      if (!c || !cur || cur.R.id !== id || cur.R.walk.weather || cur.R.when_by_hand) return;
      cur.R.walk.weather = `${c.temp}°${c.unit}, ${c.short}`;
      cur.R.walk.weather_auto = cur.R.walk.weather;
      save();
      // in place, so a box the walker is typing in keeps its focus
      const el = document.getElementById('walk-weather');
      if (el && !el.value) el.value = cur.R.walk.weather;
    }).catch(() => {});
  }
}

// A creek water quality monitoring log (Brandon, 12/2): the day's activity, whether there is water at the work, what
// was seen upstream and downstream, any diversion or dewatering, any discharge. The creek and what it is monitored
// under come along from the site (`creek`), so the log says them.
async function startCreekLog(site) {
  const cfg = await kv.get('config');
  const now = Date.now();
  const tz = site.tz || 'America/Los_Angeles';
  const id = uid();
  const R = {
    id,
    kind: 'creek',
    app_version: APP_VERSION,
    tz,
    site: {
      id: site.id, kind: 'creek', name: site.name, short_name: site.short_name || '', address: site.address, lat: site.lat, lon: site.lon,
      wdid: site.wdid || '', client: site.client || '', scope: site.scope || '', contact: site.contact || null, creek: site.creek || {},
      trial: false, test: !!site.test, email_to: null,
    },
    inspector: { ...cfg.inspector },
    started_ms: now,
    opened_ms: now,
    finished_ms: null,
    date: localDate(now, tz),
    gps: null,
    types: [],
    answers: {},
    notes: {},
    carried: [],
    items: [],
    creek: newCreek(site.last),
    photos: [],
    signature: null,
    vehicle: null,
  };
  const rec = { id, site_id: site.id, status: 'draft', created_ms: now, updated_ms: now, data: R, files: [], meta: { pdf_name: site.pdf_name } };
  await reports.put(rec);
  go({ name: 'inspect', id });
  where().then((g) => keepFix(id, g));
}

async function loadWeather(force) {
  const { R, site } = cur;
  const cached = await kv.get('wx:' + site.id);
  let wx = cached;
  const stale = !cached || !cached.forecast || Date.now() - cached.forecast.fetched_ms > HOUR;
  if (force || stale) {
    paintWeather('Pulling the forecast…');
    if (navigator.onLine) wx = await pullWeather(site, 15000).catch(() => cached);
  }
  if (!cur || cur.R !== R) return;
  applyWeather(wx);
}

function applyWeather(wx) {
  const { R, site } = cur;
  const f = wx && wx.forecast;
  const g = wx && wx.gauges;
  const note = !f
    ? 'No signal, and no saved forecast for this site on this phone. Tap "Try again" once you have bars, or note the forecast in comments.'
    : Date.now() - f.fetched_ms > HOUR
      ? `Saved forecast from ${fmtLocal(f.fetched_ms, R.tz)} (no fresh pull on site).`
      : '';
  let last24 = null;
  const nearest = g && g.gauges.find((x) => x.days.some((d) => d.in !== null));
  if (nearest) {
    const d = [...nearest.days].reverse().find((x) => x.in !== null);
    last24 = { in: d.in, date: d.date, gauge: nearest.name };
  }
  R.weather = { forecast: f || null, gauges: g || null, last_rain: g ? lastRain(g.gauges) : null, last24, note };
  R.forecast_checked = !!f;
  if (f) {
    // a walk set by hand (written up later): the conditions now aren't the walk's, so the inspector types them
    if (!R.site_info.weather_today && f.current && !R.when_by_hand) {
      R.site_info.weather_today = `${f.current.temp}°${f.current.unit}, ${f.current.short}`;
      R.site_info.weather_auto = R.site_info.weather_today;
    }
  }
  kv.get('seen:' + site.id).then((seen) => {
    if (!cur || cur.R !== R) return;
    cur.seen = seen || [];
    reclassify();
    save();
    repaint(['wx', 'type', 'general', 'site', ...TYPE_SECTIONS]);
  });
}

// ---------------------------------------------------------------------------------------------
// the inspection form

async function renderInspect(id) {
  const rec = await reports.get(id);
  if (!rec) return go({ name: 'home' }, true);
  if (rec.status !== 'draft') return go({ name: 'done', id }, true);
  // a correction opened before 0.3.6 (Blake's, held on 12/2 for this) has no signed finish or day of its own: take them
  // from the report it corrects, when this phone holds it
  if (rec.data.revises && (!rec.data.finished_ms || !rec.meta.from_date)) {
    const o = rec.data.supersedes && await reports.get(rec.data.supersedes.id);
    if (o) {
      rec.data.finished_ms = rec.data.finished_ms || o.data.finished_ms || null;
      rec.meta.from_date = rec.meta.from_date || o.data.date;
      await reports.put(rec);
    }
  }
  const cfg = await kv.get('config');
  const site = cfg.sites.find((s) => s.id === rec.site_id) || rec.data.site;
  cur = { rec, R: rec.data, site, pad: null };
  if (closeStale(rec.data)) await saveNow();
  $title.textContent = (rec.data.revises ? 'Correction: ' : '') + rec.data.site.name;
  $back.hidden = false;
  $app.replaceChildren(...[drawBanner(rec.data)].filter(Boolean), ...cards().map((c) => c.build()));
  paintJump();
  // a correction keeps the weather the inspection had; today's forecast would be wrong for it
  if (swpppKind(rec.data) && !rec.data.revises && (!rec.data.weather.forecast || Date.now() - (rec.data.opened_ms || rec.data.started_ms) < 5 * 60e3)) loadWeather(false);
}

// What a bank walk checks, at the top of its form (Brandon, 12/8: "I need to know what I'm looking at"): the newest
// draw, another walk of one already walked, a draw with no billing, or a walk ahead of its package. Not on a correction.
function drawBanner(R) {
  if (R.kind !== 'bank' || R.revises || !R.draw) return null;
  const d = R.draw;
  const where = d.folder ? ` Your notes file to ${d.folder}.` : '';
  const text = d.early
    ? `Early walk for PR#${d.pr}. The app has no billing for it yet, so there is nothing to check off.${where}`
    : !(R.billed || []).length
      ? `${d.pr ? `PR#${d.pr}` : 'This draw'} has no billing in the app, so there is nothing to check off.${where}`
      : d.again
        ? `Another walk of ${drawName(d.pr, d.label)}, which was ${d.again}.${where}`
        : `Newest draw in the app: ${d.pr ? `PR#${d.pr}` : d.label}${d.in ? `, package in ${md(d.in)}` : d.pr && d.label ? ` (${d.label})` : ''}.`;
  return h('div', { class: 'banner blue', id: 'draw-banner' }, text);
}

// each card: id, jump label, build(), status() -> 'done' | 'warn' | ''
function cards() {
  const { R } = cur;
  // the walk's day, times and place, which the inspector can set (card 652), on a correction too (Blake via Brandon,
  // 12/2: going back to edit a report "it wouldnt let him change the times (this should always be configurable)")
  const when = { id: 'when', label: 'When', build: whenCard, status: () => (whenProblems(R).length ? 'warn' : R.when_by_hand || R.end_ms || (R.gps && R.gps.set === 'site') ? 'done' : '') };
  const fix = R.revises ? [{ id: 'fix', label: 'Correction', build: correctionCard, status: () => (R.revision_reason.trim() ? 'done' : 'warn') }, when] : [when];
  if (R.kind === 'creek') return creekCards(fix);
  if (R.kind === 'bank' && isLoose(R)) {
    // Brandon's own walks (11/17): one place to dump notes, a record button, the draw's items for reference
    return [
      ...fix,
      { id: 'visit', label: 'Visit', build: visitCard, status: () => (R.walk.met.trim() ? 'done' : '') },
      { id: 'notes', label: 'Notes', build: dumpCard, status: () => (R.walk.dump.trim() || (R.voice || []).length ? 'done' : '') },
      { id: 'billed', label: 'Draw items', build: billedCard, status: () => (R.billed.length && R.billed.every((x) => x.seen) ? 'done' : '') },
      { id: 'photos', label: 'Photos', build: photosCard, status: () => (R.photos.length ? 'done' : '') },
      { id: 'finish', label: 'Sign', build: finishCard, status: () => '' },
    ];
  }
  if (R.kind === 'bank') {
    return [
      ...fix,
      { id: 'visit', label: 'Visit', build: visitCard, status: () => (R.walk.met.trim() ? 'done' : '') },
      { id: 'billed', label: 'Billed items', build: billedCard, status: billedStatus },
      { id: 'notes', label: 'Notes', build: notesCard, status: () => (NOTES.every((n) => R.walk[n.id].trim()) ? 'done' : '') },
      { id: 'photos', label: 'Photos', build: photosCard, status: () => (R.photos.length ? 'done' : '') },
      { id: 'finish', label: 'Sign', build: finishCard, status: () => '' },
    ];
  }
  const list = [
    ...fix,
    { id: 'wx', label: 'Weather', build: weatherCard, status: () => (R.weather.forecast ? 'done' : '') },
    { id: 'type', label: 'Type', build: typeCard, status: () => (R.types.length ? 'done' : 'warn') },
  ];
  if (R.kind === 'missed') {
    list.push({ id: 'missed', label: 'Why', build: missedCard, status: () => (R.missed.reason && R.missed.explain.trim() ? 'done' : '') });
    list.push({ id: 'finish', label: 'Sign', build: finishCard, status: () => '' });
    return list;
  }
  if (R.carried.length) list.push({ id: 'carried', label: 'Open items', build: carriedCard, status: () => (R.carried.every((x) => x.status) ? 'done' : '') });
  for (const s of shownSections(R)) list.push({ id: s.id, label: s.title.replace(' BMPs', '').replace('Housekeeping & Non-Stormwater', 'Housekeeping').replace('Discharge Observations', 'Observations').replace(' Checks', ''), build: () => sectionCard(s), status: () => sectionStatus(s) });
  list.push({ id: 'site', label: 'Site info', build: siteCard, status: () => (missingSite().length ? '' : 'done') });
  if (R.answers.g_samples === 'yes') list.push({ id: 'sampling', label: 'Sampling', build: samplingCard, status: () => (R.sampling && R.sampling.readings.length ? 'done' : '') });
  list.push({ id: 'items', label: 'Action items', build: itemsCard, status: () => (R.items.every((x) => x.title && x.description) ? (R.items.length ? 'done' : '') : 'warn') });
  list.push({ id: 'photos', label: 'Photos', build: photosCard, status: () => (R.photos.some((p) => p.ref === 'site') ? 'done' : '') });
  list.push({ id: 'finish', label: 'Sign', build: finishCard, status: () => '' });
  return list;
}

function repaint(ids) {
  if (!cur) return;
  const all = cards();
  for (const c of all) {
    if (ids && !ids.includes(c.id)) continue;
    const old = document.getElementById('card-' + c.id);
    const fresh = c.build();
    if (old) old.replaceWith(fresh);
    else {
      // a card that wasn't there before (sampling): put it in order
      const idx = all.indexOf(c);
      const after = all.slice(0, idx).reverse().map((x) => document.getElementById('card-' + x.id)).find(Boolean);
      if (after) after.after(fresh);
    }
  }
  for (const el of [...$app.querySelectorAll('.card[id^="card-"]')]) {
    if (!all.some((c) => 'card-' + c.id === el.id)) el.remove();
  }
  paintJump();
}

function paintJump() {
  if (!cur) return;
  $jump.hidden = false;
  $jump.replaceChildren(...cards().map((c) => {
    const st = c.status();
    const a = h('a', { href: '#card-' + c.id, class: st }, (st === 'done' ? '✓ ' : '') + c.label);
    a.addEventListener('click', (e) => {
      e.preventDefault();
      document.getElementById('card-' + c.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    return a;
  }));
}

function save() {
  if (!cur) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 350);
  paintJump();
  if (cur.refreshFinish) cur.refreshFinish();
}

function saveNow() {
  clearTimeout(saveTimer);
  if (!cur) return Promise.resolve();
  cur.rec.updated_ms = Date.now();
  return reports.put(cur.rec);
}

function card(id, title, ...kids) {
  return h('section', { class: 'card', id: 'card-' + id }, h('h2', {}, title), ...kids);
}

// --- weather -----------------------------------------------------------------------------------

function paintWeather(msg) {
  const el = document.getElementById('wx-note');
  if (el) el.textContent = msg;
}

function weatherCard() {
  const { R } = cur;
  const w = R.weather;
  const f = w.forecast;
  const tz = R.tz;
  const kids = [];
  if (f) {
    const qpe = f.qpes[0];
    kids.push(h('div', { class: 'wx-grid' },
      cell('Now', f.current ? `${f.current.temp}°${f.current.unit}, ${f.current.short}` : '--'),
      cell('Next 48 h', `${f.pop48}% · ${f.qpf48.toFixed(2)}"`),
      cell('Last rain nearby', w.last_rain ? `${mdy(w.last_rain.date)} · ${w.last_rain.in.toFixed(2)}"` : 'none in 7 days'),
      cell('Latest gauge day', w.last24 ? `${w.last24.in.toFixed(2)}" (${mdy(w.last24.date)})` : '--')));
    kids.push(h('div', { class: 'banner ' + (qpe ? 'red' : f.status === 'rain' ? 'amber' : 'green'), style: 'margin:10px 0 0' },
      qpe ? `QPE forecast: ${fmtLocal(qpe.start_ms, tz)} to ${fmtLocal(qpe.end_ms, tz)}, ${qpe.total.toFixed(2)}" at ${qpe.pop}%.`
        : f.status === 'rain' ? 'Rain in the 7-day forecast, but no QPE.' : 'No QPE in the 7-day forecast.'));
    kids.push(h('div', { class: 'wx-days' }, f.days.slice(0, 7).map((d) =>
      h('div', { class: d.pop >= 50 && d.qpf >= 0.25 ? 'wet' : '' }, mdy(d.date).slice(0, -3), h('br'), `${d.pop}%`, h('br'), `${d.qpf.toFixed(2)}"`))));
  }
  kids.push(h('p', { class: 'hint', id: 'wx-note' }, w.note || `NWS forecast pulled ${fmtLocal(f.fetched_ms, tz)}.`));
  if (!R.revises) kids.push(h('button', { class: 'btn sm', onclick: () => loadWeather(true) }, f ? 'Refresh' : 'Try again'));
  return card('wx', 'Weather', ...kids);
}

function cell(k, v) {
  return h('div', { class: 'cell' }, h('div', { class: 'k' }, k), h('div', { class: 'v' }, v));
}

// --- when and where (Brandon, 12/2, card 652) ------------------------------------------------------
// Blake: "It won't let me change it even before I submit the report... It just auto populates the current
// date and time and weather and I can't edit it." Brandon: he needs to edit the start and end time and set the
// coordinates to the job, for a report he writes up after he gets home. A draft only: a correction keeps what
// was signed. The Start tap stays in R.opened_ms and the signing time in signature.signed_ms, so the record
// still shows when it was written up; the PDF marks the times and the place as entered by the inspector.

const hhmm = (ms, tz) => (ms ? new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(ms)) : '');

// a day and a clock time at the site, as ms
function siteMs(date, time, tz) {
  const [y, m, d] = date.split('-').map(Number);
  const [hh, mm] = time.split(':').map(Number);
  const want = Date.UTC(y, m - 1, d, hh, mm);
  let ms = want;
  for (let i = 0; i < 2; i++) {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
    ms += want - Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute);
  }
  return ms;
}

// the finish as it stands: the one typed, or on a correction the signed report's (it finished when it was signed)
const endOf = (R) => R.end_ms || (R.revises ? R.finished_ms : null) || null;

// what doesn't add up in the times. Shown on the card as he types and held at signing, never refused while he
// types (Blake via Brandon, 12/2: with the start past the clock, the finish kept jumping out with "the end time can't
// be earlier than the start"; "the automatic functionality should never detract from the ability to manually override")
function whenProblems(R) {
  const p = [];
  const now = Date.now();
  const end = endOf(R);
  if (R.started_ms > now) p.push('Started is later than now. If the walk was on an earlier day, change the date.');
  if (end && end > now) p.push('Finished is later than now.');
  if (end && end <= R.started_ms) p.push('Finished has to be after Started.');
  return p;
}

// the one place the walk's day and times change; everything that hangs on them follows. It takes what was typed
// as typed (whenProblems says what doesn't add up) and returns whether the day or the start moved.
async function setWhen({ date, start, end }) {
  const { R } = cur;
  const tz = R.tz;
  const day = date || R.date;
  // the start as it is (to the second) unless a day or a time is typed
  const s = date || start ? siteMs(day, start || hhmm(R.started_ms, tz), tz) : R.started_ms;
  const was = endOf(R);
  const endTime = end === undefined ? (was ? hhmm(was, tz) : '') : end;
  const e = endTime ? siteMs(day, endTime, tz) : null;
  if (!R.opened_ms) R.opened_ms = R.started_ms;
  // a correction's finish moves with its day; with only the start typed it stays the signed report's, unmarked
  R.end_ms = R.revises && end === undefined && !date && !R.end_ms ? null : e;
  // only the finish typed (Start tapped on site, signed later): the start, the day and the weather stay as they were
  const moved = !!(date || start);
  if (moved) {
    R.started_ms = s;
    R.date = day;
    R.when_by_hand = true;
    // the weather filled in at Start is the write-up's, not the walk's: cleared, so it gets typed
    if (R.site_info && R.site_info.weather_auto && R.site_info.weather_today === R.site_info.weather_auto) R.site_info.weather_today = '';
    if (R.walk && R.walk.weather_auto && R.walk.weather === R.walk.weather_auto) R.walk.weather = '';
    // an early bank walk files to its own month's folder, so a walk moved to another month follows (12/8)
    if (R.draw && R.draw.early && !R.revises) R.draw.folder = earlyFolder(R.date, R.draw.pr);
  }
  if (!moved) { save(); return false; }
  // the type and the rain event line, from the storms on record at the walk's time (a correction keeps its type)
  if (swpppKind(R)) reclassify();
  // due dates count from the walk's day; a fixed date can't be after it; sample times move to that day
  for (const x of R.items || []) if (!x.added_rev) x.due = addDays(R.date, x.priority_days);
  for (const x of R.carried || []) if (x.closed_on && x.closed_on > R.date) x.closed_on = R.date;
  if (R.sampling) for (const x of [...R.sampling.readings, ...R.sampling.grabs]) if (x.time_ms) x.time_ms = siteMs(R.date, hhmm(x.time_ms, tz), tz);
  // whose vehicle: a carried answer came from that day's other report, so it follows the day
  if (R.vehicle_from) { R.vehicle = null; delete R.vehicle_from; }
  if (!R.vehicle) await sameDayVehicle(R);
  save();
  return true;
}

// the card's words that follow the times: how they were set, a blank finish, and anything that doesn't add up
function whenNotes() {
  const { R } = cur;
  const today = localDate(Date.now(), R.tz);
  const probs = whenProblems(R);
  return [
    h('p', { class: 'hint', style: 'margin-top:0' }, R.when_by_hand || (R.revises && R.end_ms)
      ? 'Set by hand. The PDF marks these as entered by you.'
      : R.revises ? 'The day and times on the signed report. Change them if they were wrong.'
        : 'Filled in when you tapped Start. Writing it up later? Put in the day and the times you were on site.'),
    endOf(R) ? null : h('p', { class: 'hint' }, R.date === today ? 'Finished left blank: the time you sign.' : 'Put in the time you finished on site.'),
    probs.length ? h('div', { class: 'banner amber', style: 'margin:8px 0 0' }, probs.join(' ')) : null,
  ];
}

function whenCard() {
  const { R } = cur;
  const tz = R.tz;
  const today = localDate(Date.now(), tz);
  const notes = h('div', { id: 'when-notes' }, ...whenNotes());
  const set = async (patch) => {
    const moved = await setWhen(patch);
    if (!cur || cur.R !== R) return;
    // the inputs stay as typed and are never redrawn here, so a picker that is still open stays open
    // (a phone's wheel picker sends a change at each turn); only the words under them follow
    if (notes.isConnected) notes.replaceChildren(...whenNotes());
    // not the Sign card: a signature already drawn stays put
    if (moved) repaint(['wx', 'type', 'general', 'site', 'carried', 'items', 'sampling', 'visit', ...TYPE_SECTIONS]);
    // the walk's folder can follow the day (an early bank walk): the words that name it too
    const banner = document.getElementById('draw-banner');
    if (moved && banner) banner.replaceWith(drawBanner(R));
    const fw = document.getElementById('finish-where');
    if (moved && fw) fw.textContent = finishWhere(R);
    paintJump();
  };
  // a box cleared with the picker's Clear goes back to what it was: a walk always has a day and a start
  const keep = (e, v) => { e.target.value = v; };
  const g = R.gps;
  const site = R.site || {};
  const hasPoint = typeof site.lat === 'number' && typeof site.lon === 'number';
  const away = g && g.set !== 'site' && hasPoint ? metres(site, g) : null;
  const where = !g ? 'No GPS fix yet.'
    : g.set === 'site' ? `The site's location (${g.lat.toFixed(5)}, ${g.lon.toFixed(5)}), set by you.`
      : `Phone GPS at Start: ${g.lat.toFixed(5)}, ${g.lon.toFixed(5)} (±${g.acc} m)${away === null ? '' : away > NEAR_SITE_M ? `, ${Math.round(away / 1609.34)} mi from the site` : ', at the site'}.`;
  return card('when', 'When and where',
    field('Date', h('input', { type: 'date', value: R.date, max: today, onchange: (e) => (e.target.value ? set({ date: e.target.value }) : keep(e, R.date)) })),
    h('div', { class: 'row' },
      h('div', { class: 'grow' }, field('Started', h('input', { type: 'time', value: hhmm(R.started_ms, tz), onchange: (e) => (e.target.value ? set({ start: e.target.value }) : keep(e, hhmm(R.started_ms, tz))) }))),
      h('div', { class: 'grow' }, field('Finished', h('input', { type: 'time', value: endOf(R) ? hhmm(endOf(R), tz) : '',
        // a correction's finish can be changed, not blanked: the signed report finished at a time
        onchange: (e) => (e.target.value || !R.revises ? set({ end: e.target.value || '' }) : keep(e, hhmm(endOf(R), tz))) })))),
    notes,
    h('p', { class: 'sub' }, where),
    g && g.set === 'site'
      ? h('button', { class: 'btn sm ghost', style: 'padding-left:0', onclick: () => { R.gps = R.gps_phone || null; delete R.gps_phone; save(); repaint(['when']); } }, "Use the phone's GPS instead")
      : hasPoint ? h('button', { class: 'btn sm', onclick: () => {
        R.gps_phone = R.gps;
        R.gps = { lat: site.lat, lon: site.lon, acc: null, set: 'site', at: Date.now() };
        save();
        repaint(['when']);
      } }, "Use the site's location") : null);
}

// --- inspection type -----------------------------------------------------------------------------

// The type is worked out from the forecast and the storms seen (weather.js classify); the inspector only
// confirms, or opens the toggles to change it.
function reclassify() {
  const { R } = cur;
  if (R.revises) return R.classified; // a correction: the type is whatever the inspector sets
  const c = classify(R.started_ms, R.weather.forecast, cur.seen || [], R.storm_gauge_in);
  R.classified = {
    types: c.types,
    next: c.next && { start_ms: c.next.start_ms, end_ms: c.next.end_ms, total: c.next.total },
    during: c.during && { start_ms: c.during.start_ms, end_ms: c.during.end_ms, total: c.during.total },
    recent: c.recent && { start_ms: c.recent.start_ms, end_ms: c.recent.end_ms, total: c.recent.total },
  };
  if (!R.types_touched) R.types = c.types;
  if (eventAuto(R.site_info)) R.site_info.event = eventText(R.classified, R.storm_gauge_in, R.tz, !!R.weather.forecast);
  return c;
}

// the rain event line fills itself until the inspector types over it (a report started before 10/22 counts
// as filled-in only when it still holds the old automatic text)
function eventAuto(si) {
  if (typeof si.event_auto === 'boolean') return si.event_auto;
  return !si.event || si.event === 'N/A' || si.event.startsWith('QPE forecast ');
}

function typeCard() {
  const { R } = cur;
  const label = (id) => TYPES.find((t) => t.id === id).label;
  const kids = [
    h('div', { class: 'row' },
      h('div', { class: 'grow', style: 'font-weight:700;font-size:17px' }, R.types.map(label).join(' + ') || 'Pick a type'),
      R.types_touched ? h('span', { class: 'chip amber' }, 'changed by hand') : h('span', { class: 'chip green' }, 'from the forecast')),
    ...typeReasons(R.classified, R.storm_gauge_in, R.tz, !!R.weather.forecast).map((t) => h('p', { class: 'hint' }, t)),
  ];
  const c = R.classified || {};
  if (c.recent) {
    kids.push(field(`Site gauge total over that storm (inches, from the rain gauge log)`,
      h('input', { type: 'number', inputmode: 'decimal', step: '0.01', min: '0', value: R.storm_gauge_in, onchange: (e) => { R.storm_gauge_in = e.target.value; reclassify(); save(); repaint(['type', 'site', ...TYPE_SECTIONS]); } })));
  }
  if (R.kind !== 'missed' && R.types.includes('pre') && R.inspector.role !== 'qsp') {
    kids.push(h('div', { class: 'banner red', style: 'margin:10px 0 0' },
      'The permit has a QSP do the pre-storm (QPE) inspection (Att. D III.C.3). As a delegate, check with Brandon before doing one.'));
  }
  const open = !!cur.typesOpen;
  kids.push(h('button', { class: 'btn sm ghost', style: 'padding-left:0', onclick: () => { cur.typesOpen = !open; repaint(['type']); } }, open ? 'Done' : 'Change'));
  if (open) {
    kids.push(h('div', { class: 'types' }, TYPES.map((t) => {
      const on = R.types.includes(t.id);
      return h('button', {
        class: on ? 'on' : '',
        onclick: () => {
          R.types_touched = true;
          R.types = on ? R.types.filter((x) => x !== t.id) : [...R.types, t.id];
          save();
          repaint(['type', ...TYPE_SECTIONS]);
        },
      }, h('span', { class: 'box' }), t.label);
    })));
    if (R.types_touched && !R.revises) {
      kids.push(h('button', { class: 'btn sm ghost', style: 'padding-left:0', onclick: () => { R.types_touched = false; reclassify(); save(); repaint(['type', ...TYPE_SECTIONS]); } }, 'Back to the worked-out type'));
    }
  }
  return card('type', R.kind === 'missed' ? "The inspection that couldn't be done" : 'Type of inspection', ...kids);
}

// --- carried action items ------------------------------------------------------------------------

function carriedCard() {
  const { R } = cur;
  // the walk's day (a write-up can be later); a correction keeps today's, as before
  const today = R.revises ? localDate(Date.now(), R.tz) : R.date;
  return card('carried', 'Open items from before',
    h('p', { class: 'hint', style: 'margin-top:0' }, 'Check each one. Mark it fixed only if you saw the fix on site.'),
    R.carried.map((x) => {
      const late = x.due && x.due < today;
      const box = h('div', { class: 'item' + (x.status === 'closed' ? ' closed' : late ? ' late' : '') },
        h('div', { class: 'row' }, h('span', { class: 't grow' }, x.title), late && x.status !== 'closed' ? h('span', { class: 'chip red' }, 'LATE') : null),
        h('div', { class: 'sub' }, `Opened ${mdy(x.date)}${x.inspector ? ' by ' + x.inspector : ''}${x.due ? ' · due ' + mdy(x.due) : ''}`),
        x.description ? h('p', { style: 'margin:6px 0' }, x.description) : null,
        x.location ? h('div', { class: 'sub' }, x.location) : null,
        // marked fixed from the report email's link: the inspector confirms it on site (Att. D II.J.2)
        x.reported ? h('div', { class: 'banner blue', style: 'margin:8px 0 0' },
          h('strong', {}, `${x.reported.by} reported this fixed ${shortDate(x.reported.at, R.tz)}`),
          x.reported.note ? `: "${x.reported.note}"` : '', x.reported.photo ? ' (photo in the job folder)' : '',
          '. Check it, and mark it Fixed only if it is.') : null,
        R.revises
          ? h('div', { style: 'margin-top:10px' }, h('span', { class: 'chip ' + (x.status === 'closed' ? 'green' : '') }, x.status === 'closed' ? 'Fixed' : 'Still open'),
            h('span', { class: 'sub' }, ' (a correction can\'t change this; the next walk closes it)'))
          : h('div', { class: 'seg', style: 'margin-top:10px' },
            segBtn('Still open', x.status === 'open', '', () => { x.status = 'open'; x.closed_on = ''; save(); repaint(['carried']); }),
            segBtn('Fixed', x.status === 'closed', 'good', () => { x.status = 'closed'; x.closed_on = x.closed_on || today; save(); repaint(['carried']); })));
      if (x.status === 'closed') {
        box.append(
          field('Date fixed', h('input', { type: 'date', value: x.closed_on, max: today, oninput: (e) => { x.closed_on = e.target.value; save(); } })),
          field('How it was fixed', h('input', { type: 'text', value: x.close_note, placeholder: 'e.g. silt fence repaired and re-trenched', oninput: (e) => { x.close_note = e.target.value; save(); } }), true),
          photoWidget('carried:' + x.id, x.title + ' (fixed)'),
        );
      }
      return box;
    }));
}

// --- checklist sections --------------------------------------------------------------------------

function sectionStatus(s) {
  const { R } = cur;
  let all = true;
  for (const q of shownQuestions(s, R)) {
    const a = R.answers[q.id];
    if (!a) all = false;
    else if (q.bad === a && !(R.notes[q.id] || '').trim()) return 'warn';
  }
  return all ? 'done' : '';
}

function sectionCard(s) {
  const { R } = cur;
  const rest = h('button', { class: 'btn sm ghost' }, 'Rest N/A');
  rest.addEventListener('click', () => {
    for (const q of shownQuestions(s, R)) if (!R.answers[q.id] && q.options.includes('na')) R.answers[q.id] = 'na';
    save();
    repaint([s.id]);
  });
  const qs = shownQuestions(s, R);
  const hasNa = qs.some((q) => q.options.includes('na'));
  return h('section', { class: 'card', id: 'card-' + s.id },
    h('h2', {}, h('span', { class: 'grow' }, s.title), hasNa && qs.length > 2 ? rest : null),
    s.when ? h('p', { class: 'hint', style: 'margin-top:0' }, s.id === 'pre' ? 'The permit\'s pre-storm checks (Att. D III.C.3), on top of the BMP sections below.' : 'The permit\'s post-storm checks (Att. D III.C.5), on top of the BMP sections below.') : null,
    qs.map((q) => questionEl(q, s)),
    s.id === 'general' && R.site.risk_level >= 2 && R.answers.g_discharge === 'yes' && R.types.some((t) => t === 'during' || t === 'pre' || t === 'post')
      ? h('div', { class: 'banner amber', style: 'margin:10px 0 0' }, 'Discharging during a QPE: Risk Level 2 and 3 sites sample each discharge location once per 24 hours of the event (Att. D III.D.1.b). Answer Yes to samples to open the Sampling Log.')
      : null);
}

function questionEl(q, s) {
  const { R } = cur;
  const a = R.answers[q.id];
  const labels = { yes: 'Yes', no: 'No', na: 'N/A' };
  const carriedNa = a === 'na' && (R.na_from_last || []).includes(q.id);
  const el = h('div', { class: 'q', id: 'q-' + q.id },
    q.label ? h('div', { class: 'label' }, q.label, carriedNa ? h('span', { class: 'chip', style: 'margin-left:6px' }, 'N/A last time') : null) : null,
    h('div', { class: 'text' }, q.text),
    h('div', { class: 'seg' }, q.options.map((o) => segBtn(labels[o], a === o, a === o && q.bad === o ? 'bad' : '', () => {
      R.answers[q.id] = o;
      R.na_from_last = (R.na_from_last || []).filter((x) => x !== q.id);
      save();
      if (q.id === 'g_samples' || q.id === 'g_discharge') {
        if (q.id === 'g_samples' && o === 'yes' && !R.sampling) R.sampling = newSampling();
        repaint();
      } else if (LEADS.has(q.id)) {
        repaint([s.id]); // a follow-up question comes or goes
      } else {
        el.replaceWith(questionEl(q, s));
        paintJump();
      }
    }))));
  if (a && q.bad === a) {
    const linked = R.items.find((x) => x.from_q === q.id);
    if (q.alert) el.append(h('div', { class: 'banner red', style: 'margin:10px 0 0' }, q.alert));
    el.append(h('div', { class: 'problem' },
      h('label', {}, "What's wrong? (required)"),
      h('textarea', { placeholder: 'Describe the problem and where it is', value: R.notes[q.id] || '', oninput: (e) => { R.notes[q.id] = e.target.value; save(); } }),
      photoWidget('q:' + q.id, q.label || 'Problem'),
      h('div', { class: 'row', style: 'margin-top:8px' },
        linked
          ? h('span', { class: 'chip blue' }, 'Action item added')
          : h('button', { class: 'btn sm', onclick: () => { addItem({ title: q.label || s.title, description: R.notes[q.id] || '', from_q: q.id }); el.replaceWith(questionEl(q, s)); } }, 'Make it an action item'))));
  }
  return el;
}

// --- couldn't inspect ---------------------------------------------------------------------------

function missedCard() {
  const { R } = cur;
  const m = R.missed;
  return card('missed', "Why it couldn't be done",
    h('p', { class: 'hint', style: 'margin-top:0' }, 'The permit lets an inspection be skipped only for these reasons (Att. D III.B.1). Every one is explained in the Annual Report, so say what you saw.'),
    h('div', { class: 'types' }, MISSED_REASONS.map((x) => h('button', {
      class: m.reason === x.id ? 'on' : '',
      onclick: () => { m.reason = x.id; save(); repaint(['missed']); },
    }, h('span', { class: 'box' }), x.label))),
    field('What happened', h('textarea', { value: m.explain, placeholder: 'e.g. Gate locked, no one on site; called the superintendent at 8:10, no answer', oninput: (e) => { m.explain = e.target.value; save(); } })),
    h('div', { class: 'field' }, h('label', {}, 'Photos', h('span', { class: 'opt' }, ' (optional)')), photoWidget('missed', 'Site conditions')));
}

// --- site information ----------------------------------------------------------------------------

function missingSite() {
  const si = cur.R.site_info;
  const m = [];
  if (!si.phase.trim()) m.push('phase of construction');
  if (si.area === '' || si.area === null) m.push('area exposed');
  if (si.gauge_in === '' || si.gauge_in === null) m.push('rain gauge reading');
  return m;
}

function siteCard() {
  const { R } = cur;
  const si = R.site_info;
  const bind = (k) => (e) => { si[k] = e.target.value; save(); };
  const phase = h('input', { type: 'text', value: si.phase, oninput: bind('phase'), placeholder: 'e.g. Mass Grading' });
  return card('site', 'Site information',
    field('Phase of construction', phase,
      false, h('div', { class: 'picks' }, PHASES.map((p) => h('button', { onclick: () => { si.phase = p; phase.value = p; save(); } }, p)))),
    field('Current construction activities', h('textarea', { value: si.activities, oninput: bind('activities') }), true),
    field('Approximate area of site exposed (acres)', h('input', { type: 'number', inputmode: 'decimal', step: '0.1', min: '0', value: si.area, oninput: bind('area') })),
    field('Activities completed since the last inspection', h('textarea', { value: si.completed, oninput: bind('completed') }), true),
    field(R.when_by_hand ? 'General weather conditions on the walk' : 'General weather conditions today', h('input', { type: 'text', value: si.weather_today, oninput: bind('weather_today') })),
    field('On-site rain gauge reading (inches)', h('input', { type: 'number', inputmode: 'decimal', step: '0.01', min: '0', value: si.gauge_in, oninput: bind('gauge_in') }),
      false, h('p', { class: 'hint' }, 'Read the gauge on site and log it. 0.5" or more over a QPE means a post-storm inspection is owed within 96 hours after it ends.')),
    field('Rain event: start, end and length of the QPE', h('textarea', { value: si.event, oninput: (e) => { si.event = e.target.value; si.event_auto = false; save(); } }), true,
      eventAuto(si)
        ? h('p', { class: 'hint' }, 'Filled in from the NWS forecast, the same storms the inspection type comes from. Type over it if the site saw something different.')
        : h('button', { class: 'btn sm ghost', style: 'padding-left:0', onclick: () => { si.event_auto = true; reclassify(); save(); repaint(['site']); } }, 'Use the forecast times')),
    field('Additional comments and observations', h('textarea', { value: si.comments, oninput: bind('comments') }), true));
}

function field(label, input, optional, ...after) {
  return h('div', { class: 'field' }, h('label', {}, label, optional ? h('span', { class: 'opt' }, ' (optional)') : null), input, ...after);
}

// --- sampling ------------------------------------------------------------------------------------

function newSampling() {
  return { event_type: 'Stormwater discharge', ph_meter: '', ph_cal: '', ntu_meter: '', ntu_cal: '', readings: [], grabs: [], notes: '' };
}

function samplingCard() {
  const { R } = cur;
  if (!R.sampling) R.sampling = newSampling();
  const sm = R.sampling;
  if (!sm.meters_checked) {
    sm.meters_checked = true;
    kv.get('meters').then((m) => {
      if (m && (m.ph_meter || m.ntu_meter) && !sm.ph_meter && !sm.ntu_meter) {
        Object.assign(sm, m);
        save();
        repaint(['sampling']);
      }
    });
  }
  const bind = (k) => (e) => { sm[k] = e.target.value; save(); rememberMeters(); };
  const nal = (x) => {
    const ph = x.ph === '' ? null : Number(x.ph);
    const ntu = x.ntu === '' ? null : Number(x.ntu);
    return (ph !== null && (ph < NAL.ph_low || ph > NAL.ph_high)) || (ntu !== null && ntu > NAL.ntu);
  };
  return card('sampling', 'Sampling Log',
    h('div', { class: 'seg' }, ['Stormwater discharge', 'Dewatering', 'Non-visible pollutant'].map((t) =>
      segBtn(t, sm.event_type === t, '', () => { sm.event_type = t; save(); repaint(['sampling']); }))),
    h('h3', {}, 'Field meters'),
    h('div', { class: 'row' },
      h('div', { class: 'grow' }, field('pH meter', h('input', { type: 'text', value: sm.ph_meter, oninput: bind('ph_meter') }))),
      h('div', { class: 'grow' }, field('Calibrated', h('input', { type: 'date', value: sm.ph_cal, oninput: bind('ph_cal') })))),
    h('div', { class: 'row' },
      h('div', { class: 'grow' }, field('Turbidity meter', h('input', { type: 'text', value: sm.ntu_meter, oninput: bind('ntu_meter') }))),
      h('div', { class: 'grow' }, field('Calibrated', h('input', { type: 'date', value: sm.ntu_cal, oninput: bind('ntu_cal') })))),
    h('h3', {}, 'pH and turbidity readings'),
    sm.readings.map((x, i) => h('div', { class: 'item' + (nal(x) ? ' late' : '') },
      field('Discharge location', h('input', { type: 'text', value: x.location, oninput: (e) => { x.location = e.target.value; save(); } }),
        false, (cur.site.discharge_points || []).length ? h('div', { class: 'picks' }, cur.site.discharge_points.map((p) => h('button', { onclick: () => { x.location = p; save(); repaint(['sampling']); } }, p))) : null),
      h('div', { class: 'row' },
        h('div', { class: 'grow' }, field('pH', h('input', { type: 'number', inputmode: 'decimal', step: '0.01', value: x.ph, onchange: (e) => { x.ph = e.target.value; save(); repaint(['sampling']); } }))),
        h('div', { class: 'grow' }, field('Turbidity (NTU)', h('input', { type: 'number', inputmode: 'decimal', step: '1', value: x.ntu, onchange: (e) => { x.ntu = e.target.value; save(); repaint(['sampling']); } }))),
        h('div', { class: 'grow' }, field('Time', h('input', { type: 'time', value: timeOf(x.time_ms), onchange: (e) => { x.time_ms = atTime(e.target.value); save(); } })))),
      nal(x) ? h('div', { class: 'banner red', style: 'margin:6px 0' }, 'Over the numeric action level (pH 6.5 to 8.5, turbidity 250 NTU). Tell Brandon today: the result goes in SMARTS within 10 days.') : null,
      h('button', { class: 'btn sm ghost danger', onclick: () => { sm.readings.splice(i, 1); save(); repaint(['sampling']); } }, 'Remove reading'))),
    h('button', { class: 'btn sm', onclick: () => { sm.readings.push({ location: '', ph: '', ntu: '', time_ms: R.when_by_hand ? R.started_ms : Date.now() }); save(); repaint(['sampling']); } }, '+ Add a reading'),
    h('h3', {}, 'Grab samples for the lab'),
    sm.grabs.map((x, i) => h('div', { class: 'item' },
      field('Discharge location', h('input', { type: 'text', value: x.location, oninput: (e) => { x.location = e.target.value; save(); } })),
      h('div', { class: 'row' },
        h('div', { class: 'grow' }, field('Sample type', h('input', { type: 'text', value: x.type, oninput: (e) => { x.type = e.target.value; save(); } }))),
        h('div', { class: 'grow' }, field('Time', h('input', { type: 'time', value: timeOf(x.time_ms), onchange: (e) => { x.time_ms = atTime(e.target.value); save(); } })))),
      h('button', { class: 'btn sm ghost danger', onclick: () => { sm.grabs.splice(i, 1); save(); repaint(['sampling']); } }, 'Remove'))),
    h('button', { class: 'btn sm', onclick: () => { sm.grabs.push({ location: '', type: '', time_ms: R.when_by_hand ? R.started_ms : Date.now() }); save(); repaint(['sampling']); } }, '+ Add a grab sample'),
    field('Sampling notes', h('textarea', { value: sm.notes, oninput: bind('notes') }), true));
}

function rememberMeters() {
  const sm = cur && cur.R.sampling;
  if (sm) kv.set('meters', { ph_meter: sm.ph_meter, ph_cal: sm.ph_cal, ntu_meter: sm.ntu_meter, ntu_cal: sm.ntu_cal });
}

function timeOf(ms) {
  if (!ms) return '';
  return new Intl.DateTimeFormat('en-GB', { timeZone: cur.R.tz, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(ms));
}

function atTime(hhmm) {
  // the inspection's date at a local clock time
  if (!hhmm) return null;
  const [hh, mm] = hhmm.split(':').map(Number);
  const base = cur.R.started_ms;
  const curT = timeOf(base).split(':').map(Number);
  return base + ((hh - curT[0]) * 60 + (mm - curT[1])) * 60e3;
}

// --- new action items ----------------------------------------------------------------------------

// A position for a photo or an action item, kept only if it is on or near the site (Brandon, 11/16: the 11/5 VLC
// item was written up at home, and its GPS put it 47 miles away). The site's own point is a single spot, so
// "near" is generous.
const NEAR_SITE_M = 3000;
function onSite(g, site) {
  const s = site || {};
  if (!g) return null;
  if (typeof s.lat !== 'number' || typeof s.lon !== 'number') return g;
  return metres(s, g) <= NEAR_SITE_M ? g : null;
}

// an item's GPS from the photo of the problem: the item's own photos, or its question's
function photoGpsFor(x, R) {
  const p = R.photos.find((ph) => ph.gps && (ph.ref === 'item:' + x.id || (x.from_q && ph.ref === 'q:' + x.from_q)));
  return p ? { ...p.gps, via: 'photo' } : null;
}

// an item added in a correction (Brandon, 11/16): opened the day it is added, not the report's date, with
// the revision that added it; its due date is picked outright (the 3/7/14 buttons count from the report's date)
const addedHere = (x) => !!cur.R.revises && x.added_rev === cur.R.revision;

function addItem(seed = {}) {
  const { R } = cur;
  const opened = R.revises ? localDate(Date.now(), R.tz) : R.date;
  const it = { id: uid().slice(0, 8), title: '', location: '', description: '', priority_days: 7, due: addDays(opened, 7), gps: null, ...seed };
  if (R.revises) Object.assign(it, { opened, added_rev: R.revision });
  R.items.push(it);
  // where it is: the problem's photo if it has a position; else the phone's, if it is on site. Never in a
  // correction, which is made off site (at the desk).
  it.gps = photoGpsFor(it, R);
  if (!it.gps && !R.revises) where(10000).then((g) => { g = onSite(g, R.site); if (g && !it.gps) { it.gps = g; save(); } });
  save();
  repaint(['items']);
  toast('Action item added');
  return it;
}

function itemsCard() {
  const { R } = cur;
  return card('items', 'New action items',
    R.revises ? h('p', { class: 'hint', style: 'margin-top:0' }, 'A correction can reword these and add new ones. It can\'t remove one the signed report already had.')
      : R.items.length ? null : h('p', { class: 'hint', style: 'margin-top:0' }, 'Anything the contractor needs to fix. Each one carries forward until an inspector marks it Fixed on a later walk.'),
    R.items.map((x, i) => h('div', { class: 'item' },
      field('Item', h('input', { type: 'text', value: x.title, placeholder: 'e.g. Silt fence', oninput: (e) => { x.title = e.target.value; save(); } })),
      field("What's wrong and what to do", h('textarea', { value: x.description, oninput: (e) => { x.description = e.target.value; save(); } })),
      field('Where on site', h('input', { type: 'text', value: x.location, placeholder: 'e.g. northwest gravel parking area', oninput: (e) => { x.location = e.target.value; save(); } }), true),
      x.opened && x.added_rev
        ? field(`Fix by (added ${mdy(x.opened)}, Revision ${x.added_rev})`, addedHere(x)
          ? h('input', { type: 'date', value: x.due, min: x.opened, onchange: (e) => {
            if (!e.target.value || e.target.value < x.opened) { e.target.value = x.due; return; }
            x.due = e.target.value;
            x.priority_days = Math.round((Date.parse(x.due) - Date.parse(x.opened)) / 864e5);
            save();
          } })
          : h('div', {}, mdy(x.due)))
        : h('div', { class: 'field' }, h('label', {}, 'Fix within'),
          h('div', { class: 'seg' }, PRIORITY_DAYS.map((d) => segBtn(`${d} days`, x.priority_days === d, '', () => {
            x.priority_days = d;
            x.due = addDays(R.date, d);
            save();
            repaint(['items']);
          })))),
      photoWidget('item:' + x.id, x.title || 'Action item'),
      h('div', { class: 'row', style: 'margin-top:8px' },
        h('span', { class: 'sub grow' }, x.gps
          // "from the photo" only when the camera's own GPS was in it; else it is where the phone was
          ? `GPS ${x.gps.lat.toFixed(5)}, ${x.gps.lon.toFixed(5)}${x.gps.from === 'photo' ? ' (from the photo)' : x.gps.via === 'photo' ? ' (where the photo was added)' : ''}${onSite(x.gps, R.site) ? '' : ', not at the site'}`
          : R.revises ? 'No GPS' : 'No GPS fix yet'),
        // a correction can drop a wrong position (the 11/5 VLC item's was taken at home)
        R.revises && x.gps ? h('button', { class: 'btn sm ghost', onclick: () => { x.gps = null; save(); repaint(['items']); } }, 'Remove GPS') : null,
        R.revises && !addedHere(x) ? null : h('button', { class: 'btn sm ghost danger', onclick: () => { R.items.splice(i, 1); save(); repaint(['items']); } }, 'Remove')))),
    h('button', { class: 'btn block', onclick: () => addItem() }, '+ Add an action item'));
}

// --- photos --------------------------------------------------------------------------------------

function photoWidget(ref, caption) {
  const { R, rec } = cur;
  const wrap = h('div', {});
  const draw = async () => {
    const mine = R.photos.filter((p) => p.ref === ref);
    const thumbs = [];
    for (const p of mine) {
      const b = await blobs.get(`photo:${rec.id}:${p.id}`);
      const src = b ? URL.createObjectURL(b) : '';
      thumbs.push(h('div', { class: 'thumb' }, src ? h('img', { src, alt: p.caption }) : null,
        h('div', { class: 'cap' }, shortTime(p.taken_ms, R.tz)),
        h('button', { 'aria-label': 'Remove photo', onclick: async () => {
          R.photos = R.photos.filter((x) => x !== p);
          await blobs.del(`photo:${rec.id}:${p.id}`);
          save();
          draw();
        } }, '×')));
    }
    const add = h('button', { class: 'btn sm' }, mine.length ? '+ Photo' : '+ Add photo');
    add.addEventListener('click', () => pickPhotos(ref, caption, draw));
    wrap.replaceChildren(thumbs.length ? h('div', { class: 'thumbs' }, thumbs) : '', h('div', { style: 'margin-top:8px' }, add));
  };
  draw();
  return wrap;
}

function pickPhotos(ref, caption, done) {
  const { R, rec } = cur;
  const input = h('input', { type: 'file', accept: 'image/*', multiple: true, style: 'display:none' });
  document.body.append(input);
  input.addEventListener('change', async () => {
    const files = [...input.files];
    input.remove();
    if (!files.length) return;
    toast(files.length > 1 ? `Saving ${files.length} photos…` : 'Saving photo…', 1500);
    // where each photo was taken: the GPS in the photo itself when the phone kept it, else where the phone is now
    // (right when the photo was just taken on site). Either one only if it is at the site; a correction made
    // at the desk takes no phone position.
    const here = R.revises ? null : onSite(await where(6000), R.site);
    for (const f of files) {
      try {
        const own = onSite(await exifGps(f), R.site);
        const { blob } = await shrinkPhoto(f);
        const id = uid().slice(0, 8);
        await blobs.put(`photo:${rec.id}:${id}`, blob);
        const photo = { id, ref, caption, taken_ms: f.lastModified && Math.abs(Date.now() - f.lastModified) < 12 * HOUR ? f.lastModified : Date.now(), gps: own || here };
        if (R.kind === 'creek') Object.assign(photo, { seq: (R.creek.photo_n = (R.creek.photo_n || 0) + 1), desc: '' });
        R.photos.push(photo);
      } catch (e) {
        toast("Couldn't read that photo.");
      }
    }
    // an action item takes its photo's position over the phone's
    for (const x of R.items || []) {
      if (x.gps && x.gps.via === 'photo') continue;
      const g = photoGpsFor(x, R);
      if (g) { x.gps = g; if (cur && cur.R === R && document.getElementById('card-items')) repaint(['items']); }
    }
    await saveNow();
    paintJump();
    done();
  });
  input.click();
}

function photosCard() {
  const bank = cur.R.kind === 'bank';
  return card('photos', 'Site photos',
    h('p', { class: 'hint', style: 'margin-top:0' }, bank && isLoose(cur.R)
      ? "Optional. Photos from the phone's own camera reach the Dump folder by themselves on home wifi, so there is no need to add them here."
      : bank
      ? 'Wide shots: each building face, the street frontage, and anything else worth showing. Photos of a billed item go with it above.'
      : 'General photos of the site and the BMPs. Problem photos go with their question or action item above.'),
    photoWidget('site', 'Site'));
}

// ---------------------------------------------------------------------------------------------
// the bank walk's cards (Brandon, 11/4)

function mapLink(site) {
  const url = mapUrl(site);
  return url ? h('a', { href: url, target: '_blank', rel: 'noopener', class: 'maplink' }, site.address || 'Map') : (site.address || '');
}

// A folded row on the home screen (12/8): the site's short name, a badge and one line; a tap opens its full card
function foldRow(site, badge, line, full, title = site.short_name || site.name) {
  return h('details', { class: 'fold', 'data-site': site.id },
    h('summary', {},
      h('span', { class: 'fold-head' }, h('span', { class: 'fold-name' }, title),
        badge ? h('span', { class: 'chip ' + (badge.tone || '') }, badge.text) : null),
      h('span', { class: 'fold-line' }, line)),
    full);
}

// A bank site's card says which draw the app holds and whether it is the newest (Brandon, 12/8). Owed: the draw, what
// it bills, Start. Otherwise the draw already walked, and Start walks the next PR ahead of its package, with no billing.
function bankSiteCard(site, st = bankState(site), words = bankWords(st)) {
  const d = site.draw || {};
  const items = d.items || [];
  const areas = [...new Set(items.map((x) => x.area).filter(Boolean))];
  const chips = [h('span', { class: 'chip blue' }, `Bank walk${site.client ? ' for ' + site.client.split(' (')[0] : ''}`)];
  // the draw's own figures only while it is the one to walk; a walked draw is named in the line above
  if (st.state === 'owed' || st.state === 'nodraw') {
    if (d.pr) chips.push(h('span', { class: 'chip' }, `PR#${d.pr}${d.label ? ' · ' + d.label : ''}`));
    if (d.amount !== undefined && d.amount !== null) chips.push(h('span', { class: 'chip' }, `${money(d.amount)} billed`));
  }
  const lines = [h('li', { class: st.state === 'owed' ? 'urgent' : '' }, words.says)];
  if (st.state === 'owed' && items.length) lines.push(h('li', {}, `${items.length} item${items.length > 1 ? 's' : ''} billed this draw${areas.length ? ': ' + areas.join(', ') : ''}`));
  return h('div', { class: 'card site bank' },
    h('div', { class: 'name' }, site.name),
    h('div', { class: 'meta' }, mapLink(site)),
    h('ul', { class: 'due' }, lines),
    h('div', { class: 'chips' }, chips),
    h('button', { class: 'btn primary block', onclick: () => startBankWalk(site, words.start.mode) }, words.start.label),
    words.again ? h('button', { class: 'btn block', style: 'margin-top:8px', onclick: () => startBankWalk(site, 'draw') }, words.again) : null,
    historyButton(site));
}

// ---------------------------------------------------------------------------------------------
// a site's inspection history (Brandon, 11/5): every report on file, whoever signed it on whichever phone. The list
// comes with the site, so it reads with no signal; getting a PDF needs signal.

// Couldn't inspect: small, last on the card, and two taps (Blake via Brandon, 12/2: "the missed inspection button
// should be harder to accidentally press"). The first tap only asks; a second within 5 s, and not a double tap, starts it.
function missedButton(site) {
  const label = "Couldn't inspect…";
  const b = h('button', { class: 'btn sm ghost', style: 'display:block;margin:14px 0 0 auto' }, label);
  let armed = 0;
  let t = null;
  b.addEventListener('click', () => {
    const since = Date.now() - armed;
    if (armed && since > 400) return startInspection(site, 'missed');
    if (armed) return;
    armed = Date.now();
    b.classList.add('danger');
    b.textContent = "Tap again to record that you couldn't inspect";
    clearTimeout(t);
    t = setTimeout(() => { armed = 0; b.classList.remove('danger'); b.textContent = label; }, 5000);
  });
  return b;
}

function historyButton(site) {
  const n = (site.history || []).length;
  return h('button', { class: 'btn block', style: 'margin-top:8px', onclick: () => go({ name: 'history', id: site.id }) }, n ? `History (${n})` : 'History');
}

// `fix`: this phone's own signed copy of the report, when it has one (the phone that made a report corrects it from
// its own data and photos). `qsp`: a QSP's phone, which fetches a delegate's report to correct it (Brandon, 11/20)
function historyRow(site, r, fix, qsp) {
  const slot = h('div', { class: 'row', style: 'justify-content:flex-end' });
  const note = h('div', { class: 'sub' });
  const get = h('button', { class: 'btn sm' }, 'Get the PDF');
  get.addEventListener('click', async () => {
    get.disabled = true;
    get.textContent = 'Getting it…';
    note.textContent = '';
    try {
      const { name, blob } = await historyPdf(site.id, r.pdf);
      get.replaceWith(h('a', { class: 'btn sm primary', href: URL.createObjectURL(blob), target: '_blank', rel: 'noopener', download: name }, 'Open the PDF'));
    } catch (e) {
      get.disabled = false;
      get.textContent = 'Get the PDF';
      note.textContent = navigator.onLine ? `That didn't work: ${e.message}` : 'Getting a past report needs signal.';
    }
  });
  if (r.pdf) slot.append(get);
  // Brandon 11/16: "I still don't see how to edit an inspection post-facto (like ComplianceGo would let you do)"
  if (fix) slot.append(h('button', { class: 'btn sm', onclick: () => startCorrection(fix) }, 'Correct'));
  else if (qsp && r.qsp_fix) {
    const btn = h('button', { class: 'btn sm' }, 'Correct');
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      btn.textContent = 'Getting it…';
      note.textContent = '';
      try {
        await startQspCorrection(site, r, (t) => { btn.textContent = t; });
      } catch (e) {
        btn.disabled = false;
        btn.textContent = 'Correct';
        note.textContent = navigator.onLine ? `That didn't work: ${e.message}` : 'Getting a report to correct needs signal.';
      }
    });
    slot.append(btn);
  }
  return reportRow(r, slot, note);
}

// The History screen: the calendar and the Reports / Action items lists (js/history.js, the same code the
// report email's no-login page draws). Everything comes down with the site, so it all reads with no signal.
async function renderHistory(id) {
  cur = null;
  const cfg = await kv.get('config');
  const site = cfg && cfg.sites.find((s) => s.id === id);
  if (!site) return go({ name: 'home' }, true);
  $title.textContent = site.short_name || site.name;
  $back.hidden = false;
  const today = localDate(Date.now(), site.tz || 'America/Los_Angeles');
  // the reports this phone signed and filed, by their first version's id: these can be corrected from here
  const mine = {};
  for (const rec of await reports.all()) {
    if (rec.status !== 'filed' || rec.site_id !== site.id || !rec.data.inspector || rec.data.inspector.id !== cfg.inspector.id) continue;
    const key = rec.data.revises || rec.data.id;
    if (!mine[key] || (rec.data.revision || 0) > (mine[key].data.revision || 0)) mine[key] = rec;
  }
  let tab = 'reports';
  try { tab = (await kv.get('history_tab')) || 'reports'; } catch (e) { /* the default */ }
  const hv = historyView({
    rows: site.history, items: site.items, today, tab,
    row: (r) => historyRow(site, r, mine[r.key], !!cfg.qsp_fix),
    onTab: (t) => { try { kv.set('history_tab', t); } catch (e) { /* a convenience only */ } },
    hints: {
      reports: cfg.qsp_fix
        ? 'A report still uploading shows up here once it\'s filed. Correct shows on the reports this phone signed and, for you as the QSP, on your delegate\'s reports of the last 90 days (it needs signal to fetch them).'
        : 'A report still uploading shows up here once it\'s filed. Correct shows on the reports this phone signed; a report from another phone is corrected on that phone.',
      empty: 'Nothing on file here yet.',
      missing: 'The history comes down the next time this phone has signal.',
    },
  });
  $app.replaceChildren(
    h('div', { class: 'card' }, h('h2', {}, `${site.name}: history`), hv.cal),
    h('div', { class: 'card' }, hv.list),
    h('button', { class: 'btn block', onclick: () => go({ name: 'home' }) }, 'Back to sites'));
}

// tap a pick to fill the box, or add it on a new line when there's already something there
function pickRow(values, input, key, obj) {
  return h('div', { class: 'picks' }, values.map((p) => h('button', {
    onclick: () => {
      const now = (obj[key] || '').trim();
      if (now.split('\n').map((x) => x.trim()).includes(p)) return;
      obj[key] = now ? `${now}\n${p}` : p;
      input.value = obj[key];
      save();
    },
  }, p)));
}

function visitCard() {
  const { R } = cur;
  const d = R.draw;
  const s = R.site;
  const c = s.contact;
  const w = R.walk;
  const bind = (k) => (e) => { w[k] = e.target.value; save(); };
  const met = h('input', { type: 'text', value: w.met, placeholder: c && c.name ? `e.g. ${c.name}` : 'Name and company', oninput: (e) => { w.met = e.target.value; save(); } });
  const phone = h('input', { type: 'text', value: w.phone_with, placeholder: 'Name, and what they told you goes in the notes', oninput: bind('phone_with') });
  const wx = h('input', { type: 'text', id: 'walk-weather', value: w.weather, oninput: bind('weather') });
  const metPicks = ['Nobody on site', ...(c && c.name ? [`${c.name}${c.role ? ` (${c.role})` : ''}`] : [])];
  const url = mapUrl(s);
  return card('visit', `${d.pr ? `PR#${d.pr}` : 'Bank walk'}${d.label ? ' · ' + d.label : ''}`,
    h('div', { class: 'wx-grid' },
      cell('Billed this draw', money(d.amount)),
      cell('Work dates', d.work_dates || '--'),
      cell('Last visit', d.last_visit || '--'),
      cell('For', [s.client, s.lender].filter(Boolean).join(', ') || '--')),
    d.ask ? h('div', { class: 'banner blue', style: 'margin:10px 0 0' }, d.ask) : null,
    c ? h('div', { class: 'item' },
      h('div', { class: 'row' }, h('span', { class: 't grow' }, c.name), c.phone ? h('a', { class: 'btn sm', href: 'tel:' + c.phone.replace(/[^\d+]/g, '') }, 'Call ' + c.phone) : null),
      c.role ? h('div', { class: 'sub' }, c.role) : null,
      c.note ? h('p', { style: 'margin:6px 0 0' }, c.note) : null) : null,
    url ? h('a', { class: 'btn block', href: url, target: '_blank', rel: 'noopener', style: 'margin-top:10px' }, 'Open in Google Maps') : null,
    h('p', { class: 'hint' }, s.address),
    field('Who you met on site', met, false, h('div', { class: 'picks' }, metPicks.map((p) => h('button', { onclick: () => { w.met = p; met.value = p; save(); } }, p)))),
    field('Talked with by phone', phone, true),
    field('Weather and ground', wx, true, pickRow(WEATHER_PICKS, wx, 'weather', w)));
}

// done when each item is marked and each that doesn't match says what was seen; a gap is not a warning (12/8: nothing
// on a bank walk is required)
function billedStatus() {
  return cur.R.billed.every((x) => x.seen && (seenGood(x.seen) || x.note.trim())) ? 'done' : '';
}

function billedCard() {
  const { R } = cur;
  if (!R.billed.length) {
    return card('billed', 'Billed this draw',
      h('p', { class: 'hint', style: 'margin-top:0' }, `No billed items were loaded for this draw. Note what you saw ${isLoose(R) ? 'in the notes' : 'under Building and unit work'}.`));
  }
  const loose = isLoose(R);
  return card('billed', loose ? 'What this draw bills' : 'Billed this draw',
    h('p', { class: 'hint', style: 'margin-top:0' }, loose
      ? 'For reference. A tap is optional; say what you saw in the notes or the recording.'
      : 'Check each item this draw bills: is the work it pays for there? The bar is how much of the whole line is billed so far. A photo of each one.'),
    R.billed.map((x) => {
      const prog = progressText(x);
      const box = h('div', { class: 'item' + (seenGood(x.seen) ? ' closed' : x.seen === 'behind' || x.seen === 'not' ? ' late' : '') },
        h('div', { class: 'row' }, h('span', { class: 't grow' }, [x.area, x.work].filter(Boolean).join(': ')), x.billed !== null ? h('span', { class: 'chip' }, money(x.billed) + ' this draw') : null),
        x.about ? h('div', { class: 'sub' }, x.about) : null,
        prog ? h('div', { class: 'prog' }, h('div', { class: 'bar' }, h('span', { style: `width:${Math.min(100, Math.max(0, (100 * x.to_date) / x.budget))}%` })), h('div', { class: 'sub' }, prog)) : null,
        h('div', { class: 'seg', style: 'margin-top:10px' }, SEEN.map((o) => segBtn(o.label, x.seen === o.id, o.tone, () => {
          x.seen = o.id;
          save();
          repaint(['billed']);
        }))));
      if (loose) {
        // no boxes on the loose form: a tap can be taken back, and the notes carry the rest
        if (x.seen) box.append(h('button', { class: 'btn sm ghost', style: 'margin-top:6px', onclick: () => { x.seen = null; save(); repaint(['billed']); } }, 'Clear tap'));
        return box;
      }
      if (x.seen && !seenGood(x.seen)) {
        box.append(field(x.seen === 'unseen' ? "Why you couldn't see it" : 'What you saw',
          h('textarea', { value: x.note, placeholder: x.seen === 'unseen' ? 'e.g. Unit locked, no answer from Nicole' : 'e.g. Front and side primed, back not started', oninput: (e) => { x.note = e.target.value; save(); } })));
      } else if (seenGood(x.seen)) {
        box.append(field('Notes', h('input', { type: 'text', value: x.note, oninput: (e) => { x.note = e.target.value; save(); } }), true));
      }
      box.append(photoWidget('billed:' + x.id, [x.area, x.work].filter(Boolean).join(' ')));
      return box;
    }));
}

function notesCard() {
  const { R } = cur;
  const w = R.walk;
  return card('notes', 'What you saw',
    h('p', { class: 'hint', style: 'margin-top:0' }, 'Short notes are fine; Brandon writes the PACS report from these. Tap a button for the usual answer.'),
    NOTES.map((n) => {
      const ta = h('textarea', { value: w[n.id], oninput: (e) => { w[n.id] = e.target.value; save(); } });
      return field(n.title, ta, true, h('p', { class: 'hint', style: 'margin:4px 0 0' }, n.hint), n.picks.length ? pickRow(n.picks, ta, n.id, w) : null);
    }),
    field('Your guess at percent complete', h('input', { type: 'number', inputmode: 'decimal', min: '0', max: '100', step: '0.5', value: w.pct, oninput: (e) => { w.pct = e.target.value; save(); } }), true,
      h('p', { class: 'hint', style: 'margin:4px 0 0' }, "Your read only. Brandon sets the report's percent observed.")));
}

// the loose form's notes (Brandon, 11/17): one box to dump into, and a record button
function dumpCard() {
  const { R } = cur;
  const w = R.walk;
  const ta = h('textarea', { class: 'dump', value: w.dump, placeholder: 'Whatever comes up: what you see, what Scott says, change orders, schedule, the next 30 days, questions for later…', oninput: (e) => { w.dump = e.target.value; save(); } });
  // when a walk began on the boxed form, its box text stays visible (a correction of an older walk)
  const old = NOTES.filter((n) => (w[n.id] || '').trim());
  return card('notes', 'Notes',
    voiceBox(),
    field('Notes', ta, true, pickRow(DUMP_PICKS, ta, 'dump', w),
      h('p', { class: 'hint', style: 'margin:4px 0 0' }, "Any order, any length. The keyboard's microphone types as you talk, too.")),
    old.length ? h('div', { class: 'item' }, h('div', { class: 'sub' }, 'From the boxes this walk had before'),
      old.map((n) => h('p', { style: 'margin:6px 0 0' }, h('strong', {}, n.title + ': '), w[n.id]))) : null);
}

// Record / Stop, the clips so far, and what the phone said if it refused
function voiceBox() {
  const { R, rec } = cur;
  const wrap = h('div', { class: 'voice', id: 'voice-box' });
  const paint = () => {
    const st = voiceRec ? voiceRec.state : 'idle';
    const on = st === 'recording' || st === 'starting';
    const btn = h('button', { class: 'btn block big ' + (on ? 'rec-on' : 'primary'), id: 'voice-btn', disabled: !canRecord() || st === 'starting' },
      !canRecord() ? 'This phone can\'t record here' : st === 'starting' ? 'Starting…' : on ? `■ Stop  ${fmtSecs(totalSecs(R))}` : (R.voice || []).length ? '● Record more' : '● Record');
    btn.addEventListener('click', async () => {
      if (voiceRec && voiceRec.state === 'recording') {
        await voiceRec.stop();
        return;
      }
      voiceRec = new Recorder({ recId: rec.id, R, save: () => { rec.updated_ms = Date.now(); return reports.put(rec); }, onchange: () => {
        // whichever copy of the box is on screen now (a repaint of the card makes a new one)
        const el = document.getElementById('voice-box');
        if (el && cur && cur.R === R) el.replaceWith(voiceBox());
        paintJump();
      } });
      await voiceRec.start();
    });
    const clips = (R.voice || []).filter((c) => c.bytes || c.open);
    const msg = st === 'stopped-by-phone' ? 'The recording stopped when the phone took the microphone. What was said is saved; tap Record to go on.'
      : st === 'denied' ? 'The microphone is blocked for this app. Allow it in the browser\'s site settings, then tap Record.'
      : st === 'error' ? `Couldn't start the microphone${voiceRec && voiceRec.msg ? ': ' + voiceRec.msg : ''}.` : '';
    wrap.replaceChildren(btn,
      msg ? h('p', { class: 'hint warn' }, msg) : '',
      clips.length ? h('p', { class: 'hint' }, `${clips.length} clip${clips.length > 1 ? 's' : ''}, ${fmtSecs(totalSecs(R))} in all. Kept with the walk; the laptop types them up when they're filed.`)
        : h('p', { class: 'hint' }, 'Talk as you walk. It keeps the recording and the laptop types it up once the walk is filed. Turn it on for your own notes; it hears whoever is talking.'));
  };
  paint();
  return wrap;
}

// ---------------------------------------------------------------------------------------------
// the creek monitoring log's cards (Brandon, 12/2; the form's words are in js/creek.js). What the monitor saw, with
// no limit and no pass or fail: those are Brandon's calls.

function creekSiteCard(site) {
  const c = site.creek || {};
  const l = site.last || {};
  const chips = [h('span', { class: 'chip blue' }, `Creek monitoring${c.water ? ': ' + c.water : ''}`)];
  if (l.date) chips.push(h('span', { class: 'chip' }, `Last log: ${mdy(l.date)} ${l.inspector || ''}${l.water === 'no' ? ', creek dry' : l.water === 'yes' ? ', water in it' : ''}`));
  return h('div', { class: 'card site creek' },
    h('div', { class: 'name' }, site.name),
    h('div', { class: 'meta' }, mapLink(site), site.wdid ? ` · WDID ${site.wdid}` : ''),
    c.ask ? h('ul', { class: 'due' }, h('li', {}, c.ask)) : null,
    h('div', { class: 'chips' }, chips),
    h('button', { class: 'btn primary block', onclick: () => startInspection(site) }, 'Start monitoring log'),
    historyButton(site));
}

function creekCards(fix) {
  const { R } = cur;
  const c = R.creek;
  const has = (id) => !creekMissing(R).some(([k]) => k === id);
  const list = [...fix, { id: 'today', label: 'Today', build: creekTodayCard, status: () => (has('today') ? 'done' : '') }];
  if (c.water === 'yes') {
    for (const pt of POINTS) {
      list.push({ id: pt.id, label: pt.label, build: () => creekPointCard(pt), status: () => {
        const p = c.points[pt.id];
        if (OBS.some((o) => p[o.id] === 'yes' && !(p.notes[o.id] || '').trim())) return 'warn';
        return has(pt.id) ? 'done' : '';
      } });
    }
    list.push({ id: 'log', label: 'Through the day', build: creekLogCard, status: () => (has('log') ? 'done' : '') });
    list.push({ id: 'incident', label: 'Discharge', build: creekIncidentCard, status: () => (c.incident === 'yes' ? 'warn' : has('incident') ? 'done' : '') });
  }
  list.push({ id: 'diversion', label: 'Diversion', build: creekDiversionCard, status: () => (has('diversion') ? 'done' : '') });
  list.push({ id: 'notes', label: 'Notes', build: creekNotesCard, status: () => (c.notes.trim() ? 'done' : '') });
  list.push({ id: 'finish', label: 'Sign', build: finishCard, status: () => '' });
  return list;
}

// a short answer that can still run long (a photo point, a caption, a place): it wraps and grows to fit
// what is typed, so the whole of it shows; Enter doesn't start a new line (12/2, Astra B8)
const fit = (el) => {
  if (!el.isConnected) return;
  el.style.height = 'auto';
  el.style.height = el.scrollHeight + (el.offsetHeight - el.clientHeight) + 'px';
};
function fitText(value, placeholder, oninput) {
  const el = h('textarea', { class: 'fit', rows: 1, value: value || '', placeholder: placeholder || null,
    onkeydown: (e) => { if (e.key === 'Enter') e.preventDefault(); },
    oninput: (e) => {
      if (/\n/.test(e.target.value)) e.target.value = e.target.value.replace(/\s*\n+\s*/g, ' ');
      fit(e.target);
      oninput(e);
    } });
  requestAnimationFrame(() => fit(el));
  return el;
}
addEventListener('resize', () => document.querySelectorAll('textarea.fit').forEach(fit));

// a Yes / No pair; `then` runs after the answer is kept
function yesNo(value, set, then, labels = ['Yes', 'No'], tones = ['', '']) {
  return h('div', { class: 'seg' },
    segBtn(labels[0], value === 'yes', value === 'yes' ? tones[0] : '', () => { set('yes'); save(); then(); }),
    segBtn(labels[1], value === 'no', value === 'no' ? tones[1] : '', () => { set('no'); save(); then(); }));
}

// a clock time on the log's day: now while the log is today's, else blank for the monitor to type
const nowTime = (R) => (R.date === localDate(Date.now(), R.tz) ? hhmm(Date.now(), R.tz) : '');

function creekTodayCard() {
  const { R } = cur;
  const c = R.creek;
  const cr = R.site.creek || {};
  const water = cr.water || 'the creek';
  const setWater = (v) => {
    c.water = v;
    // a dry channel has no photo points: any photo already taken at one stays with the log, among the other photos
    if (v === 'no') for (const p of R.photos) if (p.ref.startsWith('creek:')) p.ref = 'site';
    save();
    repaint();
  };
  return card('today', 'Today',
    [cr.project, R.site.wdid ? `WDID ${R.site.wdid}` : ''].filter(Boolean).length
      ? h('p', { class: 'hint', style: 'margin-top:0' }, [cr.project, R.site.wdid ? `WDID ${R.site.wdid}` : ''].filter(Boolean).join(' · ')) : null,
    field('Construction activity today', h('textarea', { value: c.activity, placeholder: 'e.g. Placing rock on the lower bank, excavator on site', oninput: (e) => { c.activity = e.target.value; save(); } })),
    h('div', { class: 'field' }, h('label', {}, 'Any in-water work today?'), yesNo(c.in_water, (v) => { c.in_water = v; }, () => repaint(['today']))),
    h('div', { class: 'field', id: 'water-q' }, h('label', {}, `Is there water in ${water} at the work?`),
      yesNo(c.water, setWater, () => {}, ['Yes, water', 'No, the channel is dry'])),
    c.water === 'no'
      ? h('p', { class: 'hint' }, 'Dry: no water to watch. Answer the diversion question below, add a photo if you like, and sign.')
      : c.water === 'yes'
        ? h('p', { class: 'hint' }, 'Watch the creek the whole time work goes on. Check upstream and downstream, photograph both from the same spots each time, and log what you see through the day.')
        : null);
}

function creekPointCard(pt) {
  const { R } = cur;
  const p = R.creek.points[pt.id];
  const last = ((cur.site && cur.site.last && cur.site.last.points) || {})[pt.id];
  const spot = last && typeof last.lat === 'number'
    ? h('p', { class: 'hint' }, `Last time (${mdy(last.date)}) the photo was taken at `,
      h('a', { href: `https://www.google.com/maps/search/?api=1&query=${last.lat},${last.lon}`, target: '_blank', rel: 'noopener', class: 'maplink' }, `${last.lat.toFixed(5)}, ${last.lon.toFixed(5)}`), '. Stand in the same spot.')
    : h('p', { class: 'hint' }, 'Say where you stand, so each log takes its photo from the same spot.');
  return card(pt.id, `${pt.label} (${pt.where})`,
    field('Photo point', fitText(p.where, 'e.g. top of bank at the oak, looking downstream', (e) => { p.where = e.target.value; save(); }), true, spot),
    OBS.map((o) => {
      const el = h('div', { class: 'q', id: `q-${pt.id}-${o.id}` },
        h('div', { class: 'text' }, o[pt.id]),
        yesNo(p[o.id], (v) => { p[o.id] = v; }, () => repaint([pt.id]), ['Yes', 'No'], ['bad', '']));
      if (p[o.id] === 'yes') {
        el.append(h('div', { class: 'problem' },
          h('label', {}, 'What did you see? (required)'),
          h('textarea', { value: p.notes[o.id] || '', placeholder: 'What, where, and how much', oninput: (e) => { p.notes[o.id] = e.target.value; save(); } })));
      }
      return el;
    }),
    pt.id === 'down' && OBS.some((o) => p[o.id] === 'yes')
      ? h('div', { class: 'banner red', style: 'margin:10px 0 0' }, 'If it came from the work, answer Yes under Discharge or turbidity increase below, and call Brandon right away.') : null,
    h('div', { class: 'field' }, h('label', {}, 'Photo'), creekPhotoWidget('creek:' + pt.id, pt.label)));
}

function creekLogCard() {
  const { R } = cur;
  const c = R.creek;
  return card('log', 'Through the day',
    h('p', { class: 'hint', style: 'margin-top:0' }, 'Add a line each time you check the creek, and whenever something changes.'),
    c.log.map((x, i) => {
      const ta = h('textarea', { value: x.text, placeholder: 'What you saw', oninput: (e) => { x.text = e.target.value; save(); } });
      return h('div', { class: 'item' },
        h('div', { class: 'row' },
          h('div', { style: 'width:130px' }, field('Time', h('input', { type: 'time', value: x.time, onchange: (e) => { x.time = e.target.value; save(); } }))),
          h('div', { class: 'grow' }),
          h('button', { class: 'btn sm ghost danger', onclick: () => { c.log.splice(i, 1); save(); repaint(['log']); } }, 'Remove')),
        field('What you saw', ta, false, pickRow(LOG_PICKS, ta, 'text', x)));
    }),
    h('button', { class: 'btn block', onclick: () => { c.log.push({ time: nowTime(R), text: '' }); save(); repaint(['log']); } }, '+ Add an entry'));
}

function creekIncidentCard() {
  const { R } = cur;
  const c = R.creek;
  const i = c.inc;
  const ct = R.site.contact;
  const bind = (k) => (e) => { i[k] = e.target.value; save(); };
  return card('incident', 'Discharge or turbidity increase',
    h('div', { class: 'field' }, h('label', {}, 'Did you see an accidental discharge, or an increase in turbidity?'),
      yesNo(c.incident, (v) => { c.incident = v; if (v === 'yes' && !i.time) i.time = nowTime(R); }, () => repaint(['incident']), ['Yes', 'No'], ['bad', ''])),
    c.incident === 'yes' ? [
      h('div', { class: 'banner red', style: 'margin:10px 0 0' },
        h('div', { class: 'row' }, h('strong', { class: 'grow' }, `Call ${ct && ct.name ? ct.name.split(' ')[0] : 'Brandon'} right away.`),
          ct && ct.phone ? h('a', { class: 'btn sm', href: 'tel:' + ct.phone.replace(/[^\d+]/g, '') }, 'Call ' + ct.phone) : null)),
      field('What you saw', h('textarea', { value: i.what, placeholder: 'e.g. Brown plume from the toe of the rock, about 30 ft downstream', oninput: bind('what') })),
      h('div', { style: 'width:130px' }, field('When', h('input', { type: 'time', value: i.time, onchange: (e) => { i.time = e.target.value; save(); } }))),
      field('Where', fitText(i.where, '', bind('where'))),
      field('What was done about it', h('textarea', { value: i.done, placeholder: 'e.g. Called Brandon at 10:20; the contractor stopped the excavator and added fiber rolls', oninput: bind('done') })),
    ] : null);
}

function creekDiversionCard() {
  const { R } = cur;
  const c = R.creek;
  const d = c.div;
  const bind = (k) => (e) => { d[k] = e.target.value; save(); };
  const kids = [
    h('p', { class: 'hint', style: 'margin-top:0' }, 'A diversion carries the creek around the work; dewatering pumps water out of the work area. Either one counts here.'),
    h('div', { class: 'field' }, h('label', {}, 'Diversion or dewatering in use today?'), yesNo(c.diversion, (v) => { c.diversion = v; }, () => repaint(['diversion']))),
  ];
  if (c.diversion === 'yes') {
    const corr = h('textarea', { value: d.corrective, oninput: bind('corrective') });
    kids.push(
      field('Where it is', fitText(d.where, 'e.g. sandbag dam at the upstream end of the work, pump in the toe excavation', bind('where'))),
      field('Where it discharges', fitText(d.discharge, 'e.g. back to the creek 60 ft below the work, through a filter bag', bind('discharge'))),
      h('div', { class: 'row' },
        h('div', { class: 'grow' }, field('In use from', h('input', { type: 'time', value: d.start, onchange: (e) => { d.start = e.target.value; save(); } }), true)),
        h('div', { class: 'grow' }, field('to', h('input', { type: 'time', value: d.end, onchange: (e) => { d.end = e.target.value; save(); } }), true))),
      h('p', { class: 'hint', style: 'margin-top:-4px' }, 'Blank start: in place when you got there. Blank end: still running when you signed.'),
      field('Estimated volume discharged today (gallons)', h('input', { type: 'number', inputmode: 'decimal', min: '0', step: '1', value: d.volume_gal, oninput: bind('volume_gal') })),
      field('How you estimated it', fitText(d.volume_how, 'e.g. 2-inch pump, about 100 gpm, ran 3 hours', bind('volume_how'))),
      h('h3', {}, 'Readings'),
      h('p', { class: 'hint', style: 'margin-top:0' }, 'Turbidity (NTU) or settleable solids (mL/L), upstream, downstream and at the discharge.'),
      d.readings.map((x, i) => h('div', { class: 'item' },
        h('div', { class: 'seg' }, READ_AT.map((a) => segBtn(a.label, x.at === a.id, '', () => { x.at = a.id; save(); repaint(['diversion']); }))),
        h('div', { class: 'seg', style: 'margin-top:6px' }, READ_KINDS.map((k) => segBtn(k.label, x.kind === k.id, '', () => { x.kind = k.id; save(); repaint(['diversion']); }))),
        h('div', { class: 'row' },
          h('div', { class: 'grow' }, field(`Reading (${(READ_KINDS.find((k) => k.id === x.kind) || READ_KINDS[0]).unit})`, h('input', { type: 'number', inputmode: 'decimal', min: '0', step: 'any', value: x.value, oninput: (e) => { x.value = e.target.value; save(); } }))),
          h('div', { class: 'grow' }, field('Time', h('input', { type: 'time', value: x.time, onchange: (e) => { x.time = e.target.value; save(); } })))),
        h('button', { class: 'btn sm ghost danger', style: 'padding-left:0', onclick: () => { d.readings.splice(i, 1); save(); repaint(['diversion']); } }, 'Remove reading'))),
      h('button', { class: 'btn sm', onclick: () => {
        const prev = d.readings[d.readings.length - 1];
        const order = ['up', 'down', 'discharge'];
        d.readings.push({ at: prev ? order[(order.indexOf(prev.at) + 1) % 3] : 'up', kind: prev ? prev.kind : 'ntu', value: '', time: nowTime(R) });
        save();
        repaint(['diversion']);
      } }, '+ Add a reading'),
      field('Corrective measures taken for changes in turbidity', corr, true, pickRow(['None taken'], corr, 'corrective', d)));
  }
  return card('diversion', 'Diversion or dewatering', ...kids);
}

function creekNotesCard() {
  const { R } = cur;
  const c = R.creek;
  return card('notes', 'Notes and other photos',
    field('Notes', h('textarea', { value: c.notes, oninput: (e) => { c.notes = e.target.value; save(); } }), true),
    h('div', { class: 'field' }, h('label', {}, 'Other photos', h('span', { class: 'opt' }, ' (optional)')),
      R.creek.water === 'no' ? h('p', { class: 'hint', style: 'margin:0 0 4px' }, 'A photo of the dry channel is worth having.') : null,
      creekPhotoWidget('site', 'Site')));
}

// a creek log's photos: each with its identifier, time and position, and a line on what it shows (Att. B IV.B: a unique
// identifier, date stamp, written description, and latitude and longitude in decimal degrees)
function creekPhotoWidget(ref, caption) {
  const { R, rec } = cur;
  const wrap = h('div', {});
  const draw = async () => {
    const start = hhmm(R.started_ms, R.tz);
    const mine = R.photos.filter((p) => p.ref === ref);
    const rows = [];
    for (const p of mine) {
      const b = await blobs.get(`photo:${rec.id}:${p.id}`);
      const src = b ? URL.createObjectURL(b) : '';
      rows.push(h('div', { class: 'pdesc' },
        h('div', { class: 'thumb' }, src ? h('img', { src, alt: p.caption }) : null,
          h('button', { 'aria-label': 'Remove photo', onclick: async () => {
            R.photos = R.photos.filter((x) => x !== p);
            await blobs.del(`photo:${rec.id}:${p.id}`);
            save();
            draw();
          } }, '×')),
        h('div', { class: 'grow' },
          h('div', { class: 'sub' }, `${p.pid || photoId(R, p, start)} · ${shortTime(p.taken_ms, R.tz)}`),
          h('div', { class: 'sub' + (p.gps ? '' : ' warn') }, p.gps ? `${p.gps.lat.toFixed(5)}, ${p.gps.lon.toFixed(5)}` : 'No GPS recorded'),
          fitText(p.desc, 'What it shows (required)', (e) => { p.desc = e.target.value; save(); }))));
    }
    const add = h('button', { class: 'btn sm' }, mine.length ? '+ Photo' : '+ Add photo');
    add.addEventListener('click', () => pickPhotos(ref, caption, draw));
    wrap.replaceChildren(...rows, h('div', { style: 'margin-top:8px' }, add));
  };
  draw();
  return wrap;
}

// --- finish and sign ----------------------------------------------------------------------------

// What stops Sign & finish. A bank walk is held only by a correction with no reason and times that contradict each
// other (bankGaps lists its blanks, which it signs past); an inspection, a couldn't-inspect record and a creek log
// keep every check.
function missingAll() {
  const { R } = cur;
  const m = [];
  if (R.revises && !R.revision_reason.trim()) m.push(['fix', 'Say what the correction changes and why']);
  if (R.kind === 'bank') return m.concat(whenProblems(R).map((t) => ['when', 'When and where: ' + t]));
  // a walk on an earlier day: blank would make it finish when signed, a day or more later
  if (!R.revises && !R.end_ms && R.date !== localDate(Date.now(), R.tz)) m.push(['when', 'When and where: the time you finished']);
  for (const t of whenProblems(R)) m.push(['when', 'When and where: ' + t]);
  if (R.kind === 'creek') return m.concat(creekMissing(R));
  if (!R.types.length) m.push(['type', 'Pick the inspection type']);
  if (R.carried.some((x) => !x.status)) m.push(['carried', 'Mark each open item still open or fixed']);
  if (asksVehicle(R) && !R.vehicle) m.push(['finish', 'Say whose vehicle you drove']);
  if (R.kind === 'missed') {
    if (!R.missed.reason) m.push(['missed', "Pick why it couldn't be done"]);
    if (!R.missed.explain.trim()) m.push(['missed', 'Explain what happened']);
    return m;
  }
  for (const s of shownSections(R)) {
    const unanswered = shownQuestions(s, R).filter((q) => !R.answers[q.id]).length;
    if (unanswered) m.push([s.id, `${s.title}: ${unanswered} unanswered`]);
    const noNote = shownQuestions(s, R).filter((q) => R.answers[q.id] && q.bad === R.answers[q.id] && !(R.notes[q.id] || '').trim()).length;
    if (noNote) m.push([s.id, `${s.title}: describe ${noNote === 1 ? 'the problem' : `the ${noNote} problems`}`]);
  }
  const ms = missingSite();
  if (ms.length) m.push(['site', `Site information: ${ms.join(', ')}`]);
  if (R.answers.g_samples === 'yes' && !(R.sampling && R.sampling.readings.length)) m.push(['sampling', 'Sampling Log: add the readings']);
  if (R.items.some((x) => !x.title.trim() || !x.description.trim())) m.push(['items', 'Action items: each needs a name and a description']);
  return m;
}

// an inspection or a bank walk (not a couldn't-inspect record) by an inspector set up to be asked
// (config/sites.json `ask_vehicle`)
function asksVehicle(R) {
  return (R.kind === 'inspection' || R.kind === 'bank') && !R.corrected_by && !!(R.inspector && R.inspector.ask_vehicle);
}

// A bank walk's blanks (Brandon, 12/8, while Blake wrote up the Mills Ranch walk on his phone: "the bank inspections
// aren't like the SWPPP inspections where they go out on a report that the app generates. So I'm not fussed about
// those fields being 'required'. He should be able to submit with what he's got even if there's gaps, that's for the
// desk session and follow-up emails to handle."). Listed on the Sign card so the walker sees them; none holds Sign.
// A blank vehicle stops Blake's bill until --vehicle answers it; a blank finish reads as the time he signs.
function bankGaps(R) {
  const m = [];
  if (!R.revises && !R.end_ms && R.date !== localDate(Date.now(), R.tz)) m.push(['when', 'When and where: the time you finished']);
  if (isLoose(R)) {
    if (!R.walk.dump.trim() && !(R.voice || []).length) m.push(['notes', 'Notes: nothing written or recorded']);
  } else {
    if (!R.walk.met.trim()) m.push(['visit', 'Who you met on site']);
    const open = R.billed.filter((x) => !x.seen).length;
    if (open) m.push(['billed', `Billed items: ${open} not checked`]);
    const noNote = R.billed.filter((x) => x.seen && !seenGood(x.seen) && !x.note.trim()).length;
    if (noNote) m.push(['billed', `Billed items: what you saw on ${noNote === 1 ? "the one that doesn't match" : `the ${noNote} that don't match`}`]);
  }
  if (asksVehicle(R) && !R.vehicle) m.push(['finish', 'Whose vehicle you drove']);
  return m;
}

const gapsOf = (R) => (R.kind === 'bank' ? bankGaps(R) : []);

function missingBanner() {
  const { R } = cur;
  const missing = missingAll();
  const gaps = gapsOf(R);
  const jump = (cls, list) => h('ul', { class: cls }, list.map(([id, t]) => h('li', {}, h('a', { href: '#card-' + id, onclick: (e) => { e.preventDefault(); document.getElementById('card-' + id)?.scrollIntoView({ behavior: 'smooth' }); } }, t))));
  const again = () => h('button', { class: 'btn sm', style: 'margin-top:6px', onclick: () => repaint(['finish']) }, 'Check again');
  const parts = [];
  if (missing.length) parts.push(h('div', { class: 'banner red' }, h('strong', {}, 'Still needed:'), jump('missing', missing), gaps.length ? null : again()));
  if (gaps.length) parts.push(h('div', { class: 'banner amber' }, h('strong', {}, 'Left blank. You can still sign:'), jump('gaps', gaps), again()));
  if (!parts.length) return h('div', { class: 'banner green' }, 'Everything is filled in.');
  return parts.length === 1 ? parts[0] : h('div', {}, ...parts);
}

// what the Sign card's list shows, to tell when it needs drawing again
const bannerKey = () => [...missingAll(), ['', '|'], ...gapsOf(cur.R)].map((x) => x[1]).join('|');

// whose vehicle: picked in place, so a signature already drawn stays put
function vehiclePick(onchange) {
  const { R } = cur;
  const box = h('div', { class: 'field', id: 'vehicle' });
  const paint = () => box.replaceChildren(
    h('label', {}, 'Whose vehicle today?'),
    h('div', { class: 'seg' }, [['own', 'My car'], ['truck', "Brandon's truck"]].map(([v, label]) => segBtn(label, R.vehicle === v, '', () => {
      R.vehicle = v;
      delete R.vehicle_from;
      save();
      paint();
      onchange();
    }))),
    h('p', { class: 'hint', style: 'margin:6px 0 0' }, R.vehicle_from
      ? `Same as your ${R.vehicle_from} report today. Tap the other one if that's wrong.`
      : 'Your car goes on your bill as mileage; the truck goes on Brandon\'s.'));
  paint();
  return box;
}

// what signing does and where the upload goes, under the Sign button
function finishWhere(R) {
  return R.revises
    ? `Signing makes the corrected PDF (Revision ${R.revision}) on this phone. Once uploaded it takes the original's place in the job folder, and the original is kept beside its photos, marked superseded. It uploads by itself once there is signal.`
    : `Signing locks the ${kindWord(R.kind)} and makes the PDF on this phone, with no signal needed. ` + whereItGoes(R.site, R.kind, R.draw) + ' It uploads by itself once there is signal.';
}

function finishCard() {
  const { R } = cur;
  const canvas = h('canvas', { class: 'sig' });
  const btn = h('button', { class: 'btn primary block big', disabled: true }, 'Sign & finish');
  const clear = h('button', { class: 'btn sm ghost' }, 'Clear');
  // a QSP's correction of a delegate's report is signed by the QSP (Brandon, 11/20)
  const ins = R.corrected_by || R.inspector;
  let banner = missingBanner();
  let shown = bannerKey();
  // the list and the button follow each answer as it is saved (save() calls this), not only on "Check again":
  // a No on the last question takes it off the list, and a signature drawn first lets Sign go (12/2, Astra B7)
  const refresh = () => {
    if (!banner.isConnected) return;
    const now = bannerKey();
    if (now !== shown) {
      const fresh = missingBanner();
      banner.replaceWith(fresh);
      banner = fresh;
      shown = now;
    }
    btn.disabled = !cur.pad || cur.pad.isEmpty() || missingAll().length > 0;
  };
  cur.refreshFinish = refresh;
  const el = card('finish', 'Sign & finish',
    banner,
    asksVehicle(R) ? vehiclePick(refresh) : null,
    // a bank walk isn't a QSP job: the walker's name only, no QSP title or certificate
    R.kind === 'bank'
      ? h('p', { style: 'margin:12px 0 4px' }, h('strong', {}, ins.name))
      : h('p', { style: 'margin:12px 0 4px' }, h('strong', {}, ins.name), `, ${ins.title}`, ins.cert ? h('span', { class: 'sub' }, ` · ${ins.cert}`) : null),
    h('div', { class: 'row' }, h('span', { class: 'sub grow' }, 'Sign with your finger'), clear),
    canvas,
    h('div', { style: 'height:12px' }),
    btn,
    h('p', { class: 'hint', id: 'finish-where' }, finishWhere(R)));
  requestAnimationFrame(() => {
    if (!cur || !canvas.isConnected) return;   // left the screen before it drew
    const pad = new SigPad(canvas);
    cur.pad = pad;
    pad.onchange = () => { btn.disabled = pad.isEmpty() || missingAll().length > 0; };
    clear.addEventListener('click', () => pad.clear());
  });
  btn.addEventListener('click', () => finish(btn));
  return el;
}

async function finish(btn) {
  const { R, rec, pad } = cur;
  if (missingAll().length || !pad || pad.isEmpty()) return repaint(['finish']);
  btn.disabled = true;
  btn.textContent = 'Making the PDF…';
  try {
    // signing with the recorder on stops it; everything said so far goes with the walk
    if (voiceRec && voiceRec.state === 'recording') await voiceRec.stop();
    if (swpppKind(R) && !R.weather.forecast && navigator.onLine) {
      const wx = await pullWeather(cur.site, 10000).catch(() => null);
      if (wx && wx.forecast) applyWeather(wx);
    }
    await sealReport(rec, R, await pad.toBlob());
    cur = null;
    go({ name: 'done', id: rec.id }, true);
    flush();
  } catch (e) {
    btn.disabled = false;
    btn.textContent = 'Sign & finish';
    toast('Something went wrong making the PDF: ' + e.message, 6000);
    console.error(e);
  }
}

// Sign a report and queue it: the signature, the PDF made on the phone, the files to upload, status 'signed'.
// Sign & finish and the one-tap test both come through here.
async function sealReport(rec, R, sigBlob) {
  // voice clips (a bank walk): named by number and the time they started, so the laptop's transcript reads in order
  R.voice = (R.voice || []).filter((c) => c.bytes);
  for (const c of R.voice) c.file = `Voice note ${String(c.n).padStart(2, '0')} (${shortTime(c.started_ms, R.tz).replace(':', '.')}).${extFor(c.mime)}`;
  // Finished is the end the inspector typed (a write-up after the walk, card 652), else now; the signature keeps
  // the real signing time, so the record shows when it was written up
  const signedMs = Date.now();
  R.finished_ms = R.end_ms || (R.revises && R.finished_ms) || signedMs;
  // a QSP's correction of a delegate's report is signed by the QSP; the delegate stays the inspector (Brandon 11/20)
  const signer = R.corrected_by || R.inspector;
  R.signature = { signed_ms: signedMs, name: signer.name, title: signer.title, cert: signer.cert || '' };
  // photo order in the PDF: open items, new items, problems (a bank walk's billed items, in draw order), then the site
  const billedOrder = (p) => (R.billed || []).findIndex((x) => 'billed:' + x.id === p.ref);
  const rank = (p) => ({ carried: 0, item: 1, q: 2, billed: 2, site: 3 }[p.ref.split(':')[0]] ?? 4);
  if (R.kind === 'bank') R.photos.sort((a, b) => rank(a) - rank(b) || billedOrder(a) - billedOrder(b) || a.taken_ms - b.taken_ms);
  else if (R.kind === 'creek') {
    // upstream, downstream, then the others; each keeps the identifier it showed on screen (a correction keeps them)
    const at = { 'creek:up': 0, 'creek:down': 1 };
    R.photos.sort((a, b) => (at[a.ref] ?? 2) - (at[b.ref] ?? 2) || a.taken_ms - b.taken_ms);
    const start = hhmm(R.started_ms, R.tz);
    for (const p of R.photos) if (!p.pid) p.pid = photoId(R, p, start);
  } else R.photos.sort((a, b) => rank(a) - rank(b) || a.taken_ms - b.taken_ms);
  R.carried.forEach((x) => { if (x.status === 'open') x.close_note = ''; });

  await blobs.put(`sig:${rec.id}`, sigBlob);
  const logo = await fetch('img/logo.png').then((r) => r.blob()).then(blobToDataUrl).catch(() => null);
  const pdf = await buildPdf(R, {
    logo,
    sig: await blobToDataUrl(sigBlob),
    loadPhoto: async (p) => {
      const b = await blobs.get(`photo:${rec.id}:${p.id}`);
      return b ? photoDataUrl(b) : null;
    },
  });
  await blobs.put(`pdf:${rec.id}`, pdf);

  // a Couldn't-inspect record is named date first, never ending in the date, so billing doesn't count it
  const missed = R.kind === 'missed';
  // the other reports on this phone filed for that day at the site, each as its newest version, so a report a
  // correction moved to another day no longer counts on its old one (Blake's 12/1 walk filed 12/2 at 5:27 AM)
  const rootOf = (x) => x.data.revises || x.data.id;
  const newest = {};
  for (const x of await reports.all()) {
    if (x.status === 'draft' || x.site_id !== rec.site_id || rootOf(x) === rootOf(rec)) continue;
    const k = rootOf(x);
    if (!newest[k] || (x.data.revision || 0) > (newest[k].data.revision || 0)) newest[k] = x;
  }
  const same = Object.values(newest).filter((x) => x.data.date === R.date && (x.data.kind === 'missed') === missed).length;
  const base = missed
    ? `${R.date} ${R.site.name} - Inspection Not Conducted.pdf`
    : R.kind === 'bank' ? walkPdfName(rec.meta.pdf_name, R)
    : R.kind === 'creek' ? creekPdfName(rec.meta.pdf_name, R)
    : (rec.meta.pdf_name || `${R.site.name}-CA SWPPP-{date}.pdf`).replace('{date}', R.date);
  // a correction keeps the name of the report it replaces, so billing counts the inspection once; one that moved
  // the walk to another day takes that day's name (the original is still kept beside its photos, superseded)
  const fromDate = rec.meta.from_date || ((rec.meta.pdf_name_final || '').match(/\d{4}-\d\d-\d\d/) || [])[0];
  const movedDay = R.revises && fromDate && fromDate !== R.date;
  const pdfName = R.revises && !movedDay ? rec.meta.pdf_name_final : same ? base.replace(/\.pdf$/i, ` (${same + 1}).pdf`) : base;
  const safe = (s) => (s || 'Photo').replace(/[\\/:*?"<>|#%]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 60);
  rec.files = [
    ...R.photos.map((p, i) => ({ key: `photo:${rec.id}:${p.id}`, name: `Photo ${String(i + 1).padStart(2, '0')} - ${safe(p.pid ? `${p.pid} ${p.caption}` : p.caption)}.jpg`, kind: 'photo', mime: 'image/jpeg' })),
    ...R.voice.map((c) => ({ key: clipKey(rec.id, c.id), name: c.file, kind: 'audio', mime: c.mime })),
    { key: `sig:${rec.id}`, name: 'Signature.png', kind: 'signature', mime: 'image/png' },
    { key: `pdf:${rec.id}`, name: pdfName, kind: 'pdf', mime: 'application/pdf' },
  ];
  rec.meta = { ...rec.meta, pdf_name_final: pdfName, date: R.date };
  R.pdf_name = pdfName;   // in the record too, so the laptop tools can tell same-day PDFs apart
  rec.status = 'signed';
  await reports.put(rec);
  await trailNote(rec.id, R.selftest ? 'signed (one-tap test)' : 'signed');
}

// ---------------------------------------------------------------------------------------------
// a finished report

async function renderDone(id) {
  cur = null;
  const rec = await reports.get(id);
  if (!rec) return go({ name: 'home' }, true);
  $title.textContent = rec.data.site.name;
  $back.hidden = false;
  const pdf = await blobs.get(`pdf:${id}`);
  const url = pdf ? URL.createObjectURL(pdf) : null;
  const name = rec.meta.pdf_name_final;
  const status = rec.status === 'filed'
    ? h('div', { class: 'banner green' }, h('strong', {}, 'Filed. '), filedNote(rec))
    : h('div', { class: 'banner amber', id: 'up-' + id }, h('strong', {}, 'Saved on this phone. '), uploadNote[id] || 'It uploads on its own once there is signal; open the app when you have bars.');
  const kids = [
    status,
    h('div', { class: 'card' },
      h('h2', {}, rec.data.kind === 'missed' ? 'Record signed' : rec.data.kind === 'bank' ? 'Walk notes signed' : rec.data.kind === 'creek' ? 'Log signed' : 'Report signed'),
      h('p', { class: 'sub', style: 'margin-top:0' }, `${mdy(rec.data.date)} · ${fmtLocal(rec.data.started_ms, rec.data.tz, { weekday: undefined, month: undefined, day: undefined })} to ${fmtLocal(rec.data.finished_ms, rec.data.tz, { weekday: undefined, month: undefined, day: undefined })} · ${rec.data.inspector.name}`),
      h('p', { class: 'small' }, name),
      url ? h('a', { class: 'btn primary block', href: url, target: '_blank', rel: 'noopener', download: name }, 'Open the PDF') : h('p', {}, 'The PDF is missing on this phone.'),
      url && navigator.canShare && navigator.canShare({ files: [new File([pdf], name, { type: 'application/pdf' })] })
        ? h('button', { class: 'btn block', style: 'margin-top:8px', onclick: () => navigator.share({ files: [new File([pdf], name, { type: 'application/pdf' })], title: name }).catch(() => {}) }, 'Share the PDF')
        : null),
    h('button', { class: 'btn block', onclick: () => go({ name: 'home' }) }, 'Back to sites'),
  ];
  const all = await reports.all();
  if (rec.status === 'filed') {
    const newer = superseded(rec, all);
    kids.splice(kids.length - 1, 0, newer
      ? h('p', { class: 'hint', style: 'margin:0 0 12px' }, `Corrected since: Revision ${newer.data.revision}${newer.status === 'filed' ? '' : ' (still uploading)'}.`)
      : h('button', { class: 'btn ghost block', style: 'margin-bottom:8px', onclick: () => startCorrection(rec) }, rec.data.kind === 'creek' ? 'Correct this log' : 'Correct this report'));
  }
  if (rec.status !== 'filed') {
    kids.splice(1, 0,
      h('button', { class: 'btn block', onclick: () => flush(true) }, 'Upload now'),
      h('p', { class: 'hint', style: 'margin:6px 0 12px' }, whereItGoes(rec.data.site, rec.data.kind, rec.data.draw)));
  }
  // the one-tap test (card 411): the moment to swipe the app away, but only on a phone that lets the background run
  // (card 700, 12/7: his Pixel refused it, so a swipe there only stops the upload)
  if (rec.data.selftest && rec.status !== 'filed') {
    kids.unshift((await backgroundPermission()) === 'granted'
      ? h('div', { class: 'banner blue' }, h('strong', {}, 'Test report signed. Swipe the app away now. '), 'Leave the phone on Wi-Fi or signal; it should file with the app closed.')
      : h('div', { class: 'banner blue' }, h('strong', {}, 'Test report signed. Keep the app open until it says Report filed. '), 'This phone said no to uploading with the app closed.'));
  }
  $app.replaceChildren(...kids);
}

// ---------------------------------------------------------------------------------------------
// phone alerts (Brandon, 10/26): each person turns them on for their own phone; the Google script's hourly
// watch then alerts each thing that comes due once (Code.gs, "Phone alerts"). Nothing is emailed or texted.

const ALERTS_ABOUT = 'a heads-up when a weekly is due, and when a storm is coming, under way or over, between 7 AM and 9 PM.';

async function alertsCard(cfg) {
  if (!cfg.push_key) return null;
  const can = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const st = (await kv.get('alerts')) || {};
  const msg = h('p', { class: 'hint', style: 'margin:8px 0 0' });
  const say = (t) => { msg.textContent = t; };
  const button = (label, cls, fn) => {
    const b = h('button', { class: 'btn sm ' + cls }, label);
    b.addEventListener('click', async () => {
      b.disabled = true;
      try { await fn(); } catch (e) { say(navigator.onLine ? `That didn't work: ${e.message}` : 'That needs signal. Try again once you have some.'); }
      b.disabled = false;
    });
    return b;
  };
  const kids = [h('h2', {}, 'Phone alerts')];
  // His Pixel ran a copy installed from Brave (12/8: no alerts came, and every background upload was refused). Brave
  // takes out Background Sync and seldom delivers web alerts; the app is built for Chrome on Android.
  if (navigator.brave) {
    kids.push(h('div', { class: 'banner amber', style: 'margin:0 0 10px' },
      "This copy of the app runs in Brave. Brave blocks the app's alerts and background uploads. Open the app's address in Chrome, add it to your Home Screen from there, sign in, and turn alerts on in that copy.",
      h('div', { class: 'small', style: 'margin-top:6px' }, 'The address: ', h('strong', { style: 'user-select:all' }, location.host + location.pathname.replace(/index\.html$/, '')))));
  }
  if (!can) {
    kids.push(h('p', { class: 'hint', style: 'margin-top:0' }, /iPhone|iPad/.test(navigator.userAgent)
      ? 'On an iPhone, alerts work once the app is on your Home Screen: tap Share, then "Add to Home Screen", and open the app from there.'
      : "This phone's browser can't show alerts from the app."));
  } else if (Notification.permission === 'denied') {
    kids.push(h('p', { class: 'hint', style: 'margin-top:0' }, "Alerts are blocked for this app in the phone's settings. Allow its notifications there, then come back here."));
  } else if (st.on) {
    kids.push(h('p', { class: 'hint', style: 'margin-top:0' }, 'On for this phone: ' + ALERTS_ABOUT),
      h('div', { class: 'row' },
        button('Send a test', '', async () => { await act('push_test', { endpoint: st.endpoint }); say('Sent. It should show on this phone in a few seconds.'); }),
        button('Turn off', 'ghost', async () => { await alertsOff(); renderHome(); })));
  } else {
    kids.push(h('p', { class: 'hint', style: 'margin-top:0' }, 'Get ' + ALERTS_ABOUT + ' Nothing is emailed or texted.'),
      button('Turn on alerts', 'primary', async () => {
        if (await alertsOn(cfg, say)) renderHome();
      }));
  }
  kids.push(msg);
  return h('div', { class: 'card', id: 'card-alerts' }, kids);
}

function keyBytes(b64u) {
  const s = atob(b64u.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}

async function alertsOn(cfg, say) {
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') {
    say("Alerts weren't allowed. You can allow them in the phone's settings for this app.");
    return false;
  }
  const reg = await navigator.serviceWorker.ready;
  const key = keyBytes(cfg.push_key);
  let sub = await reg.pushManager.getSubscription();
  // set up under an older key (one made again on the laptop): start over
  const had = sub && sub.options && sub.options.applicationServerKey && new Uint8Array(sub.options.applicationServerKey);
  if (sub && had && !(had.length === key.length && had.every((b, i) => b === key[i]))) {
    await sub.unsubscribe();
    sub = null;
  }
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  await act('push_on', { sub: sub.toJSON(), label: navigator.userAgent.slice(0, 80) });
  await kv.set('alerts', { on: true, endpoint: sub.endpoint });
  return true;
}

async function alertsOff() {
  const st = (await kv.get('alerts')) || {};
  await kv.set('alerts', { on: false });
  if ('serviceWorker' in navigator) {
    const reg = await navigator.serviceWorker.ready;
    const sub = reg.pushManager && await reg.pushManager.getSubscription();
    if (sub) await sub.unsubscribe().catch(() => {});
  }
  if (st.endpoint) await act('push_off', { endpoint: st.endpoint });
}

// ---------------------------------------------------------------------------------------------
// correcting a signed report (Brandon, 10/26). A correction is a copy of the report's latest version that
// the inspector fixes and signs again, saying what changed. It keeps the inspection's weather and photos, and its
// date and the original's file name unless the inspector moves the day under When and where (12/2); action items
// can be reworded and added, not dropped or closed.

// the newer version of this report on the phone, if it has been corrected
function superseded(rec, all) {
  const root = rec.data.revises || rec.data.id;
  const n = rec.data.revision || 0;
  return all.filter((r) => r.data.revises === root && (r.data.revision || 0) > n && r.status !== 'draft')
    .sort((a, b) => b.data.revision - a.data.revision)[0] || null;
}

async function startCorrection(orig) {
  const root = orig.data.revises || orig.data.id;
  const line = (await reports.all()).filter((r) => (r.data.revises || r.data.id) === root);
  const open = line.find((r) => r.status === 'draft');
  if (open) return go({ name: 'inspect', id: open.id });
  if (line.some((r) => r.status === 'signed')) return toast('The last correction is still uploading. Correct it again once it has.');
  const latest = line.sort((a, b) => (a.data.revision || 0) - (b.data.revision || 0)).pop();
  const id = uid();
  const R = JSON.parse(JSON.stringify(latest.data));
  Object.assign(R, {
    id, revises: root, revision: (latest.data.revision || 0) + 1, revision_reason: '',
    supersedes: { id: latest.data.id, revision: latest.data.revision || 0, signed_ms: latest.data.signature ? latest.data.signature.signed_ms : null },
    signature: null, app_version: APP_VERSION,   // finished_ms stays the signed report's until a finish is typed
  });
  delete R.vehicle_from;
  // the photos come along; one missing on this phone is left out
  const photos = [];
  for (const p of R.photos) {
    const b = await blobs.get(`photo:${latest.id}:${p.id}`);
    if (!b) continue;
    await blobs.put(`photo:${id}:${p.id}`, b);
    photos.push(p);
  }
  R.photos = photos;
  // so do the voice clips (the laptop's transcript of the original stays in its own folder)
  const clips = [];
  for (const c of R.voice || []) {
    const b = await blobs.get(clipKey(latest.id, c.id));
    if (!b) continue;
    await blobs.put(clipKey(id, c.id), b);
    clips.push(c);
  }
  R.voice = clips;
  const now = Date.now();
  await reports.put({ id, site_id: latest.site_id, status: 'draft', created_ms: now, updated_ms: now, data: R, files: [],
    meta: { pdf_name: latest.meta.pdf_name, pdf_name_final: latest.meta.pdf_name_final, from_date: latest.data.date } });
  go({ name: 'inspect', id });
}

// A QSP corrects a delegate's report (Brandon, 11/20: "Since Blake is my delegate, I need the ability to get into the app
// and submit corrections as the QSP"). His phone doesn't hold it, so the newest version and its photos come from the
// script. The delegate stays the inspector of record (his bill and the history keep his name); the QSP signs the
// correction, and the PDF says so.
async function startQspCorrection(site, row, progress) {
  const root = row.key;
  const line = (await reports.all()).filter((r) => (r.data.revises || r.data.id) === root);
  const open = line.find((r) => r.status === 'draft');
  if (open) return go({ name: 'inspect', id: open.id });
  if (line.some((r) => r.status === 'signed')) return toast('The last correction is still uploading. Correct it again once it has.');
  const cfg = await kv.get('config');
  const src = await qspSource(site.id, root);
  const latest = src.report;
  const id = uid();
  const R = JSON.parse(JSON.stringify(latest));
  const me = cfg.inspector;
  Object.assign(R, {
    id, revises: root, revision: (latest.revision || 0) + 1, revision_reason: '',
    supersedes: { id: src.record_id, revision: latest.revision || 0, signed_ms: latest.signature ? latest.signature.signed_ms : null },
    signature: null, app_version: APP_VERSION,   // finished_ms stays the signed report's until a finish is typed
    corrected_by: { id: me.id, name: me.name, short: me.short, title: me.title, cert: me.cert || '', role: me.role },
  });
  delete R.vehicle_from;
  const photos = [];
  for (let i = 0; i < src.photos.length; i++) {
    const p = src.photos[i];
    const ph = R.photos.find((x) => x.id === p.photo_id);
    if (!ph) continue;
    progress(`Photo ${i + 1} of ${src.photos.length}…`);
    await blobs.put(`photo:${id}:${ph.id}`, await qspPhoto(site.id, root, p.file_id));
    photos.push(ph);
  }
  R.photos = photos;
  R.voice = [];
  const now = Date.now();
  await reports.put({ id, site_id: site.id, status: 'draft', created_ms: now, updated_ms: now, data: R, files: [], fetched: true,
    meta: { pdf_name: site.pdf_name, pdf_name_final: src.pdf_name, from_date: latest.date } });
  go({ name: 'inspect', id });
}

function correctionCard() {
  const { R } = cur;
  const signed = R.supersedes && R.supersedes.signed_ms ? ` (signed ${fmtLocal(R.supersedes.signed_ms, R.tz)})` : '';
  const qsp = R.corrected_by ? ` ${R.inspector.name} stays the inspector; you sign the correction as ${R.corrected_by.title}.` : '';
  const word = kindWord(R.kind);
  return card('fix', `Correcting the ${mdy(R.date)} ${word}`,
    h('p', { class: 'hint', style: 'margin-top:0' }, `Revision ${R.revision} of the ${R.kind === 'creek' ? 'log' : 'report'}${signed}.${qsp} Change what was wrong, say what changed, and sign again. `
      + `The corrected ${R.kind === 'creek' ? 'log' : 'report'} replaces the original (under the same name unless you change the day below); the original is kept, marked superseded.`
      + (R.kind === 'creek' ? '' : ' New action items can be added here, opened today. Items already on the signed report can\'t be dropped, and an open one can\'t be marked fixed; the next inspection does that.')),
    field('What changed, and why', h('textarea', { value: R.revision_reason, placeholder: 'e.g. Rain gauge reading was 0.30", not 3.0"', oninput: (e) => { R.revision_reason = e.target.value; save(); } })));
}

// what the upload does, in words (Brandon 10/22: the Upload button didn't say what it was going to do)
function whereItGoes(site, kind, draw) {
  const folder = site.test ? 'the test folder in Brandon\'s My Drive' : site.trial ? 'the job\'s trial folder on the shared drive' : 'the job folder on the shared drive';
  if (kind === 'missed') return `Uploading puts this record in ${folder}, for the Annual Report. No email goes out; Brandon sees it on his morning list.`;
  if (kind === 'bank') return `Uploading puts the notes and photos in ${draw && draw.folder ? `the ${draw.folder} folder` : 'the job folder'} on the shared drive, for Brandon's PACS report. No email goes out.`;
  if (kind === 'creek') return `Uploading puts the log and photos in ${site.test ? folder : `the job's ${(site.creek && site.creek.folder) || 'Creek Monitoring'} folder on the shared drive`}. No email goes out; Brandon reports to the Water Board from it.`;
  const mail = site.email_to === null || site.email_to === undefined
    ? site.trial ? ' Trial site: no email.' : ' No email is set up for this site.'
    : ` A report email${site.email_to ? ' to ' + site.email_to : ''} then waits in Brandon\'s Gmail drafts; nothing goes out until he sends it.`;
  return `Uploading puts the PDF and photos in ${folder}.${mail}`;
}

function filedNote(rec) {
  const site = rec.data.site;
  const where = site.test ? 'In the test folder.' : 'In the job folder on the shared drive.';
  if (rec.data.kind === 'missed') return `${where} Kept for the Annual Report; no email.`;
  if (rec.data.kind === 'bank') return `In the ${rec.data.draw && rec.data.draw.folder ? rec.data.draw.folder + ' folder' : 'job folder'} on the shared drive, for Brandon's PACS report. No email.`;
  if (rec.data.kind === 'creek') return site.test ? `${where} No email.` : `In the job's ${(site.creek && site.creek.folder) || 'Creek Monitoring'} folder on the shared drive. No email.`;
  if (!(rec.filed && rec.filed.drafted)) return where;
  const em = rec.filed.email;
  if (em === 'updated') return `${where} The report email still waiting in Brandon's drafts now carries the corrected PDF.`;
  if (em === 'second') return `${where} Brandon had edited the first report email, so the corrected one is a second draft beside it; he sends just one.`;
  if (em === 'corrected') return `${where} A short note with the corrected copy is waiting in Brandon's drafts.`;
  return `${where} The report email${site.email_to ? ' to ' + site.email_to : ''} is waiting in Brandon\'s drafts for him to send.`;
}

// ---------------------------------------------------------------------------------------------
// the upload queue

// A phone says it has signal a moment before data really flows, so a failed try is retried after
// 10 s, 30 s, then every minute; the 90 s timer and reopening the app also try.
// In the background (Brandon, 11/21): when the app leaves the screen with a report still going up, it stops
// between steps and asks the offline layer (sw.js) to finish on its own, which Chrome on Android does even with
// the app closed. While the app uploads on screen, it keeps the screen awake so the phone doesn't lock mid-upload.
let retryTimer = null;
let retryStep = 0;
let handoff = null;   // stops the on-screen upload when the app goes to the background

async function flush(loud) {
  const waiting = (await reports.all()).filter((r) => r.status === 'signed');
  if (!waiting.length) return;
  const ids = waiting.map((r) => r.id);
  if (!navigator.onLine) {
    askBackgroundUpload('no signal', ids);
    if (loud) toast('No signal yet. It will upload once there is some.');
    return;
  }
  if (document.visibilityState !== 'visible') {
    askBackgroundUpload('hidden, flush', ids);
    return;
  }
  // one upload on screen at a time: a second flush (the 90 s timer, back online) must not take over the hand-off,
  // or leaving the screen would stop nothing and the app would keep the lock (card 277, 11/29)
  if (handoff) return;
  handoff = new AbortController();
  const awake = await keepAwake();
  let res;
  try {
    const up = flushQueue((r, text) => {
      uploadNote[r.id] = text;
      const el = document.getElementById('up-' + r.id);
      if (el) el.lastChild.textContent = text;
    }, handoff.signal);
    // Ask for the background pass as the upload starts, not only when the app leaves the screen: a swipe can kill the
    // app before it gets that far (card 277). The app asked for the upload lock first, so the pass waits behind it.
    // (At most 3 s: with no offline layer running, its 'ready' never comes.)
    await Promise.race([askBackgroundUpload('upload start', ids), new Promise((ok) => setTimeout(ok, 3000))]);
    res = await up;
  } finally {
    handoff = null;
    if (awake) awake.release().catch(() => {});
  }
  const { filed, failed, busy, handed } = res;
  netBadge();
  clearTimeout(retryTimer);
  if (busy) {
    // the offline layer has it: check back shortly, and it says when it's done
    for (const r of waiting) uploadNote[r.id] = 'Uploading in the background.';
    retryTimer = setTimeout(() => flush(), 30e3);
  } else if (handed) {
    askBackgroundUpload('hidden, handed off', ids);
  } else if (failed) {
    askBackgroundUpload('on-screen upload failed', ids);
    retryTimer = setTimeout(() => flush(), [10e3, 30e3, 60e3][Math.min(retryStep, 2)]);
    retryStep += 1;
    if (loud) toast('Not through yet. It will keep trying.');
  } else {
    retryStep = 0;
  }
  if (filed) afterFiled(filed);
  if (view.name === 'home' || view.name === 'done') render();
}

function afterFiled(filed) {
  toast(filed === 1 ? 'Report filed.' : `${filed} reports filed.`);
  syncConfig().then(() => { if (view.name === 'home') renderHome(); });
}

async function keepAwake() {
  try {
    if ('wakeLock' in navigator) return await navigator.wakeLock.request('screen');
  } catch (e) { /* low battery or not allowed: upload anyway */ }
  return null;
}

// the app left the screen: stop between steps, and let the background finish
async function toBackground() {
  if (handoff) handoff.abort();   // first, before any wait: a swipe can kill the app in the next moment
  const ids = (await reports.all()).filter((r) => r.status === 'signed').map((r) => r.id);
  if (!ids.length) return;
  askBackgroundUpload('hidden', ids);
}

// ---------------------------------------------------------------------------------------------
// start up

function registerSW() {
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register('sw.js').then((reg) => {
    const watch = (w) => {
      if (!w) return;
      w.addEventListener('statechange', () => {
        if (w.state === 'installed' && navigator.serviceWorker.controller) {
          swWaiting = w;
          if (view.name === 'home') renderHome();
        }
      });
    };
    if (reg.waiting && navigator.serviceWorker.controller) swWaiting = reg.waiting;
    reg.addEventListener('updatefound', () => watch(reg.installing));
  }).catch(() => {});
  navigator.serviceWorker.addEventListener('message', (e) => {
    if (e.data && e.data.type === 'uploaded' && e.data.filed) {
      afterFiled(e.data.filed);
      if (view.name === 'home' || view.name === 'done') render();
    }
  });
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    // not during an inspection, and not on the sign-in screen: on a phone's first visit the offline layer takes over
    // seconds in, and a reload there would throw away a code being typed or a sign-in link still working (11/5)
    if (reloading || ['boot', 'inspect', 'signin'].includes(view.name)) return;
    reloading = true;
    location.reload();
  });
}

async function boot() {
  registerSW();
  persist();
  netBadge();
  window.addEventListener('online', () => { netBadge(); paintRain(); setTimeout(() => { flush(); prefetchWeather(); }, 3000); });
  window.addEventListener('offline', () => { netBadge(); paintRain(); });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') { flush(); paintRain(); prefetchWeather(); }
    else { saveNow(); toBackground(); }
  });
  setInterval(() => flush(), 90e3);

  const params = new URLSearchParams(location.search);
  if (LOCAL && params.get('backend')) await kv.set('backend_override', params.get('backend'));
  await rememberBackend();

  const join = joinCode(location.hash);
  if (join) history.replaceState(history.state, '', location.pathname + location.search);
  const cfg = await kv.get('config');
  if (!cfg) {
    pendingJoin = join;
    view = { name: 'signin' };
    history.replaceState(view, '');
    return render();
  }
  view = { name: 'home' };
  history.replaceState(view, '');
  await render();
  // a link for someone else never swaps who's signed in here: that phone may hold their unsent reports
  if (join && join.trim().toUpperCase() !== String((await kv.get('code')) || '').trim().toUpperCase()) {
    toast(`This phone is signed in as ${cfg.inspector.name}. Sign out first to use that link.`);
  }
  prefetchWeather().then(syncConfig).then((c) => { if (c && view.name === 'home') renderHome(); else if (c) paintRain(); });
  flush();
}

boot();
