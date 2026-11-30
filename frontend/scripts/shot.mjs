// Visual QA helper: screenshots routes at several widths and reports horizontal overflow + console errors.
//   npm run build && npx vite preview --port 4173      (in another terminal)
//   node scripts/shot.mjs /dashboard /events --widths 1440,768,390 --out ./shots
// Needs Chrome/Edge installed (CHROME_PATH overrides the auto-detected binary).
import puppeteer from 'puppeteer-core';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args.splice(i, 2)[1] : def; };
const widths = opt('widths', '1440,768,390').split(',').map(Number);
const out = opt('out', './shots');
const base = opt('base', 'http://localhost:4173');
const login = opt('login', ''); // email:password — signs in through the backend first (api mode)
const apiBase = opt('api', 'http://localhost:4000');
const routes = args.length ? args : ['/dashboard'];

const candidates = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].filter(Boolean);
const executablePath = candidates.find((p) => existsSync(p));
if (!executablePath) throw new Error('No Chrome/Edge found — set CHROME_PATH');

mkdirSync(out, { recursive: true });
let auth = null;
if (login) {
  const [email, ...pw] = login.split(':');
  const r = await fetch(apiBase + '/v1/auth/staff/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: pw.join(':') }) });
  const d = (await r.json()).data;
  if (!d) throw new Error('login failed');
  const ms = d.memberships.map((m) => ({ id: m.event.id, event: m.event.name.en, org: m.organization.name, role: m.role, roleKey: m.role, status: m.event.status[0].toUpperCase() + m.event.status.slice(1), initials: 'TE' }));
  auth = { access: d.accessToken, refresh: d.refreshToken, session: { user: { id: d.user.id, name: d.user.fullName, email: d.user.email, role: 'Organizer owner', roleKey: ms[0]?.roleKey, isPlatformAdmin: d.user.isPlatformAdmin }, event: ms[0] ? { id: ms[0].id, name: ms[0].event, status: ms[0].status } : null, memberships: ms } };
}
const browser = await puppeteer.launch({ executablePath, headless: 'new' });
let bad = 0;
for (const route of routes) {
  for (const w of widths) {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    if (auth) await page.evaluateOnNewDocument((a) => { localStorage.setItem('tx.accessToken', a.access); localStorage.setItem('tx.refreshToken', a.refresh); localStorage.setItem('tx.session', JSON.stringify(a.session)); }, auth);
    await page.setViewport({ width: w, height: 900, deviceScaleFactor: 1 });
    await page.goto(base + route, { waitUntil: 'networkidle0' });
    await new Promise((r) => setTimeout(r, 500));
    const overflow = await page.evaluate(() => {
      const de = document.documentElement;
      const wide = [...document.querySelectorAll('body *')].filter((el) => el.getBoundingClientRect().right > innerWidth + 1 && !el.closest('[data-allow-overflow],table,[role=tablist]')).slice(0, 3).map((el) => `${el.tagName.toLowerCase()}.${String(el.className).split(' ')[0]}`);
      return { x: de.scrollWidth - innerWidth, wide };
    });
    const file = join(out, `${route.replace(/\W+/g, '_').replace(/^_|_$/g, '') || 'home'}-${w}.png`);
    await page.screenshot({ path: file, fullPage: true });
    const flag = overflow.x > 1 || errors.length;
    if (flag) bad++;
    console.log(`${flag ? 'FAIL' : 'ok  '} ${route} @${w}  overflowX=${overflow.x}${overflow.wide.length ? ` (${overflow.wide.join(', ')})` : ''}${errors.length ? `  errors: ${errors.slice(0, 2).join(' | ')}` : ''}  → ${file}`);
    await page.close();
  }
}
await browser.close();
process.exit(bad ? 1 : 0);
