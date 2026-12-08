// The report PDF, made on the phone at signing (pdfmake, bundled in vendor/). A bank walk's notes and a creek
// monitoring log have their own builders below. Section order follows the
// ComplianceGo "CA SWPPP" report Bechtel is used to: header, weather, permit, inspection type, the
// checklist, site information, sampling, action items and the signature; then the photos and the gauge
// history behind it.

import { TYPES, ANSWER_LABEL, NAL, MISSED_REASONS, shownSections, shownQuestions } from './checklist.js';
import { fmtLocal, typeReasons } from './weather.js';
import { SEEN_LABEL, NOTES, money, mapUrl, isLoose, seenGood } from './bank.js';
import { fmtSecs } from './voice.js';
import { OBS, POINTS, READ_KINDS, READ_AT, clock } from './creek.js';

const BLUE = '#24408e';
const INK = '#1b1f2a';
const MUTED = '#5b6372';
const RED = '#b3261e';
const RULE = '#d5d9e2';

const dt = (ms, tz) => (ms ? fmtLocal(ms, tz, { weekday: undefined, year: 'numeric' }) : '');
const day = (iso) => {
  const [y, m, d] = iso.split('-').map(Number);
  return `${m}/${d}`;
};
// '2026-12-02' -> 'Dec 2, 2026', the style the header and the photos print
const longDay = (iso) => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
};
const inches = (v) => (v === null || v === undefined || v === '' ? '--' : `${Number(v).toFixed(2)}"`);

function bar(text, level = 1) {
  return {
    headlineLevel: level,
    table: { widths: ['*'], body: [[{ text, color: '#fff', bold: true, fontSize: 10.5, margin: [6, 3, 6, 3] }]] },
    layout: { fillColor: BLUE, hLineWidth: () => 0, vLineWidth: () => 0 },
    margin: [0, 12, 0, 6],
  };
}

function checkbox(on) {
  const c = [{ type: 'rect', x: 0, y: 1, w: 9, h: 9, lineWidth: 0.8, lineColor: INK }];
  if (on) {
    c.push({ type: 'line', x1: 1.8, y1: 5.6, x2: 4, y2: 8.2, lineWidth: 1.6, lineColor: BLUE, lineCap: 'round' });
    c.push({ type: 'line', x1: 4, y1: 8.2, x2: 8.2, y2: 2.4, lineWidth: 1.6, lineColor: BLUE, lineCap: 'round' });
  }
  return { canvas: c, width: 12 };
}

const grid = {
  hLineWidth: () => 0.5, vLineWidth: () => 0.5, hLineColor: () => RULE, vLineColor: () => RULE,
  paddingLeft: () => 4, paddingRight: () => 4, paddingTop: () => 3, paddingBottom: () => 3,
};

const rows = {
  hLineWidth: (i, node) => (i === 0 || i === node.table.body.length ? 0 : 0.5), vLineWidth: () => 0,
  hLineColor: () => RULE, paddingLeft: () => 2, paddingRight: () => 2, paddingTop: () => 4, paddingBottom: () => 4,
};

// card 652 (12/2): a walk written up later carries the day, times and place the inspector entered, marked so
const ENTERED = ' (entered by the inspector)';
const startedText = (r, tz) => dt(r.started_ms, tz) + (r.when_by_hand ? ENTERED : '');
const finishedText = (r, tz) => dt(r.finished_ms, tz) + (r.end_ms ? ENTERED : '');
const gpsLabel = (r) => (r.gps && r.gps.set === 'site' ? 'Location' : 'GPS at start');
function gpsText(r) {
  const g = r.gps;
  if (!g) return 'no GPS fix';
  if (g.set === 'site') return `${g.lat.toFixed(5)}, ${g.lon.toFixed(5)}, the site's location, set by the inspector`;
  return `${g.lat.toFixed(5)}, ${g.lon.toFixed(5)} (±${g.acc} m)`;
}

function headerBlock(r, logo) {
  const s = r.site;
  const insp = r.inspector;
  const tz = r.tz;
  const gps = gpsText(r);
  return {
    columns: [
      logo ? { image: logo, width: 150 } : { text: 'Marchell Engineering', bold: true, color: BLUE, width: 150 },
      {
        width: '*',
        stack: [
          { text: s.name, bold: true, fontSize: 14, alignment: 'right', margin: [0, 0, 0, 6] },
          {
            table: {
              widths: [78, '*'],
              body: [
                ['Inspector', `${insp.name}, ${insp.title}`],
                ['Started', startedText(r, tz)],
                ['Finished', finishedText(r, tz)],
                ['Site', s.address || ''],
                [gpsLabel(r), gps],
              ].map(([a, b]) => [{ text: a, color: MUTED }, { text: b }]),
            },
            layout: grid,
            fontSize: 8.5,
          },
        ],
      },
    ],
    columnGap: 16,
  };
}

function weatherBlock(r) {
  const w = r.weather || {};
  const f = w.forecast;
  const g = w.gauges;
  const tz = r.tz;
  const out = [bar('Site Weather Information')];
  if (!f) {
    out.push({ text: w.note || 'The NWS forecast could not be pulled on this phone before the inspection.', italics: true, color: MUTED });
  } else {
    const last = w.last_rain ? `${day(w.last_rain.date)}: ${inches(w.last_rain.in)} (${w.last_rain.gauge})` : 'none in the past 7 days';
    const last24 = w.last24 ? `${inches(w.last24.in)} (${day(w.last24.date)}, ${w.last24.gauge})` : '--';
    out.push({
      table: {
        widths: ['*', '*', '*', '*'],
        body: [
          [r.when_by_hand ? `Conditions at ${dt(f.fetched_ms, tz)}` : 'Current conditions', 'Last rain (nearby gauges)', 'Latest daily gauge reading', '48-hour forecast'].map((t) => ({ text: t, color: MUTED, fontSize: 8 })),
          [
            f.current ? `${f.current.temp}°${f.current.unit}, ${f.current.short}` : '--',
            last,
            last24,
            `${f.pop48}% chance, ${inches(f.qpf48)} forecast`,
          ].map((t) => ({ text: t, bold: true })),
        ],
      },
      layout: grid,
    });
    const qpeText = f.qpes.length
      ? f.qpes.map((q) => `QPE forecast: ${fmtLocal(q.start_ms, tz)} to ${fmtLocal(q.end_ms, tz)}, ${inches(q.total)} at ${q.pop}% chance.`).join('\n')
      : 'No Qualifying Precipitation Event (50% chance of 0.5" or more in 24 hours) in the 7-day NWS forecast.';
    out.push({ text: qpeText, bold: f.qpes.length > 0, color: f.qpes.length ? RED : INK, margin: [0, 6, 0, 4] });
    out.push({
      table: {
        widths: [62, ...f.days.map(() => '*')],
        body: [
          [{ text: 'Forecast', color: MUTED }, ...f.days.map((d) => ({ text: day(d.date), alignment: 'center', color: MUTED }))],
          [{ text: 'Chance', color: MUTED }, ...f.days.map((d) => ({ text: `${d.pop}%`, alignment: 'center' }))],
          [{ text: 'Inches', color: MUTED }, ...f.days.map((d) => ({ text: d.qpf ? d.qpf.toFixed(2) : '0', alignment: 'center' }))],
        ],
      },
      layout: grid,
      fontSize: 8,
    });
    out.push({
      text: `NWS gridpoint forecast (${f.office} ${f.grid}, near ${f.near}), issued ${f.issued ? dt(Date.parse(f.issued), tz) : '--'}, pulled ${dt(f.fetched_ms, tz)} by the inspector's phone${r.when_by_hand && f.fetched_ms > (r.finished_ms || r.started_ms) ? ', after the walk, when it was written up' : ''}. ${f.source_url}`,
      fontSize: 7, color: MUTED, margin: [0, 3, 0, 0],
    });
  }
  if (!g) out.push({ text: 'Nearby gauge readings could not be pulled before the inspection.', fontSize: 7, color: MUTED, margin: [0, 2, 0, 0] });
  return out;
}

