// Rain windows (Brandon, 12/23): "I'd like for the SWPPP weather that I can pull up on my desktop to also be available in
// the app so I can get an at-a-glance of what the windows are for pre, during, and post-rain inspections."
//
// For each storm (QPE) forecast, under way or just over: when the pre-storm inspection can be done, each 24 hours that
// gets a during-storm one, and the post-storm window. No rule lives here. The storms, the window lengths and what is due
// come from weather.js, the same calls that fill the Due now cards, so the two can't say different things.
import { stormsAt, classify, whatsDue, fmtLocal, PRE_HOURS, POST_HOURS } from './weather.js';

const HOUR = 3600e3;
const DAY = 24 * HOUR;
export const OLD_HOURS = 3;   // a forecast this old says so in amber (the site cards' "weather 5 h old" chip starts here too)

// 'Mon, Dec 28, 4 PM': the Due now cards' date without the minutes (every window opens and closes on the hour)
export const when = (ms, tz) => fmtLocal(ms, tz, { minute: undefined });
// 'Mon 12/28, 4 PM': the home screen's short date ("Weekly due by Tue 12/29"), so a line fits beside the site's name
const short = (ms, tz) => fmtLocal(ms, tz, { month: 'numeric', minute: undefined }).replace(',', '');

export function ageText(ms) {
  const min = Math.max(0, Math.round(ms / 60e3));
  if (min < 60) return `${min} min old`;
  const hours = Math.round(ms / HOUR);
  return hours < 48 ? `${hours} h old` : `${Math.round(ms / DAY)} days old`;
}

// One site: { storms, none, age_ms }. Each storm: { phase: 'ahead' | 'under' | 'over', start_ms, end_ms, total, pop, pre,
// during, post }. A window is { from_ms, to_ms, tag }: tag 'due' when the Due now card asks for it, 'done' when it is open
// and the last report covered it, else ''. A window that has closed is left out.
export function siteWindows(nowMs, forecast, seen, last, tz) {
  const due = whatsDue(nowMs, forecast, seen, last, tz);
  const open = classify(nowMs, forecast, seen, null);
  const tag = (type, s, inPlay) => {
    if (due.some((d) => d.type === type && d.storm_ms === s.start_ms)) return 'due';
    return inPlay && inPlay.start_ms === s.start_ms ? 'done' : '';
  };
  const storms = [];
  for (const s of stormsAt(nowMs, forecast, seen)) {
    if (nowMs - s.end_ms > POST_HOURS * HOUR) continue;
    const phase = nowMs < s.start_ms ? 'ahead' : nowMs < s.end_ms ? 'under' : 'over';
    const shown = ((forecast && forecast.qpes) || []).find((q) => q.start_ms < s.end_ms && s.start_ms < q.end_ms);
    const during = [];
    for (let from = s.start_ms; from < s.end_ms; from += DAY) {
      const to = Math.min(from + DAY, s.end_ms);
      if (to > nowMs) during.push({ from_ms: from, to_ms: to, tag: from <= nowMs ? tag('during', s, open.during) : '' });
    }
    storms.push({
      phase, start_ms: s.start_ms, end_ms: s.end_ms,
      total: typeof s.total === 'number' ? s.total : null,
      pop: shown && typeof shown.pop === 'number' ? shown.pop : null,   // only the forecast has the chance, not the storm record
      pre: phase === 'ahead' ? { from_ms: s.start_ms - PRE_HOURS * HOUR, to_ms: s.start_ms, tag: tag('pre', s, open.next) } : null,
      during,
      post: { from_ms: s.end_ms, to_ms: s.end_ms + POST_HOURS * HOUR, tag: phase === 'over' ? tag('post', s, open.recent) : '' },
    });
  }
  return {
    storms,
    // the weather card's words for a week with no QPE
    none: storms.length ? '' : !forecast ? 'No forecast saved on this phone yet.'
      : forecast.status === 'rain' ? 'Rain in the 7-day forecast, but no QPE.' : 'No QPE in the 7-day forecast.',
    age_ms: forecast ? Math.max(0, nowMs - forecast.fetched_ms) : null,
  };
}

// a storm in one line, for the home screen: the window that is open, or the next one to open
export function stormLine(s, nowMs, tz) {
  if (s.phase === 'under') return `During storm: once every 24 h until ${short(s.end_ms, tz)}`;
  if (s.phase === 'over') return `Post-storm: by ${short(s.post.to_ms, tz)}, if the site gauge caught 0.5" or more`;
  return s.pre.from_ms <= nowMs ? `Pre-storm: before ${short(s.pre.to_ms, tz)}` : `Pre-storm: opens ${short(s.pre.from_ms, tz)}`;
}

export function stormHead(s, tz) {
  if (s.phase === 'under') return `QPE under way until ${when(s.end_ms, tz)}`;
  if (s.phase === 'over') return `QPE ended ${when(s.end_ms, tz)}`;
  return `QPE ${when(s.start_ms, tz)} to ${when(s.end_ms, tz)}`;
}

export function rainText(s) {
  return [s.total === null ? '' : `${s.total.toFixed(2)}" forecast`, s.pop === null ? '' : `${s.pop}% chance`].filter(Boolean).join(', ');
}
