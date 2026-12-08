// The PACS bank walk (Brandon, 11/4): field notes for the PACS progress report, walked against one draw.
// The walker checks each item the draw bills (config/sites.json `draw.items`, set when the package is filed)
// and notes what the report's sections ask. Dollars, percent observed, "is the billing acceptable" and the
// PACS flags are not here on purpose: those stay Brandon's calls in /pacs-pr.
//
// The note boxes follow the PACS report (the Farroll Word report and the Emerald / Del Rio Comments tab) and
// the walk sheet that came before this (pacs-pr's assets/field-inspection-form.html).

// what the walker saw of a billed item, against the billing (Brandon, 11/17: "the done button is kind of misleading.
// Does 'done' mean just that? Draws amount is done? Because the overall budget item can still be very much not
// done"). The mark is about this draw's billing: is the work it pays for there? How far along the whole line is shows
// beside it as the percent billed to date (progressText). Anything but Matches asks what they saw on the boxed form.
export const SEEN = [
  { id: 'ok', label: 'Matches billing', tone: 'good' },
  { id: 'behind', label: 'Looks behind', tone: 'bad' },
  { id: 'unseen', label: "Couldn't see", tone: '' },
];
// walks marked before 11/17 kept the old words
export const SEEN_LABEL = { done: 'Done', partly: 'Partly', not: 'Not done', ...Object.fromEntries(SEEN.map((x) => [x.id, x.label])) };
export const seenGood = (s) => s === 'ok' || s === 'done';

// "31% of $1.51M billed to date (24% before this draw)": the whole budget line, from the draw package (`budget` and
// `to_date` on the item, this draw included). Blank when the package didn't give them.
export function progressText(x) {
  if (x.budget === null || x.budget === undefined || x.to_date === null || x.to_date === undefined) return '';
  const b = Number(x.budget);
  const t = Number(x.to_date);
  if (!b) return '';
  const pct = (v) => `${Math.round(v)}%`;
  const short = b >= 1e6 ? `$${(b / 1e6).toFixed(2)}M` : '$' + Math.round(b).toLocaleString('en-US');
  return `${pct((100 * t) / b)} of ${short} billed to date (${pct((100 * (t - (Number(x.billed) || 0))) / b)} before this draw)`;
}

export const NOTES = [
  { id: 'site_work', title: 'Site work', hint: 'Outside the buildings: paving, walks, fences, landscaping, utilities.', picks: ['No site work this period'] },
  { id: 'vertical', title: 'Building and unit work', hint: 'Unit by unit, inside and out: what you saw and how far along it is.', picks: [] },
  { id: 'upcoming', title: 'Upcoming work', hint: 'What the contractor or owner says is next, about the next 30 days. Ask whoever you meet.', picks: ['No info available'] },
  { id: 'trades', title: 'Trades on site', hint: 'Who was working and roughly how many. Company names off trucks help.', picks: ['No workers on site'] },
  { id: 'materials_on', title: 'Materials stored on site', hint: 'What, where, and roughly how much.', picks: ['None observed'] },
  { id: 'materials_off', title: 'Materials stored off site', hint: 'Only if someone mentions it.', picks: ['None reported'] },
  { id: 'changes', title: 'Change orders', hint: 'Approved or pending, extra work, budget moves. Dollar amounts if offered.', picks: ['None reported'] },
  { id: 'schedule', title: 'Schedule and delays', hint: 'Ahead, on pace or behind, and why.', picks: ['On schedule, no delays reported'] },
  { id: 'permits', title: 'Permits and inspections', hint: 'Inspection cards or notices posted, city inspections, any stop-work notice or red tag.', picks: ['Nothing new observed', 'No stop-work notice posted'] },
  { id: 'issues', title: 'Other issues', hint: 'Safety, theft or vandalism, disputes with subs, anything that felt off.', picks: ['None'] },
  { id: 'questions', title: "Questions you couldn't answer", hint: "Anything you couldn't check or weren't sure how to judge. List it rather than guess.", picks: ['None'] },
];

export const WEATHER_PICKS = ['Clear and dry', 'Overcast', 'Rain', 'Windy', 'Muddy ground'];

export const money = (n) => (n === null || n === undefined || n === '' ? '--'
  : '$' + Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));

// Google Maps for a site: the street address when it has one (a navigation app finds the door), else the pin
export function mapUrl(site) {
  const addr = String((site && site.address) || '').trim();
  const q = /^\d/.test(addr) ? addr : site && typeof site.lat === 'number' ? `${site.lat},${site.lon}` : addr;
  return q ? 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(q) : '';
}