function permitBlock(r) {
  const p = r.site.permit || {};
  return [
    bar('Permit'),
    {
      table: {
        widths: [70, '*', 40, 62, 62, '*'],
        body: [
          ['WDID', 'Permit type', 'Risk level', 'Effective', 'Expires', 'Description'].map((t) => ({ text: t, color: MUTED, fontSize: 8 })),
          [r.site.wdid || '', p.type || 'California Construction Stormwater Permit', String(r.site.risk_level || ''), p.effective || '', p.expires || '', p.description || ''],
        ],
      },
      layout: grid,
    },
  ];
}

function typeBlock(r, title = 'Type of Inspection') {
  const why = r.types_touched
    ? 'Set by the inspector.'
    : 'Worked out from the NWS forecast and the on-site gauge (Att. D III.C.2-5): ' + typeReasons(r.classified, r.storm_gauge_in, r.tz, !!(r.weather && r.weather.forecast)).join(' ');
  return [
    bar(title),
    {
      columns: TYPES.map((t) => ({
        width: '*',
        columns: [checkbox(r.types.includes(t.id)), { width: '*', text: t.label, margin: [3, 0, 0, 0] }],
      })),
      columnGap: 10,
    },
    { text: why, fontSize: 7.5, color: MUTED, margin: [0, 5, 0, 0] },
    r.storm_gauge_in !== '' && r.storm_gauge_in !== undefined && r.classified && r.classified.recent
      ? { text: `Site gauge total over the QPE that ended ${fmtLocal(r.classified.recent.end_ms, r.tz)}: ${Number(r.storm_gauge_in).toFixed(2)}"`, fontSize: 8, margin: [0, 2, 0, 0] }
      : '',
  ];
}

function answerCells(q, a) {
  return ['yes', 'no', 'na'].map((o) => {
    if (!q.options.includes(o)) return { text: '' };
    const on = a === o;
    return {
      text: ANSWER_LABEL[o], alignment: 'center', fontSize: 8,
      color: on ? '#fff' : MUTED, bold: on,
      fillColor: on ? (q.bad === o ? RED : '#4a4f5a') : '#eef0f4',
    };
  });
}

function checklistBlocks(r, photoNumbers) {
  const out = [];
  for (const s of shownSections(r)) {
    out.push(bar(s.title));
    const body = [];
    if (s.id === 'general') {
      // the old 'NOAA forecast checked?' question, now answered by the attachment itself
      const f = r.weather && r.weather.forecast;
      body.push([
        { text: [{ text: 'NWS forecast checked: ', bold: true }, f ? `pulled ${dt(f.fetched_ms, r.tz)}, attached at the end of this report.` : 'not available on the phone; see Site Weather Information.'], fontSize: 8.5 },
        ...answerCells({ options: ['yes', 'no', 'na'], bad: 'no' }, f ? 'yes' : 'no'),
      ]);
    }
    for (const q of shownQuestions(s, r)) {
      const a = r.answers[q.id];
      const text = q.label ? [{ text: q.label + ': ', bold: true }, q.text] : q.text;
      body.push([{ text, fontSize: 8.5 }, ...answerCells(q, a)]);
      const note = q.bad && a === q.bad ? r.notes[q.id] : '';
      const pics = (photoNumbers[q.id] || []).map((n) => `Photo ${n}`).join(', ');
      if (note) body.push([{ text: [{ text: 'Noted: ', bold: true, color: RED }, note, pics ? { text: ` (${pics})`, color: MUTED } : ''], fontSize: 8.5, colSpan: 4, margin: [8, 0, 0, 0] }, '', '', '']);
    }
    out.push({
      table: { widths: ['*', 26, 26, 26], body, dontBreakRows: true },
      layout: { ...rows, vLineWidth: () => 0, paddingLeft: (i) => (i === 0 ? 2 : 1.5), paddingRight: () => 1.5 },
    });
  }
  return out;
}

function siteInfoBlock(r) {
  const si = r.site_info;
  const rowsList = [
    ['Phase of construction', si.phase],
    ['Current construction activities', si.activities],
    ['Approximate area of site exposed', si.area ? `${si.area} ac` : ''],
    ['Activities completed since the last inspection', si.completed],
    ['General weather conditions today', si.weather_today],
    ['On-site rain gauge reading', si.gauge_in === '' || si.gauge_in === undefined ? '' : inches(si.gauge_in)],
    ['Rain event (QPE start, end and length)', si.event],
    ['Additional comments and visual monitoring observations', si.comments],
  ];
  return [
    bar('Site Information'),
    {
      table: { widths: [170, '*'], body: rowsList.map(([a, b]) => [{ text: a, color: MUTED }, { text: b || '--' }]) },
      layout: rows,
    },
  ];
}

