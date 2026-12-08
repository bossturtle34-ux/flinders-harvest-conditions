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
        let hfdi = null, when = null;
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
        }
        out.stations[name] = { hfdi, readingTime: when };
        console.log(name, hfdi, when);
      } catch (e) { console.log('failed', o.t, e.message); }
    }
  } catch (e) {
    out.error = e.message; console.error(e);
  }
  await browser.close();
  fs.mkdirSync('data', { recursive: true });
  fs.writeFileSync('data/hfdi.json', JSON.stringify(out, null, 1));
  if (!Object.keys(out.stations).length) process.exit(1);
})();
