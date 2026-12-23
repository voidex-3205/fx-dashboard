// 為替ダッシュボードの Service Worker
// ・画面（HTML・CSS・JS モジュール・マニフェスト・アイコン・vendor/ の Chart.js とプラグイン）:
//   版ごとにまとめてキャッシュし、同じ版の間はキャッシュだけを返す。
//   1 ファイルずつ裏で入れ替えると新旧のモジュールが混ざって動かなくなるため。
//   → 画面のファイルを変えたら、必ず VERSION を上げる（上げないと利用者に届かない）
// ・レートとニュースの API: ネット優先。つながらなければ前回取得したデータを返す
const VERSION = 'v50';
// アラートの判定・レートの取得・保存先（画面と共有）。globalThis.fxAlertCore に入る
// キャッシュの判定（テストと共有）。globalThis.fxSwCore に入る
importScripts('./js/alert-core.js', './js/sw-core.js');
const SHELL_CACHE = `fx-shell-${VERSION}`;
const DATA_CACHE = 'fx-data-v2'; // 画面の更新で前回のデータが消えないよう、データ側は据え置き
// 同梱したライブラリ（vendor/）
const LIBS = [
  './vendor/chart.umd.min.js',
  './vendor/chartjs-plugin-zoom.min.js',
];
const SHELL = [
  './fx-dashboard.html',
  './fx-dashboard.css',
  './fx-dashboard.webmanifest',
  './js/theme-boot.js',
  './js/main.js',
  './js/config.js',
  './js/util.js',
  './js/pairs.js',
  './js/state.js',
  './js/indicators.js',
  './js/schedule.js',
  './js/alert-rules.js',
  './js/validate.js',
  './js/news-utils.js',
  './js/chart.js',
  './js/chart-table.js',
  './js/compare-picks.js',
  './js/rates.js',
  './js/converter.js',
  './js/watch.js',
  './js/alerts.js',
  './js/alert-hits.js',
  './js/news.js',
  './js/hash.js',
  './js/settings.js',
  './js/pwa.js',
  './js/alert-core.js',
  './js/bg-sync.js',
  './js/sw-core.js',
  './fx-icons/icon-192.png',
  './fx-icons/icon-512.png',
  './fx-icons/apple-touch-icon.png',
  ...LIBS,
];
const DATA_HOSTS = ['api.frankfurter.dev', 'api.rss2json.com'];

self.addEventListener('install', e => {
  // HTTP キャッシュの古い版を拾わないよう、サーバーから取り直す
  e.waitUntil(caches.open(SHELL_CACHE)
    .then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith('fx-') && ![SHELL_CACHE, DATA_CACHE].includes(k)).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  if (DATA_HOSTS.includes(url.hostname)) {
    e.respondWith(networkFirst(e));
  } else if (req.mode === 'navigate' || SHELL_URLS.has(shellKey(req.url))) {
    e.respondWith(shellFirst(req));
  }
  // それ以外（tests/ など）は SW を通さずにそのまま取る
});

// アラート通知を押したら、開いているダッシュボードを前面に出す（なければ開く）
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil((async () => {
    const url = new URL('./fx-dashboard.html', self.registration.scope).href;
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const win = wins.find(w => w.url.split('#')[0].split('?')[0] === url);
    if (win) return win.focus();
    return self.clients.openWindow(url);
  })());
});

/* ---------- ページを閉じている間のアラート確認（Periodic Background Sync） ----------
   画面（js/bg-sync.js）が登録する。間隔はブラウザが決める（Chrome では最短 12 時間ほど）。
   アラートは画面が IndexedDB に置いた写しを使い、発動したら通知して記録を残す（画面が開いたときに取り込む） */
const RATES_API = 'https://api.frankfurter.dev/v1';
self.addEventListener('periodicsync', e => {
  if (e.tag === fxAlertCore.BG_TAG) e.waitUntil(checkAlertsInBackground());
});

async function checkAlertsInBackground() {
  const { withStore, BG_DB, evaluateAlerts, notificationsFor } = fxAlertCore;
  const [alerts, prefs] = await withStore(BG_DB, 'readonly', (/** @type {IDBObjectStore} */ s) => {
    const a = s.get('alerts'), n = s.get('notify');
    return () => [a.result || [], n.result];
  });
  if (!alerts.length) return [];
  const rates = await fxAlertCore.fetchLatestRates(RATES_API); // 画面と同じ処理（タイムアウト付き）
  if (!evaluateAlerts(alerts, rates).length) return [];
  const hits = await recordBackgroundHits(rates);
  // 通知しない時間帯でも記録は残る（画面を開いたときに発動履歴に入る）
  if (self.Notification?.permission === 'granted') {
    await Promise.all(notificationsFor(hits, prefs).map((/** @type {FxNotification} */ n) => self.registration.showNotification('為替レートアラート', {
      body: n.body, icon: './fx-icons/icon-192.png', badge: './fx-icons/icon-192.png', tag: n.tag,
    }).catch(() => {})));
  }
  return hits;
}