function samplingBlock(r) {
  const sm = r.sampling;
  // Only when the inspector answered Yes to samples. Opening the Sampling card and then answering No leaves an
  // empty r.sampling behind, which printed a log with "Sampler" and blank "calibrated --" lines on a report that
  // took no samples (Blake's Surf Thru 11/18; Brandon 11/19: "Does this mean Blake took samples?").
  if (!sm || (r.answers || {}).g_samples !== 'yes') return [];
  const tz = r.tz;
  const flagPh = (v) => v !== '' && v !== null && (Number(v) < NAL.ph_low || Number(v) > NAL.ph_high);
  const flagNtu = (v) => v !== '' && v !== null && Number(v) > NAL.ntu;
  const out = [bar('Sampling Log')];
  out.push({
    table: {
      widths: [120, '*'],
      body: [
        ['Sampling event type', sm.event_type],
        ['pH meter', `${sm.ph_meter || '--'}; calibrated ${sm.ph_cal || '--'}`],
        ['Turbidity meter', `${sm.ntu_meter || '--'}; calibrated ${sm.ntu_cal || '--'}`],
        ['Sampler', `${r.inspector.name}, ${r.inspector.title}`],
      ].map(([a, b]) => [{ text: a, color: MUTED }, b]),
    },
    layout: rows,
  });
  if (sm.readings.length) {
    out.push({ text: 'Field pH and turbidity', bold: true, margin: [0, 6, 0, 2] });
    out.push({
      table: {
        widths: ['*', 50, 60, 70],
        body: [
          ['Discharge location', 'pH', 'Turbidity (NTU)', 'Time'].map((t) => ({ text: t, color: MUTED, fontSize: 8 })),
          ...sm.readings.map((x) => [
            x.location,
            { text: x.ph === '' ? '--' : Number(x.ph).toFixed(2), color: flagPh(x.ph) ? RED : INK, bold: flagPh(x.ph) },
            { text: x.ntu === '' ? '--' : String(x.ntu), color: flagNtu(x.ntu) ? RED : INK, bold: flagNtu(x.ntu) },
            x.time_ms ? fmtLocal(x.time_ms, tz, { weekday: undefined, month: undefined, day: undefined }) : '',
          ]),
        ],
      },
      layout: grid,
    });
    const over = sm.readings.filter((x) => flagPh(x.ph) || flagNtu(x.ntu));
    if (over.length) {
      out.push({ text: `Over the numeric action level (pH 6.5 to 8.5, turbidity 250 NTU) at ${over.map((x) => x.location).join(', ')}.`, color: RED, bold: true, margin: [0, 4, 0, 0] });
    }
  }
  if (sm.grabs.length) {
    out.push({ text: 'Grab samples collected', bold: true, margin: [0, 6, 0, 2] });
    out.push({
      table: {
        widths: ['*', 120, 70],
        body: [
          ['Discharge location', 'Sample type', 'Time'].map((t) => ({ text: t, color: MUTED, fontSize: 8 })),
          ...sm.grabs.map((x) => [x.location, x.type, x.time_ms ? fmtLocal(x.time_ms, tz, { weekday: undefined, month: undefined, day: undefined }) : '']),
        ],
      },
      layout: grid,
    });
  }
  if (sm.notes) out.push({ text: [{ text: 'Notes: ', color: MUTED }, sm.notes], margin: [0, 4, 0, 0] });
  return out;
}

function itemsBlock(r, photoNumbers) {
  const out = [bar('Action Items')];
  const tz = r.tz;
  const all = [
    ...r.carried.map((x) => ({ ...x, carried: true })),
    // an item a QSP added in his correction of a delegate's report is his (Brandon, 11/20)
    ...r.items.map((x) => ({ ...x, carried: false, status: 'open', date: x.opened || r.date,
      inspector: x.added_rev && r.corrected_by && x.added_rev === r.revision ? r.corrected_by.name : r.inspector.name })),
  ];
  if (!all.length) {
    out.push({ text: 'There are no action items.', color: MUTED });
    return out;
  }
  const late = (x) => x.status === 'open' && x.due && x.due < localDay(r.finished_ms || r.started_ms, tz);
  out.push({
    table: {
      headerRows: 1,
      widths: [80, 52, 46, '*', 70, 52],
      body: [
        ['Item', 'Opened', 'Due', 'Description and location', 'Photos', 'Status'].map((t) => ({ text: t, color: MUTED, fontSize: 8 })),
        ...all.map((x) => [
          { text: [late(x) ? { text: 'LATE  ', color: RED, bold: true } : '', { text: x.title, bold: true }] },
          { text: `${x.date ? day(x.date) : ''}\n${x.inspector || ''}`, fontSize: 7.5 },
          { text: x.due ? day(x.due) : '', fontSize: 8 },
          {
            stack: [
              x.description || '',
              x.location ? { text: x.location, color: MUTED, fontSize: 7.5 } : '',
              x.gps ? { text: `${x.gps.lat.toFixed(5)}, ${x.gps.lon.toFixed(5)}`, link: `https://www.google.com/maps/search/?api=1&query=${x.gps.lat},${x.gps.lon}`, color: BLUE, decoration: 'underline', fontSize: 7.5 } : '',
              x.reported ? { text: `Reported fixed by ${x.reported.by}, ${day(localDay(x.reported.at, tz))}${x.reported.note ? `: ${x.reported.note}` : ''}`, color: MUTED, fontSize: 7.5 } : '',
              x.close_note ? { text: `Closed: ${x.close_note}`, fontSize: 7.5 } : '',
            ],
          },
          { text: [...(photoNumbers[x.id] || []), ...(x.from_q ? photoNumbers[x.from_q] || [] : [])].map((n) => `Photo ${n}`).join(', '), fontSize: 7.5 },
          { text: x.status === 'closed' ? `Closed ${x.closed_on ? day(x.closed_on) : ''}` : 'Open', bold: x.status !== 'closed', color: x.status === 'closed' ? MUTED : INK },
        ]),
      ],
    },
    layout: grid,
    fontSize: 8.5,
  });
  return out;
}

function localDay(ms, tz) {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));
  return p;
}

