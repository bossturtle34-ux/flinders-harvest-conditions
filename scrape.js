// Reads current HFDI for each station on the public BushLinx "SA Upper North" network,
// the same way a person would: open the public page, click Login Once, pick each dashboard.
const { chromium } = require('playwright');
const fs = require('fs');

const NETWORK = 'Agbyte SA Upper North Weather Network';
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const out = { updated: new Date().toISOString(), source: 'bushlinx.au public Upper North network', stations: {} };
  try {
    await page.goto('https://bushlinx.au/public/', { waitUntil: 'networkidle', timeout: 60000 });
    // Click "Login Once" in the Upper North card.
    const links = page.locator('a', { hasText: 'Login Once' });
    const n = await links.count();
    let clicked = false;
    for (let i = 0; i < n; i++) {
      const card = await links.nth(i).evaluate(a => {
        let el = a;
        for (let k = 0; k < 6 && el; k++) { el = el.parentElement; if (el && /Network|Portal|IOT Farm/.test(el.innerText)) return el.innerText; }
        return '';
      });
      if (card.split('\n').some(l => l.trim() === NETWORK)) { await links.nth(i).click(); clicked = true; break; }
    }
    if (!clicked) throw new Error('Upper North link not found');
    await page.waitForURL(/dashboard/, { timeout: 60000 });
    const select = page.locator('select').first();
    await select.waitFor({ timeout: 60000 });
    await page.waitForFunction(() => { const s = document.querySelector('select'); return s && s.options.length > 3; }, null, { timeout: 60000 });
    console.log('on', page.url());
    const options = await select.locator('option').evaluateAll(os => os.map(o => ({ v: o.value, t: o.textContent.trim() })).filter(o => o.v && !/select/i.test(o.t)));
    console.log('dashboards found:', options.length);
    for (const o of options) {
      try {
        await select.selectOption(o.v);
        // Wait for the weather card of this dashboard to show its HFDI.
        const name = o.t.replace(/\s+(COMMUNITY|WEATHER|SMP GRAPHS)$/i, '').trim();
        let hfdi = null, when = null, wx = {};
        await sleep(1500);
        for (let k = 0; k < 20 && hfdi === null; k++) {
          await sleep(1000);
          const txt = await page.locator('body').innerText();
          // Only trust numbers from this station's own weather card (its title follows "TABLE").
          const c = txt.match(/TABLE\s*\n\s*([^\n]+)\n/);
          if (!c) continue;
          const cardName = c[1].trim().toUpperCase();
          if (!o.t.toUpperCase().includes(cardName.split(/\s+/)[0])) continue;
          const part = txt.slice(c.index);
          const m = part.match(/HFDI\s*([0-9]+(?:\.[0-9]+)?)/);
          if (m) hfdi = parseFloat(m[1]);
          const w = part.match(/(\d{1,2} \w{3} \d{2} ,\w{3} \d{1,2}:\d{2}[AP]M)/);
          if (w) when = w[1];
          const num = re => { const r = part.match(re); return r ? parseFloat(r[1]) : null; };
          const dir = part.match(/Wind Direction\s*\n?\s*Now\s*([0-9.]+)\s*°\s*([NSEW]{1,3})/);
          wx = {
            temp: num(/Temperature[^\n]*\n\s*Now\s*(-?[0-9.]+)/),
            wind: num(/Wind km\/h\s*\n\s*Avg\s*([0-9.]+)/),
            gust: num(/Gust\s*([0-9.]+)/),
            dir: dir ? dir[2] : null,
            rh: num(/Humidity %\s*\n\s*Now\s*([0-9.]+)/)
          };
        }
        out.stations[name] = { hfdi, readingTime: when, ...wx };
        console.log(name, hfdi, when, JSON.stringify(wx));
      } catch (e) { console.log('failed', o.t, e.message); }
    }
  } catch (e) {
    out.error = e.message; console.error(e);
  }
  // Total Fire Ban status and fire danger rating for each district, from the CFS's public data.
  try {
    const svc = 'https://cfs.geohub.sa.gov.au/server/rest/services/CFS_Custodial_Read/South_Australia_Fire_Danger_Ratings_Read/FeatureServer/';
    const yes = v => ['yes', 'y', '1', 'true'].includes(String(v).trim().toLowerCase());
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-AU', { timeZone: 'Australia/Adelaide', day: 'numeric', month: 'numeric', year: 'numeric' }).formatToParts(new Date()).map(x => [x.type, x.value]));
    const today = Number(p.day) + '/' + Number(p.month) + '/' + p.year;   // e.g. 9/12/2026, as the CFS writes it
    const sameDay = d => { const m = String(d || '').trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/); return m && (Number(m[1]) + '/' + Number(m[2]) + '/' + m[3]) === today; };
    out.fireBans = {}; out.fireBanDate = null;
    // Each district row carries several days (tfb0..tfb4 with ratingdate_0..4); use the slot dated today.
    const flds = ['firebandistrict'].concat([0, 1, 2, 3, 4].flatMap(i => ['tfb' + i, 'ratingdate_' + i, 'firedangerrating_' + i])).join(',');
    const r = await fetch(svc + '0/query?where=1%3D1&outFields=' + flds + '&returnGeometry=false&f=json');
    const j = await r.json();
    for (const f of (j.features || [])) {
      const a = f.attributes || {};
      const n = String(a.firebandistrict || '').trim().toUpperCase();
      for (let i = 0; i <= 4; i++) {
        if (n && sameDay(a['ratingdate_' + i])) { out.fireBans[n] = { tfb: yes(a['tfb' + i]), rating: a['firedangerrating_' + i] ?? null }; out.fireBanDate = today; break; }
      }
    }
    if (!out.fireBanDate) console.log('no layer has today (' + today + ')');
    console.log('fire bans:', JSON.stringify(out.fireBans));
    // Official district outlines, saved once.
    if (!fs.existsSync('data/districts.json')) {
      const g = svc + "0/query?where=" + encodeURIComponent("firebandistrict IN ('Flinders','Mid North','FLINDERS','MID NORTH')") + '&outFields=firebandistrict&returnGeometry=true&outSR=4326&geometryPrecision=4&maxAllowableOffset=0.005&f=geojson';
      const gr = await fetch(g); const gj = await gr.json();
      console.log('district outline features:', gj && gj.features ? gj.features.length : JSON.stringify(gj).slice(0,200));
      if (gj && gj.features && gj.features.length) { fs.mkdirSync('data', { recursive: true }); fs.writeFileSync('data/districts.json', JSON.stringify(gj)); console.log('saved district outlines'); }
    }
  } catch (e) { console.log('fire ban check failed', e.message); out.fireBanError = e.message; }
  await browser.close();
  fs.mkdirSync('data', { recursive: true });
  fs.writeFileSync('data/hfdi.json', JSON.stringify(out, null, 1));
  if (!Object.keys(out.stations).length) process.exit(1);
})();