// 写しを読み直して判定し、発動を写しと記録に書く（1 つのトランザクションで行い、画面の書き込みと混ざらないように）
/** @param {LatestRates} rates @returns {Promise<AlertHit[]>} */
function recordBackgroundHits(rates) {
  const { withStore, BG_DB, evaluateAlerts, applyHits, MAX_EVENTS } = fxAlertCore;
  return withStore(BG_DB, 'readwrite', (/** @type {IDBObjectStore} */ s) => {
    /** @type {AlertHit[]} */
    let hits = [];
    const r = s.get('alerts');
    r.onsuccess = () => {
      const alerts = r.result || [];
      hits = evaluateAlerts(alerts, rates);
      if (!hits.length) return;
      applyHits(alerts, hits);
      s.put(alerts, 'alerts');
      const q = s.get('events');
      const at = Date.now();
      q.onsuccess = () => s.put([...(q.result || []), ...hits.map(h => ({ ...h, at }))].slice(-MAX_EVENTS), 'events');
    };
    return () => hits;
  });
}

// データのキャッシュの件数の上限（取得元のホストごと）。ニュースを多く見ても、レートやチャートの分が押し出されないように分ける
const DATA_LIMITS = {
  'api.frankfurter.dev': 40, // レート・チャート
  'api.rss2json.com': 30,    // ニュース（検索語ごと）
};
// この時間で応答がなければ、前回のデータがある場合はそれを返す（電波が弱く応答が来ないとき向け）。
// 画面側のタイムアウト（ニュース 8 秒・レート 15 秒）より短くして、画面が諦める前に返せるようにする
const DATA_TIMEOUT = 5000;
const dataWrites = fxSwCore.createWriteOrder(); // 遅れて届いた古い応答で、新しいキャッシュを上書きしないため

/** @param {FetchEvent} e */
async function networkFirst(e) {
  const req = e.request;
  const cache = await caches.open(DATA_CACHE);
  const id = dataWrites.start();
  const network = fetch(req).then(async res => {
    // 保存に失敗しても（容量不足など）、受け取った応答はそのまま返す
    if (res.ok) try { if (await dataWrites.save(req.url, id, () => cache.put(req, res.clone()))) await trimCache(cache); } catch {}
    return res;
  });
  // 先にキャッシュを返しても、通信は最後まで続けてキャッシュを新しくする
  e.waitUntil(network.catch(() => {}));
  return fxSwCore.raceWithFallback(network,
    async () => await cache.match(req) || await closestRange(cache, req), DATA_TIMEOUT);
}

// 期間指定の URL は開始日が毎日変わるので、同じ条件で開始日がいちばん近いキャッシュを返す
/** @param {Cache} cache @param {Request} req */
async function closestRange(cache, req) {
  if (!fxSwCore.RANGE_PATH.test(new URL(req.url).pathname)) return null;
  const best = fxSwCore.pickClosestRange(req.url, (await cache.keys()).map(k => k.url));
  return best ? cache.match(best) : null;
}

// 取得元ごとに、古いものから消して件数を抑える（keys() は追加順）
/** @param {Cache} cache */
async function trimCache(cache) {
  const keys = await cache.keys();
  for (const k of fxSwCore.keysToTrim(keys, DATA_LIMITS, (/** @type {Request} */ r) => new URL(r.url).hostname)) await cache.delete(k);
}

// ?fbclid=… などが付いても同じファイルとして扱う
const shellKey = (/** @type {string} */ u) => fxSwCore.shellKey(u, self.location.href);
const SHELL_URLS = new Set(SHELL.map(shellKey));

// 画面のファイル: この版のキャッシュを返す。入れ替えは VERSION を上げたときの install でまとめて行う
/** @param {Request} req */
async function shellFirst(req) {
  const cache = await caches.open(SHELL_CACHE);
  const hit = await cache.match(shellKey(req.url));
  if (hit) return hit;
  // キャッシュにないもの（install に失敗した直後など）はネットから取る。保存はしない（版が混ざるため）
  try { return await fetch(req); } catch { return Response.error(); }
}