async function photoBlocks(r, loadPhoto) {
  if (!r.photos.length) return { blocks: [], numbers: {} };
  const tz = r.tz;
  const numbers = {};
  const cells = [];
  for (const [i, p] of r.photos.entries()) {
    const n = i + 1;
    const owner = p.ref && p.ref.split(':')[1];
    if (owner) (numbers[owner] = numbers[owner] || []).push(n);
    const url = await loadPhoto(p);
    const where = p.gps ? `, ${p.gps.lat.toFixed(5)}, ${p.gps.lon.toFixed(5)}` : '';
    cells.push({
      stack: [
        url ? { image: url, fit: [250, 190], alignment: 'center' } : { text: '(photo missing)', color: RED },
        { text: [{ text: `Photo ${n}. `, bold: true }, p.caption || '', { text: `  ${fmtLocal(p.taken_ms, tz, { weekday: undefined })}${where}`, color: MUTED }], fontSize: 7.5, margin: [0, 3, 0, 0] },
      ],
      unbreakable: true,
      margin: [0, 0, 0, 10],
    });
  }
  const body = [];
  for (let i = 0; i < cells.length; i += 2) body.push([cells[i], cells[i + 1] || { text: '' }]);
  return {
    blocks: [
      bar('Photos', 2),
      { table: { widths: ['*', '*'], body, dontBreakRows: true }, layout: 'noBorders' },
    ],
    numbers,
  };
}

function historyBlock(r) {
  const g = r.weather && r.weather.gauges;
  if (!g || !g.gauges.length) return [];
  const dates = g.gauges[0].days.map((d) => d.date);
  return [
    bar('Weather History (nearby public rain gauges)'),
    {
      table: {
        widths: [130, ...dates.map(() => '*')],
        body: [
          [{ text: 'Gauge', color: MUTED }, ...dates.map((d) => ({ text: day(d), alignment: 'center', color: MUTED }))],
          ...g.gauges.map((x) => [
            { text: [{ text: x.name, bold: true }, { text: `\n${x.network}, ${x.miles} mi`, color: MUTED, fontSize: 7 }] },
            ...x.days.map((d) => ({ text: d.in === null ? (d.note === 'later' ? 'in next' : 'M') : d.note === 'trace' ? 'T' : d.in.toFixed(2), alignment: 'center' })),
          ]),
        ],
      },
      layout: grid,
      fontSize: 8,
    },
    {
      text: 'Daily totals in inches from NOAA ACIS (CoCoRaHS, airport and NWS co-op gauges within 15 miles). T = trace, M = missing. Each gauge reports at its own reading hour. The on-site gauge reading is in Site Information.',
      fontSize: 7, color: MUTED, margin: [0, 3, 0, 0],
    },
  ];
}

// the forecast as the inspector's phone pulled it: the NWS forecast in words, then 6-hour chances and
// amounts for five days with the QPE hours marked
function forecastBlock(r) {
  const f = r.weather && r.weather.forecast;
  if (!f || !f.periods) return [];
  const tz = r.tz;
  const hour = (ms) => fmtLocal(ms, tz, { weekday: 'short', month: undefined, day: undefined, minute: undefined });
  const out = [bar('NWS Forecast (as checked)', 2)];
  out.push({ text: `National Weather Service forecast for ${f.near ? 'near ' + f.near : 'the site'} (${f.office} grid ${f.grid}), issued ${f.issued ? dt(Date.parse(f.issued), tz) : '--'}, pulled by the inspector's phone ${dt(f.fetched_ms, tz)}. ${f.source_url}`, fontSize: 7.5, color: MUTED, margin: [0, 0, 0, 6] });
  out.push({
    table: {
      widths: [78, '*'],
      body: f.periods.map((p) => [{ text: p.name, bold: true }, { text: p.detailed || p.short || '' }]),
    },
    layout: rows,
    fontSize: 8,
  });
  if (f.bins && f.bins.length) {
    const groups = [];
    for (let i = 0; i < f.bins.length; i += 10) groups.push(f.bins.slice(i, i + 10));
    out.push({ text: '6-hour chance of rain and forecast amount (inches); shaded = inside a Qualifying Precipitation Event', fontSize: 7.5, color: MUTED, margin: [0, 8, 0, 2] });
    for (const g of groups) {
      const shade = (b) => (b.qpe ? '#fbeceb' : null);
      out.push({
        table: {
          widths: [44, ...g.map(() => '*')],
          body: [
            [{ text: 'Starts', color: MUTED }, ...g.map((b) => ({ text: hour(b.start), alignment: 'center', fillColor: shade(b), fontSize: 6.5 }))],
            [{ text: 'Chance', color: MUTED }, ...g.map((b) => ({ text: b.pop === null ? '--' : `${b.pop}%`, alignment: 'center', fillColor: shade(b) }))],
            [{ text: 'Inches', color: MUTED }, ...g.map((b) => ({ text: b.qpf === null ? '--' : b.qpf.toFixed(2), alignment: 'center', fillColor: shade(b), bold: b.qpe }))],
          ],
        },
        layout: grid,
        fontSize: 7.5,
        margin: [0, 0, 0, 4],
      });
    }
  }
  return out;
}

function signatureBlock(r, sig) {
  const tz = r.tz;
  return [{
    unbreakable: true,
    stack: [
    bar('Certification & Signature', 0),
    {
      columns: [
        {
          width: 230,
          stack: [
            sig ? { image: sig, width: 200 } : { text: '(no signature)', color: RED },
            { canvas: [{ type: 'line', x1: 0, y1: 2, x2: 220, y2: 2, lineWidth: 0.6, lineColor: INK }] },
            { text: r.corrected_by ? `Electronic signature, on the correction (Revision ${r.revision})` : 'Electronic signature', fontSize: 7.5, color: MUTED, margin: [0, 2, 0, 0] },
          ],
        },
        {
          width: '*',
          table: {
            widths: [70, '*'],
            body: [
              // a QSP's correction of a delegate's report (Brandon, 11/20): the delegate inspected, the QSP signs
              ...(r.corrected_by ? [['Inspected by', `${r.inspector.name}, ${r.inspector.title}`], ['Signed by', r.signature.name]] : [['Inspector', r.signature.name]]),
              ['Title', r.signature.title],
              ['Certification', r.signature.cert || '--'],
              ['Signed', dt(r.signature.signed_ms, tz)],
            ].map(([a, b]) => [{ text: a, color: MUTED }, b]),
          },
          layout: rows,
        },
      ],
      columnGap: 16,
    },
    ],
  }];
}

