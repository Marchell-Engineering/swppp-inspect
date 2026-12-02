// The one-tap upload test on the TEST site (Brandon, 12/2, card 411, after the 11/29 retest asked him to fill in and
// sign a whole report first: "It took me a while to attach the photos and fill out the whole stinking report last
// time. Just queue something up for me to submit with one click on my phone to test this out with test photos or
// whatever."). A routine weekly with every question answered the good way, made-up photos and a made-up signature,
// signed through the same steps as Sign & finish (main.js sendTestReport). He taps it and swipes the app away;
// its upload trail always goes up with it, so the result reads off Drive.

import { shownSections, shownQuestions } from './checklist.js';

export const TEST_PHOTOS = 4;

// the good answer is Yes, except for samples and discharge (the same answers the e2e walks give)
const GOOD = { g_samples: 'no', g_discharge: 'no' };

export function fillTest(R) {
  R.selftest = true;
  R.types = ['weekly'];
  R.types_touched = true;
  R.weather = { forecast: null, gauges: null, note: 'A one-tap upload test: no forecast pulled.' };
  // a few rounds: an answer can bring up a follow-on question
  for (let round = 0; round < 3; round++) {
    for (const s of shownSections(R)) {
      for (const q of shownQuestions(s, R)) {
        if (!R.answers[q.id]) R.answers[q.id] = GOOD[q.id] || (q.options.includes('yes') ? 'yes' : q.options[0]);
      }
    }
  }
  Object.assign(R.site_info, {
    phase: 'Test', activities: 'One-tap upload test', area: '0', completed: '', weather_today: 'Test',
    gauge_in: '0.00', comments: 'A one-tap upload test from the TEST site card. Nothing here is a record.',
  });
  // open items carry forward untouched
  for (const x of R.carried) x.status = 'open';
}

// A photo about the size of a real one after the app shrinks it (1600 px, 300-500 KB), so it takes as long to
// upload. Grain over a gradient: a flat picture would be a few KB and go up before he could swipe.
export async function testPhoto(n, of) {
  const W = 1600;
  const H = 1200;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const x = c.getContext('2d');
  const img = x.createImageData(W, H);
  const d = img.data;
  const hue = (n * 67) % 360;
  const [r0, g0, b0] = hsl(hue, 0.45, 0.55);
  let seed = n * 7919 + 1;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  for (let y = 0; y < H; y++) {
    const shade = 0.6 + 0.4 * (y / H);
    for (let xx = 0; xx < W; xx++) {
      const i = (y * W + xx) * 4;
      const grain = (rnd() - 0.5) * 60;
      d[i] = r0 * shade + grain;
      d[i + 1] = g0 * shade + grain;
      d[i + 2] = b0 * shade + grain;
      d[i + 3] = 255;
    }
  }
  x.putImageData(img, 0, 0);
  x.fillStyle = 'rgba(255,255,255,0.88)';
  x.fillRect(120, 420, W - 240, 360);
  x.fillStyle = '#1a1a1a';
  x.textAlign = 'center';
  x.font = 'bold 120px sans-serif';
  x.fillText(`TEST PHOTO ${n} of ${of}`, W / 2, 590);
  x.font = '56px sans-serif';
  x.fillText(`SWPPP Inspect upload test, ${new Date().toLocaleString()}`, W / 2, 700);
  return new Promise((res) => c.toBlob(res, 'image/jpeg', 0.82));
}

// a made-up signature: a scrawl and the word TEST, transparent like the pad's
export async function testSignature() {
  const c = document.createElement('canvas');
  c.width = 600;
  c.height = 180;
  const x = c.getContext('2d');
  x.strokeStyle = '#123';
  x.lineWidth = 4;
  x.lineCap = 'round';
  x.beginPath();
  for (let i = 0; i <= 60; i++) {
    const px = 30 + i * 6;
    const py = 100 - 45 * Math.sin(i / 4) * Math.exp(-i / 90);
    if (i) x.lineTo(px, py); else x.moveTo(px, py);
  }
  x.stroke();
  x.fillStyle = '#123';
  x.font = 'bold 48px sans-serif';
  x.fillText('TEST', 440, 115);
  return new Promise((res) => c.toBlob(res, 'image/png'));
}

function hsl(h, s, l) {
  const k = (n) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [f(0) * 255, f(8) * 255, f(4) * 255];
}