// The walk notes' file name: 'PR#03 Walk Notes - 1345 Farroll Rd (11.05.26).pdf', the house pattern for a
// filed document (what it is, then the date)
export function walkPdfName(template, R) {
  const [y, m, d] = R.date.split('-');
  const pr = (R.draw && R.draw.pr) || '';
  let name = (template || 'PR#{pr} Walk Notes - {name} ({mmddyy}).pdf');
  if (!pr) name = name.replace(/PR#\{pr\}\s*/, '');
  return name.replace('{pr}', pr).replace('{name}', R.site.name).replace('{mmddyy}', `${m}.${d}.${y.slice(2)}`).replace('{date}', R.date);
}

// The loose form (Brandon, 11/17): "since there's not like a formal template that we provide, like it goes into the
// Excel spreadsheet, I'd rather have the form be a little more loosey-goosey, basically a place for me to dump in
// notes, because I'm talking to these contractors and they're bringing up different disparate things, and I don't
// want to be clicking into a bunch of random boxes." One notes box and a record button; the draw's items are a
// reference list with optional taps. Since 12/8 nothing on any bank walk is required to sign (bankGaps in main.js).
// Claude's pick (his to change): every walker but a QSP delegate gets it, so Brandon's walks are loose and Blake's
// keep the prompts, which help someone who doesn't write the PACS report himself. Keyed on the inspector's role,
// which already reaches the phone, so it needs no script push. The walk keeps its form (`walk.form`), so a
// correction or an older boxed walk still reads the way it was written.
export const looseWalk = (inspector) => !!inspector && inspector.role !== 'delegate';
export const isLoose = (R) => !!(R && R.walk && R.walk.form === 'loose');

// the picks under the notes box: a tap adds the line, nothing more
export const DUMP_PICKS = ['Nobody on site', 'No workers on site', 'No change orders reported', 'On schedule, no delays reported', 'No stop-work notice posted'];

// ---------------------------------------------------------------------------------------------
// Where a bank walk stands (Brandon, 12/8, after he walked Del Rio and Emerald on 12/7, ahead of their next packages,
// and the app still showed last month's draws as if owed: "I want those to be real clear whether they have the latest
// information or whether they're going off of last month's stuff. It's not that I can't walk them early, but I need to
// know what I'm looking at.")
//
// The walks for a PR are the site's app walks (its History rows of kind 'bank', by `pr`) and the walks done without the
// app (`draw.off_app`, `[{pr, date, by}]`, put in from the record). `draw.relabel` puts an app walk on the PR it really
// covered (`[{date, from, pr}]`: Blake's 11/12 Mills Draw #6 walk, typed up 11/14 while the site held PR#06). The
// package is in when the draw bills items or has an amount; `draw.in` is the day it came.
//   owed     the package is in and the loaded PR has no walk
//   early    the next PR has a walk (walked ahead of its package)
//   walked   the loaded PR has a walk
//   nodraw   no package and no walk
// Pure, so tests/bank_test.mjs runs it without a browser.

// the PR after this one, as wide as it: '19' -> '20', '05' -> '06', '9' -> '10'; '' when it isn't a number
export function nextPr(pr) {
  const s = String(pr === null || pr === undefined ? '' : pr).trim();
  if (!/^\d+$/.test(s)) return '';
  return String(Number(s) + 1).padStart(s.length, '0');
}

export function bankState(site) {
  const s = site || {};
  const d = s.draw || {};
  const pr = String(d.pr || '');
  const next = nextPr(pr);
  const fixes = Array.isArray(d.relabel) ? d.relabel : [];
  // an older script sends no history: the last walk is all there is
  const rows = Array.isArray(s.history) ? s.history
    : s.last && s.last.date ? [{ kind: 'bank', date: s.last.date, pr: s.last.pr, who: s.last.inspector }] : [];
  const walks = [
    ...rows.filter((r) => r && r.kind === 'bank' && r.date).map((r) => {
      const f = fixes.find((x) => x && x.date === r.date && (x.from === undefined || String(x.from) === String(r.pr || '')));
      return { pr: String(f ? f.pr : r.pr || ''), date: r.date, by: r.who || '', app: true };
    }),
    ...(Array.isArray(d.off_app) ? d.off_app : []).filter((w) => w && w.date)
      .map((w) => ({ pr: String(w.pr || ''), date: w.date, by: w.by || '', app: false })),
  ];
  const newest = (p) => (p ? walks.filter((w) => w.pr === p).sort((a, b) => b.date.localeCompare(a.date))[0] || null : null);
  const has = (Array.isArray(d.items) && d.items.length > 0) || (d.amount !== null && d.amount !== undefined && d.amount !== '');
  const walk = newest(pr);
  const ahead = newest(next);
  const state = has && !walk ? 'owed' : ahead ? 'early' : walk ? 'walked' : 'nodraw';
  return {
    state, pr, next, label: d.label || '', amount: has && d.amount !== undefined ? d.amount : null, in: d.in || '', has,
    walk, ahead, before_billing: !!(walk && d.in && walk.date < d.in),
  };
}

const md = (iso) => { const [, m, d] = String(iso).split('-').map(Number); return `${m}/${d}`; };

// "walked 11/17", "walked 11/14 by Blake", "walked 12/7 (off the app)"; `me` is the signed-in inspector's short name
export function walkedText(w, me) {
  if (!w) return '';
  return `walked ${md(w.date)}${w.by && w.by !== me ? ` by ${w.by}` : ''}${w.app ? '' : ' (off the app)'}`;
}

// 'PR#19 (Bank Draw 19)'; a label's own aside is left off, so 'Draw #11 (AIA #9)' reads 'PR#10 (Draw #11)'
export function drawName(pr, label) {
  const l = String(label || '').replace(/\s*\([^)]*\)\s*$/, '').trim();
  return pr ? `PR#${pr}${l ? ` (${l})` : ''}` : l || 'the draw';
}