// Couldn't inspect: the reason the permit allows (Att. D III.B.1) and what the inspector saw, kept for the
// Annual Report (III.B.2)
function missedBlock(r) {
  const why = MISSED_REASONS.find((x) => x.id === r.missed.reason) || { label: r.missed.reason, cite: '' };
  return [
    bar('Why It Could Not Be Conducted'),
    {
      table: {
        widths: [130, '*'],
        body: [
          ['Reason', `${why.label}${why.cite ? ` (Att. D ${why.cite})` : ''}`],
          ['What happened', r.missed.explain],
          ['Recorded', dt(r.started_ms, r.tz)],
        ].map(([a, b]) => [{ text: a, color: MUTED }, { text: b || '--' }]),
      },
      layout: rows,
    },
    { text: 'The permit excuses an inspection for this reason; it is explained in the Annual Report (Att. D III.B.2).', fontSize: 8, color: MUTED, margin: [0, 4, 0, 0] },
  ];
}

// A corrected report (Brandon, 10/26): what changed and why, and which signed version it replaces
function correctionBlock(r) {
  if (!r.revision) return [];
  const was = r.supersedes && r.supersedes.signed_ms ? dt(r.supersedes.signed_ms, r.tz) : '--';
  return [
    bar('Correction'),
    {
      table: {
        widths: [130, '*'],
        body: [
          ['Revision', String(r.revision)],
          ...(r.corrected_by ? [['Corrected by', `${r.corrected_by.name}, ${r.corrected_by.title}`]] : []),
          ['What changed, and why', r.revision_reason],
          // items this revision added (Brandon, 11/16): opened on the day of the correction, not the inspection's
          ...((r.items || []).some((x) => x.added_rev === r.revision)
            ? [['Action items added', r.items.filter((x) => x.added_rev === r.revision).map((x) => `${x.title}, opened ${day(x.opened)}, due ${day(x.due)}`).join('\n')]] : []),
          ['Replaces', `The ${r.supersedes && r.supersedes.revision ? `Revision ${r.supersedes.revision}` : 'original report'} signed ${was}, kept on file marked superseded`],
        ].map(([a, b]) => [{ text: a, color: MUTED }, { text: b || '--' }]),
      },
      layout: rows,
    },
  ];
}

// ---------------------------------------------------------------------------------------------
// The PACS bank walk's field notes (Brandon, 11/4): what Brandon writes the PACS progress report from. Not the
// report itself: no dollars judged, no percent observed, no billing call.

function bankHeader(r, logo) {
  const s = r.site;
  const tz = r.tz;
  const gps = gpsText(r);
  const url = mapUrl(s);
  return {
    columns: [
      logo ? { image: logo, width: 150 } : { text: 'Marchell Engineering', bold: true, color: BLUE, width: 150 },
      {
        width: '*',
        stack: [
          { text: s.name, bold: true, fontSize: 14, alignment: 'right', margin: [0, 0, 0, 6] },
          {
            table: {
              widths: [78, '*'],
              body: [
                ['Walked by', { text: r.inspector.name }],
                ['Started', { text: startedText(r, tz) }],
                ['Finished', { text: finishedText(r, tz) }],
                ['Site', url ? { text: s.address || '', link: url, color: BLUE, decoration: 'underline' } : { text: s.address || '' }],
                [gpsLabel(r), { text: gps }],
              ].map(([a, b]) => [{ text: a, color: MUTED }, b]),
            },
            layout: grid,
            fontSize: 8.5,
          },
        ],
      },
    ],
    columnGap: 16,
  };
}

function kvRows(list) {
  return {
    table: { widths: [150, '*'], body: list.map(([a, b]) => [{ text: a, color: MUTED }, typeof b === 'object' && b !== null ? b : { text: b || '--' }]) },
    layout: rows,
  };
}

function drawBlock(r) {
  const d = r.draw || {};
  const s = r.site;
  const out = [bar('Draw')];
  out.push(kvRows([
    ['Progress report', d.pr ? `PR#${d.pr}` : ''],
    ['Draw', d.label],
    ['Billed this draw', d.amount === null || d.amount === undefined ? '' : `${money(d.amount)}${d.work_dates ? `, for work ${d.work_dates}` : ''}`],
    ['Last visit', d.last_visit],
    ['For', [s.client, s.lender ? `lender ${s.lender}` : ''].filter(Boolean).join('; ')],
    ['Scope', s.scope],
  ].filter(([, b]) => b)));
  if (d.ask) out.push({ text: d.ask, fontSize: 8.5, color: MUTED, margin: [0, 4, 0, 0] });
  return out;
}

function billedBlock(r, photoNumbers) {
  const out = [bar('Billed This Draw')];
  const b = r.billed || [];
  if (!b.length) {
    // a walk ahead of its package (12/8) has no billing to check yet
    out.push({ text: r.draw && r.draw.early
      ? `Walked early, before this draw's package came in: no billed items to check. See ${isLoose(r) ? 'the notes' : 'Building and unit work'}.`
      : `No billed items were loaded for this draw; see ${isLoose(r) ? 'the notes' : 'Building and unit work'}.`, color: MUTED });
    return out;
  }
  const total = b.reduce((t, x) => t + (Number(x.billed) || 0), 0);
  const tone = (s) => (seenGood(s) ? INK : s === 'not' || s === 'behind' ? RED : '#8a5a00');
  // the whole line's progress, billed to date of its budget, before and after this draw (11/17)
  const prog = (x) => {
    if (x.budget === null || x.budget === undefined || x.to_date === null || x.to_date === undefined || !Number(x.budget)) return { text: '--', color: MUTED };
    const p = (v) => `${Math.round((100 * v) / x.budget)}%`;
    return { text: [{ text: p(x.to_date), bold: true }, { text: ` (was ${p(x.to_date - (Number(x.billed) || 0))})\nof ${money(x.budget)}`, fontSize: 7.5, color: MUTED }] };
  };
  const nw = r.not_walked || [];
  const nwTotal = nw.reduce((t, x) => t + (Number(x.billed) || 0), 0);
  out.push({
    table: {
      headerRows: 1,
      widths: [44, 92, 54, 62, 60, '*', 36],
      body: [
        ['Area', 'Work billed', 'This draw', 'Billed to date', 'Seen', 'What the walker saw', 'Photos'].map((t) => ({ text: t, color: MUTED, fontSize: 8 })),
        ...b.map((x) => [
          { text: x.area || '', bold: true },
          x.about ? { text: [x.work || '', { text: `\n${x.about}`, fontSize: 7.5, color: MUTED }] } : (x.work || ''),
          { text: money(x.billed), alignment: 'right' },
          prog(x),
          { text: SEEN_LABEL[x.seen] || (isLoose(r) ? 'not marked' : '--'), bold: !!x.seen || !isLoose(r), color: x.seen ? tone(x.seen) : MUTED },
          x.note || '',
          { text: (photoNumbers[x.id] || []).map((n) => `Photo ${n}`).join(', '), fontSize: 7.5 },
        ]),
        [{ text: nw.length ? 'Walked' : 'Total', bold: true }, '', { text: money(total), alignment: 'right', bold: true }, '', '', '', ''],
      ],
      dontBreakRows: true,
    },
    layout: grid,
    fontSize: 8.5,
  });
  // services and temporary items the draw also bills, not walked (Brandon 11/17), so the page still adds up
  if (nw.length) {
    out.push({ text: [{ text: 'Also billed, not walked (services and temporary items): ', color: MUTED },
      nw.map((x) => `${x.work} ${money(x.billed)}`).join('; '), { text: `. Draw total ${money(total + nwTotal)}.`, color: MUTED }], fontSize: 8, margin: [0, 4, 0, 0] });
  }
  return out;
}

