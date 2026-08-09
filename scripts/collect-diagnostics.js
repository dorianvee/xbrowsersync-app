/**
 * Paste-able diagnostic for the xBrowserSync service worker.
 *
 * Open chrome://extensions, click "service worker" under the xBrowserSync card,
 * switch to the Console tab, paste the whole of this file and press Enter. It
 * prints a single JSON blob describing the environment.
 *
 * Read only. It deliberately does NOT read sync credentials, bookmark contents
 * or bookmark urls: it reports store key names rather than values, and redacts
 * anything url-shaped out of the log lines. Skim the output before sharing it.
 */

(async () => {
  const redact = (s) =>
    String(s)
      .replace(/https?:\/\/\S+/gi, '<url>')
      .replace(/[a-f0-9]{24,}/gi, '<hex>');

  const safe = async (label, fn) => {
    try {
      return await fn();
    } catch (err) {
      return `ERROR (${label}): ${err && err.message}`;
    }
  };

  const out = {};

  out.userAgent = navigator.userAgent;
  out.extension = await safe('manifest', () => {
    const m = chrome.runtime.getManifest();
    return {
      id: chrome.runtime.id,
      version: m.version,
      // Carries the build stamp, which is what identifies the loaded build
      versionName: m.version_name,
      manifestVersion: m.manifest_version
    };
  });

  // Which permanent bookmark folders exist, and under which ids. No contents.
  out.bookmarkRoots = await safe('bookmarks', async () => {
    const tree = await chrome.bookmarks.getTree();
    return (tree[0].children || []).map((c) => ({
      id: c.id,
      title: c.title,
      folderType: c.folderType,
      syncing: c.syncing,
      childCount: (c.children || []).length
    }));
  });

  // Whether the worker re-registered everything it needs on this run
  out.listeners = await safe('listeners', () => ({
    bookmarks_onCreated: chrome.bookmarks.onCreated.hasListeners(),
    bookmarks_onChanged: chrome.bookmarks.onChanged.hasListeners(),
    bookmarks_onMoved: chrome.bookmarks.onMoved.hasListeners(),
    bookmarks_onRemoved: chrome.bookmarks.onRemoved.hasListeners(),
    runtime_onMessage: chrome.runtime.onMessage.hasListeners(),
    alarms_onAlarm: chrome.alarms.onAlarm.hasListeners()
  }));

  out.alarms = await safe('alarms', async () =>
    (await chrome.alarms.getAll()).map((a) => ({ name: a.name, periodInMinutes: a.periodInMinutes }))
  );

  out.apis = {
    offscreen: typeof chrome.offscreen,
    getContexts: typeof chrome.runtime.getContexts,
    scripting: typeof chrome.scripting,
    createObjectURL: typeof URL.createObjectURL
  };

  out.offscreenDocumentOpen = await safe('contexts', async () => {
    if (!chrome.runtime.getContexts) return 'unknown';
    const c = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
    return c.length > 0;
  });

  // Key names only, never values: the store holds the sync id and password
  out.storeKeys = await safe('store', async () => {
    const idbKeys = await new Promise((resolve) => {
      const req = indexedDB.open('xbs-store');
      req.onsuccess = () => {
        try {
          const tx = req.result.transaction('xbs', 'readonly');
          const all = tx.objectStore('xbs').getAllKeys();
          all.onsuccess = () => resolve(all.result);
          all.onerror = () => resolve('read failed');
        } catch (err) {
          resolve(`no store (${err.message})`);
        }
      };
      req.onerror = () => resolve('open failed');
    });
    const local = Object.keys(await chrome.storage.local.get(null));
    return { indexedDb: idbKeys, storageLocal: local };
  });

  // A couple of harmless booleans that change behaviour
  out.flags = await safe('flags', async () => {
    const read = (key) =>
      new Promise((resolve) => {
        const req = indexedDB.open('xbs-store');
        req.onsuccess = () => {
          try {
            const g = req.result.transaction('xbs', 'readonly').objectStore('xbs').get(key);
            g.onsuccess = () => resolve(g.result);
            g.onerror = () => resolve(undefined);
          } catch (err) {
            resolve(undefined);
          }
        };
        req.onerror = () => resolve(undefined);
      });
    return { syncEnabled: await read('syncEnabled'), checkForAppUpdates: await read('checkForAppUpdates') };
  });

  out.recentLog = await safe('log', async () => {
    const { traceLog } = await chrome.storage.local.get('traceLog');
    return (traceLog || []).slice(-25).map(redact);
  });

  console.log('===== XBS DIAGNOSTICS START =====');
  console.log(JSON.stringify(out, null, 2));
  console.log('===== XBS DIAGNOSTICS END =====');
  return out;
})();
