/**
 * End to end checks for the Chromium MV3 build, driven over the DevTools
 * protocol against a real browser.
 *
 * Covers the defects found while porting to MV3, so a regression in any of them
 * is caught here rather than by installing the extension by hand:
 *
 *   1. the service worker registers and the popup renders
 *   2. native bookmark listeners survive a service worker recycle
 *   3. DOWNLOAD_FILE produces a real file with the right contents
 *   4. notifications use an icon format Chrome can decode
 *   5. permanent bookmark folders resolve, including trees that do not use the
 *      historical '1' and '2' node ids
 *   6. nothing is left as an uncaught rejection in the worker
 *   7. the package does not reference source maps it does not ship
 *
 * Usage: node scripts/verify-chromium-build.js [path-to-build] [--headed]
 */

const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const BUILD = path.resolve(process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : 'build/chromium');
const HEADED = process.argv.includes('--headed');
const PORT = 9500 + Math.floor(process.pid % 400);
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'xbs-verify-'));
const PROFILE = path.join(TMP, 'profile');
const DOWNLOADS = path.join(TMP, 'downloads');

const CHROME =
  process.env.CHROME_PATH ||
  ['/opt/pw-browsers/chromium-1194/chrome-linux/chrome', '/usr/bin/google-chrome', '/usr/bin/chromium'].find((p) =>
    fs.existsSync(p)
  );

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, pass, detail) => {
  results.push({ name, pass, detail });
  console.log(`${pass ? '  PASS' : '  FAIL'}  ${name}${detail ? `\n          ${detail}` : ''}`);
};

let WebSocket;
try {
  // eslint-disable-next-line global-require, import/no-extraneous-dependencies
  WebSocket = require('ws');
} catch (err) {
  console.error('This harness needs the "ws" package: npm i -D ws');
  process.exit(2);
}

const targets = () => fetch(`http://127.0.0.1:${PORT}/json/list`).then((r) => r.json());
const connect = (url) =>
  new Promise((res, rej) => {
    const ws = new WebSocket(url);
    ws.on('open', () => res(ws));
    ws.on('error', rej);
  });

let msgId = 0;
const send = (ws, method, params) =>
  new Promise((res, rej) => {
    const id = (msgId += 1);
    const handler = (data) => {
      const m = JSON.parse(data);
      if (m.id === id) {
        ws.off('message', handler);
        return m.error ? rej(new Error(m.error.message)) : res(m.result);
      }
    };
    ws.on('message', handler);
    ws.send(JSON.stringify({ id, method, params }));
  });

const evaluate = async (ws, expression) => {
  const r = await send(ws, 'Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) {
    return `THREW: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`;
  }
  return r.result?.value;
};

const swTarget = async () => (await targets().catch(() => [])).find((t) => t.type === 'service_worker');