// the loose form (11/17): the notes as written, line for line, and the voice clips by name; the transcript is made on
// the laptop after filing, so this PDF only says the clips exist. Blank stays blank, never "none".
function looseBlock(r) {
  const w = r.walk || {};
  const clips = (r.voice || []).filter((c) => c.bytes);
  const secs = clips.reduce((t, c) => t + (c.secs || 0), 0);
  const old = NOTES.filter((n) => (w[n.id] || '').trim());
  return [
    bar('Site Visit'),
    kvRows([
      ['Met on site', w.met || 'not recorded'],
      ['Talked with by phone', w.phone_with],
      ['Weather and ground', w.weather],
    ].filter(([a, b]) => b || a === 'Met on site')),
    bar('Notes'),
    (w.dump || '').trim() ? { text: w.dump.trim(), preserveLeadingSpaces: true } : { text: 'No written notes.', color: MUTED },
    ...(old.length ? [{ text: 'From the boxes this walk began with:', color: MUTED, margin: [0, 8, 0, 2] }, kvRows(old.map((n) => [n.title, w[n.id]]))] : []),
    ...(clips.length ? [
      bar('Voice Notes'),
      { text: `${clips.length} recording${clips.length > 1 ? 's' : ''}, ${fmtSecs(secs)} in all, filed with the walk data. The typed transcript is made on the laptop after filing and sits beside them.`, color: MUTED },
      { ul: clips.map((c) => `${c.file || `Voice note ${c.n}`}  (${fmtSecs(c.secs)})`), fontSize: 8.5, margin: [0, 4, 0, 0] },
    ] : []),
    w.pct !== '' && w.pct !== undefined && w.pct !== null
      ? { text: [{ text: "Walker's guess at percent complete: ", color: MUTED }, { text: `${w.pct}%`, bold: true }], margin: [0, 8, 0, 0] }
      : '',
  ];
}

function walkBlock(r) {
  if (isLoose(r)) return looseBlock(r);
  const w = r.walk || {};
  return [
    bar('Site Visit'),
    kvRows([
      ['Met on site', w.met],
      ['Talked with by phone', w.phone_with],
      ['Weather and ground', w.weather],
    ]),
    bar('Observations'),
    kvRows(NOTES.map((n) => [n.title, w[n.id]])),
    w.pct !== '' && w.pct !== undefined && w.pct !== null
      ? { text: [{ text: "Walker's guess at percent complete: ", color: MUTED }, { text: `${w.pct}%`, bold: true }, { text: "  (a field read only; the report's percent observed is Brandon's)", color: MUTED, fontSize: 7.5 }], margin: [0, 8, 0, 0] }
      : '',
  ];
}

function walkSignature(r, sig) {
  return [{
    unbreakable: true,
    stack: [
      bar('Signature', 0),
      {
        columns: [
          {
            width: 230,
            stack: [
              sig ? { image: sig, width: 200 } : { text: '(no signature)', color: RED },
              { canvas: [{ type: 'line', x1: 0, y1: 2, x2: 220, y2: 2, lineWidth: 0.6, lineColor: INK }] },
              { text: 'Electronic signature', fontSize: 7.5, color: MUTED, margin: [0, 2, 0, 0] },
            ],
          },
          {
            width: '*',
            table: { widths: [70, '*'], body: [['Walked by', r.signature.name], ['Signed', dt(r.signature.signed_ms, r.tz)]].map(([a, b]) => [{ text: a, color: MUTED }, b]) },
            layout: rows,
          },
        ],
        columnGap: 16,
      },
    ],
  }];
}

async function buildBankPdf(r, { logo, sig, loadPhoto }) {
  const pr = r.draw && r.draw.pr ? `PR#${r.draw.pr} ` : '';
  const footerText = `${r.site.name} - ${pr}Walk Notes - ${r.date}${r.revision ? ` - Rev ${r.revision}` : ''}`;
  const photos = await photoBlocks(r, loadPhoto);
  const dd = {
    pageSize: 'LETTER',
    pageBreakBefore: (node) => (node.headlineLevel === 1 && node.startPosition.verticalRatio > 0.88)
      || (node.headlineLevel === 2 && node.startPosition.verticalRatio > 0.66),
    pageMargins: [40, 36, 40, 44],
    defaultStyle: { fontSize: 9, color: INK, lineHeight: 1.12 },
    info: { title: footerText, author: r.inspector.name, subject: 'Bank walk field notes', creator: 'Marchell SWPPP Inspect' },
    footer: (page, pages) => ({
      columns: [{ text: footerText, alignment: 'left' }, { text: `Page ${page} of ${pages}`, alignment: 'right' }],
      fontSize: 7.5, color: MUTED, margin: [40, 14, 40, 0],
    }),
    content: [
      bankHeader(r, logo),
      { text: `${pr}Bank Walk Field Notes${r.revision ? ` (Revision ${r.revision})` : ''}`, alignment: 'center', bold: true, fontSize: 15, color: BLUE, margin: [0, 12, 0, 0] },
      { text: 'Notes from the site walk, for the PACS progress report. Not the report itself.', alignment: 'center', fontSize: 8, color: MUTED, margin: [0, 2, 0, 0] },
      ...drawBlock(r),
      // the loose form leads with the notes; the draw's items follow as the reference they were on the phone
      ...(isLoose(r) ? [...walkBlock(r), ...billedBlock(r, photos.numbers)] : [...billedBlock(r, photos.numbers), ...walkBlock(r)]),
      ...correctionBlock(r),
      ...walkSignature(r, sig),
      ...photos.blocks,
    ],
  };
  return new Promise((resolve, reject) => {
    try {
      window.pdfMake.createPdf(dd).getBlob(resolve);
    } catch (e) {
      reject(e);
    }
  });
}

