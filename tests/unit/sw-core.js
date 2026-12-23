// 単体テスト：SW のキャッシュ判定（sw-core）
import { describe, test, eq, ok } from '../harness.js';
import '../../js/sw-core.js'; // globalThis.fxSwCore（SW と共有）
const { shellKey, pickClosestRange, keysToTrim, raceWithFallback, createWriteOrder } = globalThis.fxSwCore;

describe('sw-core（SW のキャッシュ判定）', () => {
  const BASE = 'https://example.com/fx/fx-sw.js';
  const API = 'https://api.frankfurter.dev/v1';
  test('shellKey は ? と # を落とし、相対パスを解決する', () => {
    eq(shellKey('./fx-dashboard.html?fbclid=abc#pair=usdjpy', BASE), 'https://example.com/fx/fx-dashboard.html');
    eq(shellKey('./js/main.js', BASE), 'https://example.com/fx/js/main.js');
  });
  test('shellKey は別オリジンの URL をそのまま使う', () =>
    eq(shellKey('https://cdn.jsdelivr.net/npm/x.js?v=1', BASE), 'https://cdn.jsdelivr.net/npm/x.js'));
  test('pickClosestRange は開始日がいちばん近いものを選ぶ', () => {
    const keys = [`${API}/2026-11-01..?base=JPY`, `${API}/2026-11-25..?base=JPY`, `${API}/2026-12-20..?base=JPY`];
    eq(pickClosestRange(`${API}/2026-11-27..?base=JPY`, keys), keys[1]);
  });
  test('pickClosestRange は条件・ホストが違うもの、期間指定でないものを選ばない', () => {
    const keys = [`${API}/2026-11-27..?base=USD`, `https://other.example/v1/2026-11-27..?base=JPY`, `${API}/latest?base=JPY`];
    eq(pickClosestRange(`${API}/2026-11-27..?base=JPY`, keys), null);
  });
  test('pickClosestRange は期間指定でない URL に null を返す', () =>
    eq(pickClosestRange(`${API}/latest?base=JPY`, [`${API}/latest?base=JPY`]), null));
  // キーは「グループ:番号」。groupOf は先頭の文字（r = レート、n = ニュース）
  const groupOf = k => k.split(':')[0];
  test('keysToTrim はグループごとに、古い順に超過分だけ返す', () => {
    eq(keysToTrim(['r:1', 'n:1', 'r:2', 'n:2', 'r:3', 'n:3'], { r: 2, n: 1 }, groupOf), ['r:1', 'n:1', 'n:2']);
    eq(keysToTrim(['r:1', 'r:2'], { r: 3 }, groupOf), []);
  });
  test('keysToTrim は、一方のグループが多くても、もう一方は消さない', () => {
    const news = Array.from({ length: 50 }, (_, i) => `n:${i}`);
    const trimmed = keysToTrim(['r:1', ...news, 'r:2'], { r: 40, n: 30 }, groupOf);
    eq(trimmed.length, 20);
    ok(!trimmed.some(k => k.startsWith('r:')), 'レートは消さない');
  });
  test('keysToTrim は、上限のないグループを消さない', () =>
    eq(keysToTrim(['x:1', 'x:2', 'r:1', 'r:2'], { r: 1 }, groupOf), ['r:1']));
});

describe('sw-core（取得が重なったときの保存）', () => {
  // 保存した順に log へ入れる。fail なら保存に失敗する
  const setup = () => {
    const w = createWriteOrder(), log = [];
    const save = (key, id, { ms = 0, fail = false } = {}) => w.save(key, id, async () => {
      await new Promise(r => setTimeout(r, ms));
      if (fail) throw new Error('容量不足');
      log.push(`${key}${id}`);
    });
    return { w, log, save };
  };
  test('後に始めた取得を保存したら、先に始めた取得は保存しない', async () => {
    const { w, log, save } = setup(), a = w.start(), b = w.start();
    eq([await save('u', b), await save('u', a)], [true, false]);
    eq(log, ['u2']);
  });
  test('始めた順に届けば、どちらも保存する', async () => {
    const { w, log, save } = setup(), a = w.start(), b = w.start();
    eq([await save('u', a), await save('u', b)], [true, true]);
    eq(log, ['u1', 'u2']);
  });
  test('後の取得が失敗して保存されなければ、先の取得を保存する', async () => {
    const { w, save } = setup(), a = w.start();
    w.start();
    eq(await save('u', a), true);
  });
  test('後の取得の保存に失敗したら例外を返し、先の取得を保存する', async () => {
    const { w, log, save } = setup(), a = w.start(), b = w.start();
    let msg = '';
    const failed = save('u', b, { ms: 10, fail: true }).catch(e => { msg = e.message; });
    eq(await save('u', a), true, '保存の途中に届いても、失敗を待ってから保存する');
    await failed;
    eq(msg, '容量不足');
    eq(log, ['u1']);
  });
  test('後の取得の保存に時間がかかっても、先の取得で上書きしない', async () => {
    const { w, log, save } = setup(), a = w.start(), b = w.start();
    eq(await Promise.all([save('u', b, { ms: 10 }), save('u', a)]), [true, false]);
    eq(log, ['u2']);
  });
  test('別の URL の保存には影響しない', async () => {
    const { w, save } = setup(), a = w.start(), b = w.start();
    eq([await save('u', b), await save('v', a)], [true, true]);
  });
});

describe('sw-core（通信が遅いときのキャッシュ）', () => {
  const later = (v, ms, fail = false) => new Promise((ok, ng) => setTimeout(() => fail ? ng(new Error(v)) : ok(v), ms));
  const never = new Promise(() => {});
  test('通信が先に終われば通信の結果', async () =>
    eq(await raceWithFallback(later('net', 5), async () => 'cache', 50), 'net'));
  test('時間切れでキャッシュがあればキャッシュ', async () =>
    eq(await raceWithFallback(never, async () => 'cache', 10), 'cache'));
  test('時間切れでキャッシュがなければ通信を待つ', async () =>
    eq(await raceWithFallback(later('net', 40), async () => null, 10), 'net'));
  test('通信が失敗すればキャッシュ', async () =>
    eq(await raceWithFallback(later('down', 5, true), async () => 'cache', 50), 'cache'));
  test('通信が失敗しキャッシュもなければ通信の例外', async () => {
    let msg = '';
    try { await raceWithFallback(later('down', 5, true), async () => null, 50); } catch (e) { msg = e.message; }
    eq(msg, 'down');
  });
  test('キャッシュの検索が例外でも、通信の結果を待つ', async () =>
    eq(await raceWithFallback(later('net', 30), async () => { throw new Error('x'); }, 5), 'net'));
});
