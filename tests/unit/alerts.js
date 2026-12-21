// 単体テスト：アラートの判定・通知・バックグラウンドの保存先（alert-rules・alert-core・bg-sync）
import { describe, test, eq, near, ok, throws } from '../harness.js';
import { pairOf } from '../../js/pairs.js';
import { isMet, pctMet, evaluateAlerts, applyHits, DEFAULT_NOTIFY, isQuiet, notificationsFor, nextAlertId } from '../../js/alert-rules.js';
import { CURRENCIES } from '../../js/config.js';
import { bgStore } from '../../js/bg-sync.js';
import '../../js/alert-core.js'; // globalThis.fxAlertCore（SW と共有）

describe('alert-rules', () => {
  test('isMet', () => {
    ok(isMet({ op: '>=', target: 150 }, 150));
    ok(!isMet({ op: '>=', target: 150 }, 149.9));
    ok(isMet({ op: '<=', target: 150 }, 149.9));
  });
  test('pctMet は向きごとに判定する', () => {
    ok(pctMet({ dir: 'both', pct: 1 }, -1.2));
    ok(!pctMet({ dir: 'up', pct: 1 }, -1.2));
    ok(pctMet({ dir: 'down', pct: 1 }, -1.2));
    ok(!pctMet({ dir: 'both', pct: 1 }, 0.5));
  });
  test('nextAlertId は作成時刻を使い、既存の id とは重ならない', () => {
    eq(nextAlertId([], 1000), 1000);
    eq(nextAlertId([{ id: 500 }], 1000), 1000);
    eq(nextAlertId([{ id: 1000 }], 1000), 1001); // 同じミリ秒に 2 つ作った
    eq(nextAlertId([{ id: 2000 }, { id: 1500 }], 1000), 2001); // 時計が戻った
    const a = [];
    for (let i = 0; i < 5; i++) a.push({ id: nextAlertId(a, 1000) });
    eq(new Set(a.map(x => x.id)).size, 5);
  });
});

describe('alert-core（画面と SW で共有する判定）', () => {
  // USD/JPY: 前日 150 → 今日 153（+2%）、EUR/USD: 1.25 のまま
  const rates = {
    date: '2026-12-07',
    last: { JPY: 1, USD: 1 / 153, EUR: 1 / 191.25 },
    prev: { JPY: 1, USD: 1 / 150, EUR: 1 / 187.5 },
  };
  const make = () => [
    { id: 1, pair: 'USD/JPY', op: '>=', target: 152, status: 'waiting', hitDate: null, hitRate: null },
    { id: 2, pair: 'USD/JPY', op: '>=', target: 160, status: 'waiting', hitDate: null, hitRate: null },
    { id: 3, type: 'pct', pair: 'USD/JPY', dir: 'up', pct: 1.5, lastHit: null, hitRate: null, hitChg: null },
    { id: 4, type: 'pct', pair: 'EUR/USD', dir: 'both', pct: 0.5, lastHit: null, hitRate: null, hitChg: null },
    { id: 5, pair: 'GBP/JPY', op: '>=', target: 1, status: 'waiting', hitDate: null, hitRate: null }, // レートなし
  ];
  test('evaluateAlerts は条件を満たしたものだけ返し、元の配列は変えない', () => {
    const alerts = make();
    const hits = evaluateAlerts(alerts, rates);
    eq(hits.map(h => h.id), [1, 3]);
    near(hits[0].rate, 153, 1e-9); near(hits[1].chg, 2, 1e-9);
    eq(hits[0].text, 'USD/JPY が 152.00 以上になりました（153.00、基準日 2026-12-07）');
    eq(hits[1].text, 'USD/JPY が前日比 +2.00% 動きました（153.00、条件 +1.50%、基準日 2026-12-07）');
    eq(alerts, make());
  });
  test('applyHits の後は同じ基準日では再び発動しない', () => {
    const alerts = make();
    const hits = evaluateAlerts(alerts, rates);
    eq(applyHits(alerts, hits), 2);
    eq(alerts[0].status, 'hit'); eq(alerts[0].hitDate, '2026-12-07');
    eq(alerts[2].lastHit, '2026-12-07');
    eq(evaluateAlerts(alerts, rates), []);
    eq(applyHits(alerts, hits), 0, '2 回目は何も変えない');
  });
  test('前日比は基準日が変われば再び発動する', () => {
    const alerts = make();
    applyHits(alerts, evaluateAlerts(alerts, rates));
    eq(evaluateAlerts(alerts, { ...rates, date: '2026-12-08' }).map(h => h.id), [3]);
  });
  test('applyHits は削除済みのアラートを無視する', () => eq(applyHits(make(), [{ id: 99, date: 'x', rate: 1 }]), 0));
  test('100 単位の通貨は config.js と alert-core.js で一致', () => {
    CURRENCIES.forEach(c => eq(pairOf(`${c.code}/JPY`).unit, c.unit || 1, c.code));
  });
});