// ---------------------------------------------------------------------------------------------
// The creek water quality monitoring log (Brandon, 12/2): what the monitor saw, upstream against downstream, any
// diversion or dewatering with its readings, any discharge; then the photos, each with its identifier, date and time,
// description and position (Order Att. B IV.B). No limit and no pass or fail: those are Brandon's calls.

const yn = (v) => (v === 'yes' ? 'Yes' : v === 'no' ? 'No' : '--');

function creekToday(r) {
  const c = r.creek;
  const s = r.site;
  const cr = s.creek || {};
  return [
    bar('Today'),
    kvRows([
      ['Project', [cr.project, s.wdid ? `WDID ${s.wdid}` : ''].filter(Boolean).join(', ')],
      ['Construction activity', c.activity],
      ['In-water work', yn(c.in_water)],
      [`Water in ${cr.water || 'the creek'} at the work`, c.water === 'no' ? 'No. The channel was dry; there was no surface water to monitor.' : yn(c.water)],
    ]),
  ];
}

function creekPoints(r, photoNumbers) {
  const c = r.creek;
  if (c.water !== 'yes') return [];
  const cell = (pt, o) => {
    const p = c.points[pt.id];
    const v = p[o.id];
    return v === 'yes'
      ? { text: [{ text: 'Yes. ', bold: true, color: RED }, p.notes[o.id] || ''] }
      : { text: yn(v) };
  };
  const nums = (id) => (photoNumbers[id] || []).map((n) => `Photo ${n}`).join(', ');
  return [
    bar('Visual Monitoring'),
    {
      table: {
        headerRows: 1,
        widths: [120, '*', '*'],
        body: [
          ['', ...POINTS.map((pt) => `${pt.label} (${pt.where})`)].map((t) => ({ text: t, color: MUTED, fontSize: 8 })),
          [{ text: 'Photo point', color: MUTED }, ...POINTS.map((pt) => ({ text: c.points[pt.id].where || '--' }))],
          ...OBS.map((o) => [{ text: o.short, color: MUTED }, ...POINTS.map((pt) => cell(pt, o))]),
          [{ text: 'Photos', color: MUTED }, ...POINTS.map((pt) => ({ text: nums(pt.id) || '--', fontSize: 8 }))],
        ],
        dontBreakRows: true,
      },
      layout: grid,
      fontSize: 8.5,
    },
    { text: 'The downstream answers compare the creek below the work with the creek above it. Each Yes is followed by what the inspector saw.', fontSize: 7.5, color: MUTED, margin: [0, 3, 0, 0] },
    bar('Monitoring Through the Day'),
    {
      table: {
        widths: [60, '*'],
        body: c.log.filter((x) => x.text.trim()).slice().sort((a, b) => (a.time || '').localeCompare(b.time || ''))
          .map((x) => [{ text: clock(x.time) || '--', bold: true }, { text: x.text.trim() }]),
      },
      layout: rows,
    },
  ];
}

function creekDiversion(r) {
  const c = r.creek;
  const d = c.div;
  const out = [bar('Diversion or Dewatering')];
  if (c.diversion !== 'yes') {
    out.push({ text: 'None in use.', bold: true });
    return out;
  }
  const span = `${d.start ? clock(d.start) : 'In place on arrival'}${d.end ? ` to ${clock(d.end)}` : ', still running at sign-off'}`;
  out.push(kvRows([
    ['Where it is', d.where],
    ['Where it discharges', d.discharge],
    ['In use', span],
    ['Estimated volume discharged', d.volume_gal === '' || d.volume_gal === null ? '' : `${Number(d.volume_gal).toLocaleString('en-US')} gallons (${d.volume_how})`],
    ['Corrective measures for changes in turbidity', d.corrective],
  ]));
  const kind = (id) => READ_KINDS.find((k) => k.id === id) || READ_KINDS[0];
  out.push({ text: 'Readings', bold: true, margin: [0, 8, 0, 2] });
  out.push({
    table: {
      headerRows: 1,
      widths: [60, 90, 120, '*'],
      body: [
        ['Time', 'Where', 'Measure', 'Reading'].map((t) => ({ text: t, color: MUTED, fontSize: 8 })),
        ...d.readings.slice().sort((a, b) => (a.time || '').localeCompare(b.time || '')).map((x) => [
          clock(x.time) || '--',
          (READ_AT.find((a) => a.id === x.at) || { label: x.at }).label,
          kind(x.kind).label,
          { text: `${x.value} ${kind(x.kind).unit}`, bold: true },
        ]),
      ],
    },
    layout: grid,
    fontSize: 8.5,
  });
  return out;
}

function creekIncident(r) {
  const c = r.creek;
  if (c.water !== 'yes') return [];
  const out = [bar('Accidental Discharge or Turbidity Increase')];
  if (c.incident !== 'yes') {
    out.push({ text: 'None seen.', bold: true });
    return out;
  }
  const i = c.inc;
  out.push(kvRows([
    ['What was seen', { text: i.what, bold: true, color: RED }],
    ['When', clock(i.time)],
    ['Where', i.where],
    ['What was done', i.done],
  ]));
  return out;
}

async function creekPhotoBlocks(r, loadPhoto) {
  if (!r.photos.length) return { blocks: [], numbers: {} };
  const tz = r.tz;
  const numbers = {};
  const label = { 'creek:up': 'Upstream', 'creek:down': 'Downstream' };
  // the photo point as the inspector described it, so the caption says where the photo was taken from
  const point = (p) => {
    if (!label[p.ref]) return 'Other photo';
    const w = (((r.creek || {}).points || {})[p.ref.split(':')[1]] || {}).where;
    return w ? `${label[p.ref]} photo point: ${w}` : `${label[p.ref]} photo point`;
  };
  const cells = [];
  for (const [i, p] of r.photos.entries()) {
    const n = i + 1;
    const owner = p.ref.startsWith('creek:') ? p.ref.split(':')[1] : 'other';
    (numbers[owner] = numbers[owner] || []).push(n);
    const url = await loadPhoto(p);
    cells.push({
      stack: [
        url ? { image: url, fit: [250, 190], alignment: 'center' } : { text: '(photo missing)', color: RED },
        { text: [{ text: `Photo ${n}  `, bold: true }, { text: p.pid || '', bold: true, color: BLUE }], fontSize: 8, margin: [0, 3, 0, 0] },
        { text: point(p), fontSize: 8 },
        { text: p.desc || '', fontSize: 8 },
        { text: `${fmtLocal(p.taken_ms, tz, { weekday: undefined, year: 'numeric' })} · ${p.gps ? `${p.gps.lat.toFixed(5)}, ${p.gps.lon.toFixed(5)}` : 'no GPS recorded'}`, fontSize: 7.5, color: MUTED },
      ],
      unbreakable: true,
      margin: [0, 0, 0, 10],
    });
  }
  const body = [];
  for (let i = 0; i < cells.length; i += 2) body.push([cells[i], cells[i + 1] || { text: '' }]);
  return {
    blocks: [
      bar('Photos', 2),
      { text: 'Each photo: its identifier, its photo point, what it shows, the date and time it was taken, and its latitude and longitude in decimal degrees. The position comes from the photo, else from the phone when the photo was taken; with neither, the photo says "no GPS recorded".', fontSize: 7.5, color: MUTED, margin: [0, 0, 0, 6] },
      { table: { widths: ['*', '*'], body, dontBreakRows: true }, layout: 'noBorders' },
    ],
    numbers,
  };
}