// the folder a walk ahead of its package files to, as Claude names draw folders: '26.12 PR20'
export const earlyFolder = (date, pr) => `${String(date).slice(2, 4)}.${String(date).slice(5, 7)} PR${pr}`;

// The words for a site's state, on the home screen: `badge` and `line` for the folded row, `says` for the card, `start`
// for its main button (`mode` 'draw' walks the loaded draw, 'early' the next PR with no billing) and `again` for a
// second walk of a draw already walked. `today` is the site's date (YYYY-MM-DD).
export function bankWords(st, { today = '', me = '' } = {}) {
  const pr = st.pr ? `PR#${st.pr}` : '';
  const named = drawName(st.pr, st.label);
  const walked = walkedText(st.walk, me);
  const billing = st.before_billing ? `, before its billing came in ${md(st.in)}` : '';
  const early = st.ahead ? `PR#${st.next} ${walkedText(st.ahead, me).replace(/^walked/, 'walked early')}. Waiting on its package.` : '';
  // how old the app's draw is: by the day its package came in, else the day it was walked
  const since = st.in || (st.walk && st.walk.date) || '';
  const months = since && today ? (Number(today.slice(0, 4)) - Number(since.slice(0, 4))) * 12 + Number(today.slice(5, 7)) - Number(since.slice(5, 7)) : 0;
  const lead = months <= 0 ? "The app's newest draw is already walked" : months === 1 ? "The app still has last month's draw" : 'The app still has an older draw';
  const earlyStart = st.next ? { label: `Start early walk: PR#${st.next} (no billing yet)`, mode: 'early' } : { label: 'Start bank walk', mode: 'draw' };
  if (st.state === 'owed') {
    const amt = st.amount === null ? '' : money(st.amount);
    return {
      badge: { text: 'Walk owed', tone: 'red' },
      line: `New draw${st.in ? ` in ${md(st.in)}` : ''}${pr ? `: ${pr}` : ''}. Not walked yet.`,
      says: `New draw${st.in ? ` in ${md(st.in)}` : ''}: ${[pr, st.label, amt].filter(Boolean).join(', ')}. Not walked yet.`,
      start: { label: pr ? `Start bank walk: ${pr}` : 'Start bank walk', mode: 'draw' },
      again: '',
    };
  }
  if (st.state === 'early') {
    return {
      badge: { text: 'Walked early', tone: 'green' },
      line: early,
      says: `${st.walk ? `${lead}: ${named}, ${walked}${billing}. ` : st.has ? '' : 'No draw on file. '}${early}`,
      start: earlyStart,
      again: '',
    };
  }
  if (st.state === 'walked') {
    return {
      badge: { text: 'Walked', tone: 'green' },
      line: st.before_billing ? `App has ${pr || 'the draw'}, ${walked}${billing}.` : `App has ${pr || 'the draw'}, ${walked}. Next package not in yet.`,
      // a walk with no draw behind it (13th St, 11/5) holds no billing to be old
      says: st.has ? `${lead}: ${named}, ${walked}${billing}. The next package isn't in the app yet.`
        : `No draw on file. ${pr || 'The draw'} ${walked}, with no billing. The next package isn't in the app yet.`,
      start: earlyStart,
      again: pr ? `Walk ${pr} again` : '',
    };
  }
  return {
    badge: { text: 'No draw', tone: '' },
    line: 'No draw on file.',
    says: 'No draw on file. No billed items to check; note what you see.',
    start: { label: pr ? `Start bank walk: ${pr} (no billing)` : 'Start bank walk', mode: 'draw' },
    again: '',
  };
}
