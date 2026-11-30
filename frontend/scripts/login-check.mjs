// Smoke test of the real sign-in flow against a running backend + frontend:
//   node scripts/login-check.mjs [--base http://localhost:5173] [--email sara@txevents.example] [--password Demo-Passw0rd!]
import puppeteer from 'puppeteer-core';
import { existsSync } from 'node:fs';

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const base = opt('base', 'http://localhost:5173');
const email = opt('email', 'sara@txevents.example');
const password = opt('password', 'Demo-Passw0rd!');
const exe = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/google-chrome'].filter(Boolean).find(existsSync);

const browser = await puppeteer.launch({ executablePath: exe, headless: 'new' });
const page = await browser.newPage();
const failed = [];
page.on('response', (r) => { if (r.url().includes('/v1/') && r.status() >= 400) failed.push(`${r.status()} ${r.request().method()} ${new URL(r.url()).pathname}`); });
await page.setViewport({ width: 1440, height: 900 });

// 1. signed-out visitors are sent to /login
await page.goto(`${base}/dashboard`, { waitUntil: 'networkidle0' });
console.log('signed out →', new URL(page.url()).pathname);

// 2. wrong password shows the error state
await page.type('input[type=email], input[name=email]', email);
await page.type('input[type=password]', 'wrong-password');
await page.click('button[type=submit]');
await new Promise((r) => setTimeout(r, 1200));
console.log('wrong password banner:', await page.evaluate(() => /incorrect/i.test(document.body.innerText)));

// 3. correct password lands on the dashboard
await page.click('input[type=password]', { clickCount: 3 });
await page.type('input[type=password]', password);
await page.click('button[type=submit]');
await page.waitForFunction(() => location.pathname !== '/login', { timeout: 15000 });
await new Promise((r) => setTimeout(r, 2000));
console.log('after sign-in →', new URL(page.url()).pathname, '| heading:', await page.evaluate(() => document.querySelector('h1')?.innerText));
console.log('user chip:', await page.evaluate(() => document.querySelector('header')?.innerText.replace(/\n/g, ' · ')));

// 4. sign out
await page.click('header button[aria-haspopup=menu]');
await page.evaluate(() => [...document.querySelectorAll('[role=menuitem]')].find((b) => /sign out/i.test(b.innerText))?.click());
await new Promise((r) => setTimeout(r, 1500));
console.log('after sign out →', new URL(page.url()).pathname);
console.log('failed API calls:', failed.length ? failed : 'none');
await browser.close();