async function buildCreekPdf(r, { logo, sig, loadPhoto }) {
  const cr = r.site.creek || {};
  const footerText = `${r.site.name} - Creek Water Quality Monitoring Log - ${longDay(r.date)}${r.revision ? ` - Rev ${r.revision}` : ''}`;
  const photos = await creekPhotoBlocks(r, loadPhoto);
  const c = r.creek;
  const dd = {
    pageSize: 'LETTER',
    pageBreakBefore: (node) => (node.headlineLevel === 1 && node.startPosition.verticalRatio > 0.88)
      || (node.headlineLevel === 2 && node.startPosition.verticalRatio > 0.66),
    pageMargins: [40, 36, 40, 44],
    defaultStyle: { fontSize: 9, color: INK, lineHeight: 1.12 },
    info: { title: footerText, author: r.inspector.name, subject: 'Creek water quality monitoring log', creator: 'Marchell SWPPP Inspect' },
    footer: (page, pages) => ({
      // the long title takes the width it needs, so the date stays on one line (12/2, 0.3.5)
      columns: [{ text: footerText, alignment: 'left', width: '*' }, { text: `Page ${page} of ${pages}`, alignment: 'right', width: 'auto' }],
      fontSize: 7.5, color: MUTED, margin: [40, 14, 40, 0],
    }),
    content: [
      headerBlock(r, logo),
      { text: `Creek Water Quality Monitoring Log${r.revision ? ` (Revision ${r.revision})` : ''}`, alignment: 'center', bold: true, fontSize: 15, color: BLUE, margin: [0, 12, 0, 0] },
      cr.basis ? { text: `Daily field log of the ${cr.water ? cr.water + ' ' : ''}monitoring called for in ${cr.basis}.`, alignment: 'center', fontSize: 8, color: MUTED, margin: [0, 2, 0, 0] } : '',
      ...creekToday(r),
      ...creekPoints(r, photos.numbers),
      ...creekIncident(r),
      ...creekDiversion(r),
      ...(c.notes.trim() ? [bar('Notes'), { text: c.notes.trim() }] : []),
      ...correctionBlock(r),
      ...signatureBlock(r, sig),
      ...photos.blocks,
    ],
  };
  return new Promise((resolve, reject) => {
    try {
      window.pdfMake.createPdf(dd).getBlob(resolve);
    } catch (e) {
      reject(e);
    }
  });
}

// report: the inspection record; logo/sig: data URLs; loadPhoto(photo) -> data URL
export async function buildPdf(report, { logo, sig, loadPhoto }) {
  const r = report;
  if (r.kind === 'bank') return buildBankPdf(r, { logo, sig, loadPhoto });
  if (r.kind === 'creek') return buildCreekPdf(r, { logo, sig, loadPhoto });
  const date = r.date;
  const missed = r.kind === 'missed';
  const rev = r.revision ? ` (Revision ${r.revision})` : '';
  const footerText = `${r.site.name} - ${missed ? 'Inspection Not Conducted' : 'CA SWPPP'} - ${date}${r.revision ? ` - Rev ${r.revision}` : ''}`;
  const photos = await photoBlocks(r, loadPhoto);
  const dd = {
    pageSize: 'LETTER',
    pageBreakBefore: (node) => (node.headlineLevel === 1 && node.startPosition.verticalRatio > 0.88)
      || (node.headlineLevel === 2 && node.startPosition.verticalRatio > 0.66),
    pageMargins: [40, 36, 40, 44],
    defaultStyle: { fontSize: 9, color: INK, lineHeight: 1.12 },
    info: { title: footerText, author: r.inspector.name, subject: missed ? 'SWPPP inspection not conducted' : 'SWPPP inspection report', creator: 'Marchell SWPPP Inspect' },
    footer: (page, pages) => ({
      columns: [
        { text: footerText, alignment: 'left' },
        { text: `Page ${page} of ${pages}`, alignment: 'right' },
      ],
      fontSize: 7.5, color: MUTED, margin: [40, 14, 40, 0],
    }),
    content: missed ? [
      headerBlock(r, logo),
      { text: 'SWPPP Inspection Not Conducted' + rev, alignment: 'center', bold: true, fontSize: 15, color: BLUE, margin: [0, 12, 0, 0] },
      ...weatherBlock(r),
      ...permitBlock(r),
      ...typeBlock(r, 'Inspection Owed'),
      ...missedBlock(r),
      ...correctionBlock(r),
      ...signatureBlock(r, sig),
      ...photos.blocks,
      ...forecastBlock(r),
    ] : [
      headerBlock(r, logo),
      { text: 'CA SWPPP Inspection Report' + rev, alignment: 'center', bold: true, fontSize: 15, color: BLUE, margin: [0, 12, 0, 0] },
      ...weatherBlock(r),
      ...permitBlock(r),
      ...typeBlock(r),
      ...checklistBlocks(r, photos.numbers),
      ...siteInfoBlock(r),
      ...samplingBlock(r),
      ...itemsBlock(r, photos.numbers),
      ...correctionBlock(r),
      ...signatureBlock(r, sig),
      ...photos.blocks,
      ...historyBlock(r),
      ...forecastBlock(r),
    ],
  };
  return new Promise((resolve, reject) => {
    try {
      window.pdfMake.createPdf(dd).getBlob(resolve);
    } catch (e) {
      reject(e);
    }
  });
}