describe('alert-core（レートの取得）', () => {
  const { latestTwo, fetchLatestRates } = globalThis.fxAlertCore;
  test('latestTwo は日付順に並べ直し、直近 2 営業日に JPY = 1 を足す', () => {
    const r = latestTwo({ rates: { '2026-12-08': { USD: 0.0066 }, '2026-12-04': { USD: 0.0064 }, '2026-12-07': { USD: 0.0065 } } });
    eq(r, { date: '2026-12-08', last: { USD: 0.0066, JPY: 1 }, prev: { USD: 0.0065, JPY: 1 } });
  });
  test('latestTwo は日付が 2 つ未満なら例外', () => {
    throws(() => latestTwo({ rates: { '2026-12-08': { USD: 0.0066 } } }));
    throws(() => latestTwo({}));
    throws(() => latestTwo(null));
  });
  test('fetchLatestRates は 10 日前（ローカル日付）から base=JPY で取得する', async () => {
    const orig = globalThis.fetch;
    let url = '';
    globalThis.fetch = async u => { url = u; return new Response(JSON.stringify({ rates: { '2026-12-07': { USD: 1 }, '2026-12-08': { USD: 2 } } })); };
    try {
      const r = await fetchLatestRates('https://api.example/v1', new Date(2026, 11, 9, 1, 0)); // 日本時間の深夜でも前日にならない
      eq(url, 'https://api.example/v1/2026-11-29..?base=JPY');
      eq(r.date, '2026-12-08');
    } finally { globalThis.fetch = orig; }
  });
});

describe('alert-core（通知の出し方）', () => {
  const at = h => new Date(2026, 11, 9, h, 30);
  const hits = [{ id: 1, date: '2026-12-07', text: 'A' }, { id: 3, date: '2026-12-07', text: 'B' }];
  test('isQuiet: 時間帯なし・開始 = 終了は常に通知する', () => {
    ok(!isQuiet(null, at(3))); ok(!isQuiet({ quietFrom: null, quietTo: 7 }, at(3)));
    ok(!isQuiet({ quietFrom: 5, quietTo: 5 }, at(5)));
  });
  test('isQuiet: 日をまたがない時間帯（開始は含み、終了は含まない）', () => {
    const p = { quietFrom: 1, quietTo: 6 };
    ok(isQuiet(p, at(1))); ok(isQuiet(p, at(5))); ok(!isQuiet(p, at(6))); ok(!isQuiet(p, at(0)));
  });
  test('isQuiet: 日をまたぐ時間帯（23 時〜7 時）', () => {
    const p = { quietFrom: 23, quietTo: 7 };
    ok(isQuiet(p, at(23))); ok(isQuiet(p, at(0))); ok(isQuiet(p, at(6))); ok(!isQuiet(p, at(7))); ok(!isQuiet(p, at(22)));
  });
  test('notificationsFor: まとめる設定なら 2 件以上を 1 件に', () => {
    const n = notificationsFor(hits, { group: true }, at(12));
    eq(n.length, 1);
    eq(n[0].body, '2 件のアラートが発動しました\n・A\n・B');
    eq(n[0].tag, 'fx-alert-1-3-2026-12-07');
  });
  test('notificationsFor: まとめない設定・1 件だけなら発動ごと', () => {
    eq(notificationsFor(hits, { group: false }, at(12)).map(n => n.tag), ['fx-alert-1-2026-12-07', 'fx-alert-3-2026-12-07']);
    eq(notificationsFor(hits.slice(0, 1), { group: true }, at(12)), [{ body: 'A', tag: 'fx-alert-1-2026-12-07' }]);
  });
  test('notificationsFor: 通知しない時間帯・発動なしは空', () => {
    eq(notificationsFor(hits, { quietFrom: 23, quietTo: 7, group: true }, at(2)), []);
    eq(notificationsFor([], DEFAULT_NOTIFY, at(12)), []);
  });
});

describe('bg-sync（IndexedDB の保存先）', () => {
  const db = 'fx-bg-test';
  const drop = () => new Promise(r => { const q = indexedDB.deleteDatabase(db); q.onsuccess = q.onerror = q.onblocked = r; });
  test('put / get / settle（settle は記録を渡して消し、結果を写しに書く）', async () => {
    await drop();
    const s = bgStore(db);
    eq(await s.get('events'), undefined);
    await s.put('events', [{ id: 1, text: 'a' }]);
    eq(await s.get('events'), [{ id: 1, text: 'a' }]);
    let got;
    await s.settle(events => { got = events; return [{ id: 1, status: 'hit' }]; });
    eq(got, [{ id: 1, text: 'a' }]);
    eq(await s.get('events'), undefined);
    eq(await s.get('alerts'), [{ id: 1, status: 'hit' }]);
    await s.settle(events => { got = events; return []; });
    eq(got, [], '記録がなければ空の配列');
    await drop();
  });
  test('mirror は、先に待っていた settle の結果を古い内容で上書きしない', async () => {
    await drop();
    const s = bgStore(db);
    let alerts = [{ id: 1, status: 'waiting' }];
    await Promise.all([
      s.settle(() => alerts = [{ id: 1, status: 'hit' }]),
      s.mirror(() => alerts),
    ]);
    eq(await s.get('alerts'), [{ id: 1, status: 'hit' }]);
    await drop();
  });
});