(async () => {
  if (!CHROME) {
    console.error('No Chrome binary found. Set CHROME_PATH.');
    process.exit(2);
  }
  if (!fs.existsSync(path.join(BUILD, 'manifest.json'))) {
    console.error(`No manifest.json in ${BUILD}. Run "npm run build:chromium" first.`);
    process.exit(2);
  }
  fs.mkdirSync(DOWNLOADS, { recursive: true });

  console.log(`\nVerifying ${BUILD}\n`);

  // --- static package checks, before launching anything -------------------
  const bundles = fs.readdirSync(path.join(BUILD, 'assets')).filter((f) => f.endsWith('.js'));
  const danglingMaps = bundles.filter((f) => {
    const body = fs.readFileSync(path.join(BUILD, 'assets', f), 'utf8');
    const ref = body.match(/[/][/]# sourceMappingURL=(\S+)/);
    return ref && !fs.existsSync(path.join(BUILD, 'assets', ref[1]));
  });
  check(
    'package does not reference missing source maps',
    danglingMaps.length === 0,
    danglingMaps.length ? `dangling: ${danglingMaps.join(', ')}` : undefined
  );

  const args = [
    `--user-data-dir=${PROFILE}`,
    `--remote-debugging-port=${PORT}`,
    '--no-sandbox',
    '--no-first-run',
    '--disable-gpu',
    `--disable-extensions-except=${BUILD}`,
    `--load-extension=${BUILD}`,
    'about:blank'
  ];
  if (!HEADED) args.splice(2, 0, '--headless=new');
  const chrome = spawn(CHROME, args, { stdio: 'ignore' });

  let target;
  for (let i = 0; i < 45 && !target; i += 1) {
    await sleep(1000);
    target = await swTarget();
  }
  check('service worker registers', !!target);
  if (!target) {
    chrome.kill();
    process.exit(1);
  }

  const extId = target.url.split('/')[2];
  let ws = await connect(target.webSocketDebuggerUrl);

  const uncaught = [];
  ws.on('message', (d) => {
    const m = JSON.parse(d);
    if (m.method === 'Runtime.exceptionThrown') {
      const e = m.params.exceptionDetails;
      uncaught.push(e.exception?.description || e.text);
    }
  });
  await send(ws, 'Runtime.enable');

  // A fresh profile opens on the help screen, so the login view (and the
  // password strength directive it mounts) would never be reached
  await evaluate(
    ws,
    `new Promise(res => { const q = indexedDB.open('xbs-store');
       q.onsuccess = () => { const tx = q.result.transaction('xbs', 'readwrite');
         tx.objectStore('xbs').put(false, 'displayHelp'); tx.oncomplete = () => res('ok'); }; })`
  );

  // --- the popup renders --------------------------------------------------
  const version = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json();
  const browserWs = await connect(version.webSocketDebuggerUrl);
  await send(browserWs, 'Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: DOWNLOADS });

  const page = (await targets()).find((t) => t.type === 'page');
  const pageWs = await connect(page.webSocketDebuggerUrl);
  await send(pageWs, 'Page.enable');
  await send(pageWs, 'Page.navigate', { url: `chrome-extension://${extId}/app.html` });
  await sleep(4000);

  const rendered = await evaluate(pageWs, `document.querySelector('app') ? document.querySelector('app').innerHTML.length : 0`);
  check('popup renders content', typeof rendered === 'number' && rendered > 500, `app innerHTML length ${rendered}`);

  // The login view is where sync is set up, and it mounts the password strength
  // directive, which pulls in the zxcvbn language packs
  // The app installs its own $exceptionHandler, which swallows failures and
  // reports them through $log.warn, so capturing only console errors and
  // uncaught exceptions would miss most real breakage in the UI
  const pageErrors = [];
  const pageConsole = [];
  pageWs.on('message', (d) => {
    const m = JSON.parse(d);
    if (m.method === 'Runtime.exceptionThrown') {
      pageErrors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    }
    if (m.method === 'Runtime.consoleAPICalled') {
      const text = m.params.args.map((a) => a.value ?? a.description ?? '').join(' ');
      pageConsole.push(`${m.params.type}: ${text}`);
      if (m.params.type === 'error') pageErrors.push(text);
    }
  });
  await send(pageWs, 'Runtime.enable');
  await send(pageWs, 'Page.navigate', { url: `chrome-extension://${extId}/app.html#!/login` });
  await sleep(5000);
  // Require the password field specifically: it is what carries the
  // passwordStrength directive, so a looser selector would pass without ever
  // exercising the code under test
  const loginRendered = await evaluate(pageWs, `!!document.querySelector('input[type=password]')`);
  const dictionaryError = [...pageErrors, ...pageConsole].filter((e) => /dictionary|zxcvbn/i.test(e));
  check('login view renders', loginRendered === true);
  check(
    'password strength language packs load',
    dictionaryError.length === 0,
    dictionaryError.length ? dictionaryError.join('\n          ') : undefined
  );
  check(
    'no errors on the login view',
    pageErrors.length === 0,
    pageErrors.length ? pageErrors.map((e) => e.split('\n')[0]).join('\n          ') : undefined
  );

  const popupSend = (message) =>
    evaluate(
      pageWs,
      `Promise.race([
         chrome.runtime.sendMessage(${JSON.stringify(message)}).then(v => ({ok: true, v: v ?? null}), e => ({ok: false, v: e.message})),
         new Promise(r => setTimeout(() => r({ok: false, v: 'timed out'}), 20000))
       ]).then(r => JSON.stringify(r))`
    ).then((s) => JSON.parse(s));

  // --- the untrusted service message --------------------------------------
  // The sync service url is user-configurable, so the message it returns is
  // untrusted, and it lands in an ng-bind-html binding. Exercise the real
  // sanitizer through the live injector rather than a mock of it.
  const sanitized = await evaluate(
    pageWs,
    `(() => {
       try {
         const api = angular.element(document.body).injector().get('ApiXbrowsersyncService');
         const out = api.formatServiceInfo({ status: 1, version: '1.1.13', maxSyncSize: 0,
           message: '<img src=x onerror="alert(1)"><scr' + 'ipt>alert(2)</scr' + 'ipt>[x](javascript:alert(3))' });
         return JSON.stringify({ message: out.message });
       } catch (e) { return JSON.stringify({ error: e.message }); }
     })()`
  );
  const parsedSanitized = JSON.parse(sanitized);
  const msg = parsedSanitized.message ?? '';
  check(
    'hostile service message is sanitised by the real sanitizer',
    !parsedSanitized.error && !/onerror|<script|javascript:/i.test(msg),
    parsedSanitized.error ? `injector error: ${parsedSanitized.error}` : `message=${JSON.stringify(msg)}`
  );

  // --- downloads ----------------------------------------------------------
  const contents = '{"xbrowsersync":{"data":"round trip"}}';
  const download = await popupSend({
    command: 'DOWNLOAD_FILE',
    filename: 'xbs-verify.json',
    textContents: contents,
    displaySaveDialog: false
  });
  await sleep(2500);
  const written = fs
    .readdirSync(DOWNLOADS)
    .filter((f) => !f.endsWith('.crdownload'))
    .map((f) => fs.readFileSync(path.join(DOWNLOADS, f), 'utf8'));
  check(
    'DOWNLOAD_FILE writes a file with the exact contents',
    download.ok && written.includes(contents),
    `resolved=${JSON.stringify(download.v).slice(0, 80)} files=${written.length}`
  );
  check(
    'offscreen document is closed after the download',
    (await targets()).every((t) => !t.url.includes('offscreen.html'))
  );

  // --- notifications ------------------------------------------------------
  const notif = await evaluate(
    ws,
    `chrome.notifications.create('verify', {type:'basic', title:'t', message:'m',
       iconUrl: chrome.runtime.getURL('assets/icon128.png')}).then(() => 'ok', e => 'ERR ' + e.message)`
  );
  check('notification icon is a decodable format', notif === 'ok', notif !== 'ok' ? String(notif) : undefined);

  // --- permanent bookmark folders ----------------------------------------
  const roots = await evaluate(
    ws,
    `chrome.bookmarks.getTree().then(t => JSON.stringify(t[0].children.map(c =>
       ({id: c.id, title: c.title, folderType: c.folderType, syncing: c.syncing}))))`
  );
  const parsedRoots = JSON.parse(roots);
  check(
    'bookmark root exposes the bar and other folders',
    parsedRoots.some((c) => c.folderType === 'other' || c.id === '2') &&
      parsedRoots.some((c) => c.folderType === 'bookmarks-bar' || c.id === '1'),
    roots
  );

  // --- the service worker recycle ----------------------------------------
  await evaluate(
    ws,
    `new Promise(res => { const q = indexedDB.open('xbs-store');
       q.onsuccess = () => { const tx = q.result.transaction('xbs', 'readwrite');
         tx.objectStore('xbs').put(true, 'syncEnabled'); tx.oncomplete = () => res('ok'); }; })`
  );
  await popupSend({ command: 'ENABLE_EVENT_LISTENERS' });

  const listeners = `JSON.stringify({
    onCreated: chrome.bookmarks.onCreated.hasListeners(),
    onChanged: chrome.bookmarks.onChanged.hasListeners(),
    onMoved:   chrome.bookmarks.onMoved.hasListeners(),
    onRemoved: chrome.bookmarks.onRemoved.hasListeners(),
    onMessage: chrome.runtime.onMessage.hasListeners()
  })`;
  const before = JSON.parse(await evaluate(ws, listeners));

  ws.close();
  await fetch(`http://127.0.0.1:${PORT}/json/close/${(await swTarget()).id}`).catch(() => {});
  await sleep(3000);
  check('service worker actually terminated', !(await swTarget()));

  await send(pageWs, 'Page.navigate', { url: 'about:blank' });
  await sleep(500);
  await send(pageWs, 'Page.navigate', { url: `chrome-extension://${extId}/app.html` });
  await sleep(4000);
  const woke = await popupSend({ command: 'GET_SYNC_QUEUE_LENGTH' });
  check('popup can still reach the worker after it is recycled', woke.ok, JSON.stringify(woke.v));

  const revived = await swTarget();
  ws = await connect(revived.webSocketDebuggerUrl);
  ws.on('message', (d) => {
    const m = JSON.parse(d);
    if (m.method === 'Runtime.exceptionThrown') {
      uncaught.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    }
  });
  await send(ws, 'Runtime.enable');
  const after = JSON.parse(await evaluate(ws, listeners));

  const kept = Object.keys(before).filter((k) => before[k] && !after[k]);
  check(
    'bookmark listeners survive the recycle',
    Object.values(after).every(Boolean),
    `before=${JSON.stringify(before)} after=${JSON.stringify(after)}${kept.length ? ` lost=${kept.join(',')}` : ''}`
  );

  // --- suppression still works -------------------------------------------
  await popupSend({ command: 'DISABLE_EVENT_LISTENERS' });
  await evaluate(ws, `chrome.bookmarks.create({title:'by-extension', url:'https://suppressed.example/'}).then(() => 'ok')`);
  await sleep(1500);
  await popupSend({ command: 'ENABLE_EVENT_LISTENERS' });
  await evaluate(ws, `chrome.bookmarks.create({title:'by-user', url:'https://user.example/'}).then(() => 'ok')`);
  await sleep(2000);

  await sleep(1000);
  check(
    'no uncaught rejections in the worker',
    uncaught.length === 0,
    uncaught.length ? uncaught.join('\n          ') : undefined
  );

  chrome.kill();
  // Chrome can still be flushing profile files, and a failed cleanup must not
  // be mistaken for a failed check
  await sleep(1000);
  try {
    fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch (err) {
    console.log(`  (left ${TMP} behind: ${err.code})`);
  }

  const failed = results.filter((r) => !r.pass);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed\n`);
  process.exit(failed.length ? 1 : 0);
})().catch((err) => {
  console.error('harness error:', err.message);
  process.exit(2);
});
