// The creek water quality monitoring log (Brandon, 12/2: "Let's get a form together for these types of inspections
// within the SWPPP Inspect app"). A Water Board 401 Notice of Applicability can require, during construction near a
// creek: if surface water is present, continuous visual monitoring during active construction to detect increased
// turbidity and accidental discharge of construction pollutants (oil and grease, a turbidity plume, uncured concrete);
// and, if a diversion or dewatering is used, its time, date and location, where it discharges, settleable solids or
// turbidity readings, its estimated volume, the corrective measures taken for changes in turbidity, and photos
// upstream and downstream from the same vantage points each time. Each photo carries an identifier, its date and
// time, a written description and its latitude and longitude in decimal degrees.
//
// The log records what the monitor saw. It sets no turbidity limit and makes no pass or fail call: those are
// Brandon's. Which permit and which creek come from the site (config/sites.json `creek`), never from here: this file
// is public on the app's page.

// what is looked for at each photo point; a Yes asks what was seen. Downstream is read against upstream, which is
// how an increase in turbidity shows.
export const OBS = [
  { id: 'turbid', up: 'Is the water cloudy, or is there a sediment plume?', down: 'Is the water cloudier than upstream, or is there a sediment plume?', short: 'Cloudy water or a sediment plume (downstream: cloudier than upstream)' },
  { id: 'sheen', up: 'An oil or fuel sheen on the water?', down: 'An oil or fuel sheen on the water?', short: 'Oil or fuel sheen' },
  { id: 'material', up: 'Concrete, trash or other construction material in the water?', down: 'Concrete, trash or other construction material in the water?', short: 'Concrete, trash or construction material' },
];

export const POINTS = [
  { id: 'up', label: 'Upstream', where: 'above the work', letter: 'U' },
  { id: 'down', label: 'Downstream', where: 'below the work', letter: 'D' },
];

export const READ_KINDS = [
  { id: 'ntu', label: 'Turbidity', unit: 'NTU' },
  { id: 'ss', label: 'Settleable solids', unit: 'mL/L' },
];
export const READ_AT = [
  { id: 'up', label: 'Upstream' },
  { id: 'down', label: 'Downstream' },
  { id: 'discharge', label: 'Discharge' },
];

export const LOG_PICKS = ['No change upstream to downstream', 'No sheen or construction material in the water', 'Work stopped for the day'];

// a new log's creek section; the photo points' vantage notes carry over from the last log, so the monitor stands in
// the same spots (Att. B IV.B: successive photos from the same vantage point)
export function newCreek(last) {
  const pts = (last && last.points) || {};
  const point = (k) => ({ where: (pts[k] && pts[k].where) || '', ...Object.fromEntries(OBS.map((o) => [o.id, null])), notes: {} });
  return {
    activity: '',
    in_water: null,
    water: null,
    points: { up: point('up'), down: point('down') },
    log: [],
    diversion: null,
    div: { where: '', discharge: '', start: '', end: '', volume_gal: '', volume_how: '', readings: [], corrective: '' },
    incident: null,
    inc: { what: '', time: '', where: '', done: '' },
    notes: '',
    photo_n: 0,
  };
}

const pad2 = (n) => String(n).padStart(2, '0');

// A photo's identifier, unique to the log: the site's prefix, the log's day and start time, and the photo's own number,
// given when it was added and kept through a correction ('GC-261203-0715-03').
export function photoId(R, p, hhmm) {
  const prefix = (R.site && R.site.creek && R.site.creek.photo_id) || 'CM';
  const [y, m, d] = R.date.split('-');
  return `${prefix}-${y.slice(2)}${m}${d}-${(hhmm || '').replace(':', '')}-${pad2(p.seq || 0)}`;
}

// 'Creek Monitoring Log - 100 Main St (12.03.26).pdf': what it is, then the date, as a filed document is named.
// Never ending in the ISO date, so billing's report readers can't take it for a SWPPP inspection.
export function creekPdfName(template, R) {
  const [y, m, d] = R.date.split('-');
  return (template || 'Creek Monitoring Log - {name} ({mmddyy}).pdf')
    .replace('{name}', R.site.name).replace('{mmddyy}', `${m}.${d}.${y.slice(2)}`).replace('{date}', `${m}.${d}.${y.slice(2)}`);
}

export const clock = (hhmm) => {
  if (!hhmm) return '';
  const [h, mi] = hhmm.split(':').map(Number);
  return `${((h + 11) % 12) + 1}:${pad2(mi)} ${h < 12 ? 'AM' : 'PM'}`;
};

// What the form still needs before signing: [card id, words]. A Yes at a photo point asks what was seen; each point
// with water needs a photo, and every photo a description.
export function creekMissing(R) {
  const c = R.creek;
  const m = [];
  if (!c.activity.trim()) m.push(['today', 'Today: the construction activity']);
  if (!c.in_water) m.push(['today', 'Today: in-water work, yes or no']);
  if (!c.water) m.push(['today', 'Today: is there water in the creek at the work?']);
  if (c.water === 'yes') {
    for (const pt of POINTS) {
      const p = c.points[pt.id];
      const open = OBS.filter((o) => !p[o.id]).length;
      if (open) m.push([pt.id, `${pt.label}: ${open} not answered`]);
      const noNote = OBS.filter((o) => p[o.id] === 'yes' && !(p.notes[o.id] || '').trim()).length;
      if (noNote) m.push([pt.id, `${pt.label}: say what you saw`]);
      if (!R.photos.some((x) => x.ref === 'creek:' + pt.id)) m.push([pt.id, `${pt.label}: a photo`]);
    }
    if (!c.log.some((x) => x.text.trim())) m.push(['log', 'Through the day: at least one entry']);
    if (c.log.some((x) => x.text.trim() && !x.time)) m.push(['log', 'Through the day: a time on each entry']);
    if (!c.incident) m.push(['incident', 'Discharge or turbidity increase: yes or no']);
    if (c.incident === 'yes') {
      const i = c.inc;
      if (!i.what.trim() || !i.time || !i.where.trim() || !i.done.trim()) m.push(['incident', 'Discharge or turbidity increase: what, when, where and what was done']);
    }
  }
  if (!c.diversion) m.push(['diversion', 'Diversion or dewatering: yes or no']);
  if (c.diversion === 'yes') {
    const d = c.div;
    if (!d.where.trim()) m.push(['diversion', 'Diversion or dewatering: where it is']);
    if (!d.discharge.trim()) m.push(['diversion', 'Diversion or dewatering: where it discharges']);
    if (d.volume_gal === '' || d.volume_gal === null || !d.volume_how.trim()) m.push(['diversion', 'Diversion or dewatering: the estimated volume and how you estimated it']);
    if (!d.readings.length) m.push(['diversion', 'Diversion or dewatering: at least one reading']);
    if (d.readings.some((x) => x.value === '' || x.value === null || !x.time)) m.push(['diversion', 'Diversion or dewatering: a value and a time on each reading']);
  }
  // every photo says what it shows; a photo point's under its point, the others under Notes
  const card = { 'creek:up': ['up', 'Upstream'], 'creek:down': ['down', 'Downstream'], site: ['notes', 'Other photos'] };
  for (const [ref, [id, label]] of Object.entries(card)) {
    if (R.photos.some((p) => p.ref === ref && !(p.desc || '').trim())) m.push([id, `${label}: a line on what each photo shows`]);
  }
  return m;
}
