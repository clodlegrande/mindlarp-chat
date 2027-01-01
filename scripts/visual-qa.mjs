// Visual QA: signs in with a local test account and captures every main screen
// in both themes. Requires the dev server, local Supabase and the mock provider
// stack from .env.local, plus `npm install --no-save puppeteer-core`.
//
//   node scripts/visual-qa.mjs [baseUrl] [outDir]
//
// Screenshots land in /tmp/mindlarp-qa by default.

import { mkdir, readFile } from 'node:fs/promises';
import puppeteer from 'puppeteer-core';

const BASE_URL = process.argv[2] ?? 'http://localhost:3001';
const OUT_DIR = process.argv[3] ?? '/tmp/mindlarp-qa';
const EMAIL = 'qa-visual@mindlarp.local';
const PASSWORD = 'QaVisual!2026x';
const QA_USER_ID = '0e36fb34-a741-44a5-87d8-45fd4d3fe0a8';

const env = Object.fromEntries(
  (await readFile(new URL('../.env.local', import.meta.url), 'utf8'))
    .split('\n')
    .filter((line) => line.includes('=') && !line.startsWith('#'))
    .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]),
);

const SAMPLE_REPLY = `## A tiny greeter

Here is a small \`greet\` function you can drop into any project:

\`\`\`ts
export function greet(name: string): string {
  // Keep it friendly and predictable.
  return \`Hello, \${name}!\`;
}
\`\`\`

- Streams token by token
- Renders **markdown**, tables and code
- Works in light and dark themes

| Call | Result |
| --- | --- |
| \`greet('Ada')\` | Hello, Ada! |
| \`greet('Lin')\` | Hello, Lin! |

> Tip: press Shift+Enter for a new line.

Read more in the [docs](https://mindlarp.com).`;

const PAGES = [
  ['chat', '/'],
  ['overview', '/overview'],
  ['projects', '/projects'],
  ['skills', '/skills'],
  ['usage', '/usage'],
  ['billing', '/billing'],
  ['settings', '/settings'],
  ['appearance', '/settings/appearance'],
];

const browser = await puppeteer.launch({
  executablePath: '/usr/bin/chromium',
  headless: 'new',
  args: [
    '--no-sandbox',
    '--disable-dev-shm-usage',
    '--hide-scrollbars',
    '--force-device-scale-factor=1',
  ],
});

await mkdir(OUT_DIR, { recursive: true });

for (const theme of ['light', 'dark']) {
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  await page.setViewport({ width: 1440, height: 900 });
  await page.evaluateOnNewDocument((theme) => {
    localStorage.setItem('ml-theme', theme);
    document.cookie = 'mindlarp_consent_v4=v4:all; Path=/; Max-Age=31536000';
  }, theme);

  await page.goto(`${BASE_URL}/sign-in`, { waitUntil: 'networkidle0' });
  await page.screenshot({ path: `${OUT_DIR}/${theme}-signin.png` });
  console.log(`${theme}-signin.png`);
  await page.type('input[type="email"]', EMAIL);
  await page.type('input[type="password"]', PASSWORD);
  await Promise.all([
    page.waitForFunction(() => location.pathname === '/', { timeout: 30000 }),
    page.click('button[type="submit"]'),
  ]);
  await page.waitForSelector('textarea', { timeout: 30000 });

  // Give the sidebar one conversation so the list is not empty.
  const newChat = await page.$('button::-p-text(New chat)');
  if (newChat) {
    await newChat.click();
    await page.waitForFunction(() => /^\/[0-9a-f-]{36}$/.test(location.pathname), {
      timeout: 30000,
    });
  }

  // Seed a finished thread through the local REST API so message bubbles,
  // prose and code blocks get captured without the cloud quota service.
  const conversationId = await page.evaluate(() => location.pathname.slice(1));
  const restHeaders = {
    apikey: env.SUPABASE_SERVICE_ROLE_KEY,
    Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
    'Content-Profile': 'chat',
    'Accept-Profile': 'chat',
    'Content-Type': 'application/json',
  };
  const seed = await fetch(`${env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/messages`, {
    method: 'POST',
    headers: { ...restHeaders, Prefer: 'return=minimal' },
    body: JSON.stringify([
      {
        id: crypto.randomUUID(),
        conversation_id: conversationId,
        user_id: QA_USER_ID,
        role: 'user',
        status: 'complete',
        note_ids: [],
        parts: [{ type: 'text', text: 'Show a tiny TypeScript code example with a heading' }],
      },
      {
        id: crypto.randomUUID(),
        conversation_id: conversationId,
        user_id: QA_USER_ID,
        role: 'assistant',
        status: 'complete',
        note_ids: [],
        parts: [{ type: 'text', text: SAMPLE_REPLY }],
      },
    ]),
  });
  if (!seed.ok) throw new Error(`seed failed: ${seed.status} ${await seed.text()}`);
  await page.reload({ waitUntil: 'networkidle0' });
  await page.waitForSelector('.prose-chat', { timeout: 30000 });
  await new Promise((resolve) => setTimeout(resolve, 400));
  await page.screenshot({ path: `${OUT_DIR}/${theme}-thread.png` });
  console.log(`${theme}-thread.png`);

  // Polish pass: pointer-following specular glow on the composer, plus the
  // scroll-to-latest button once the thread is scrolled away from the bottom.
  await page.mouse.move(720, 800);
  await new Promise((resolve) => setTimeout(resolve, 450));
  await page.evaluate(() => {
    const scroller = [...document.querySelectorAll('div')].find((node) =>
      node.className.includes('pb-48'),
    );
    if (scroller) scroller.scrollTop = 0;
  });
  await new Promise((resolve) => setTimeout(resolve, 450));
  await page.screenshot({ path: `${OUT_DIR}/${theme}-polish.png` });
  console.log(`${theme}-polish.png`);

  // Open dropdowns: the header model menu must fall downwards, composer
  // pickers must rise upwards — capture both open states.
  await page.click('header button[aria-expanded]');
  await new Promise((resolve) => setTimeout(resolve, 300));
  await page.screenshot({ path: `${OUT_DIR}/${theme}-picker-model.png` });
  console.log(`${theme}-picker-model.png`);
  await page.keyboard.press('Escape');
  await page.click('button[title="Attach notes as context"]');
  await new Promise((resolve) => setTimeout(resolve, 300));
  await page.screenshot({ path: `${OUT_DIR}/${theme}-picker-notes.png` });
  console.log(`${theme}-picker-notes.png`);
  await page.keyboard.press('Escape');

  for (const [name, path] of PAGES) {
    await page.goto(`${BASE_URL}${path}`, { waitUntil: 'networkidle0' });
    await new Promise((resolve) => setTimeout(resolve, 400));
    await page.screenshot({ path: `${OUT_DIR}/${theme}-${name}.png` });
    console.log(`${theme}-${name}.png`);
  }
  // Mobile pass: chat empty state and the navigation drawer.
  await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
  await page.goto(`${BASE_URL}/`, { waitUntil: 'networkidle0' });
  await new Promise((resolve) => setTimeout(resolve, 400));
  await page.screenshot({ path: `${OUT_DIR}/${theme}-mobile-chat.png` });
  console.log(`${theme}-mobile-chat.png`);
  await page.click('button[aria-label="Open menu"]');
  await new Promise((resolve) => setTimeout(resolve, 400));
  await page.screenshot({ path: `${OUT_DIR}/${theme}-mobile-drawer.png` });
  console.log(`${theme}-mobile-drawer.png`);

  await context.close();
}

await browser.close();
console.log(`done → ${OUT_DIR}`);
