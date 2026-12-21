// 画面の操作の E2E テスト（設定の書き出し・読み込み、アラートの編集と発動、ウォッチリスト、ニュースの絞り込みとキーワード、
// チャートの CSV・拡大・移動、換算の入れ替え、テーマ）
// e2e.spec.mjs が表示と取得を、このファイルが利用者の操作を受け持つ。準備は e2e-fixtures.mjs
import { readFile } from 'node:fs/promises';
import { test, expect } from '@playwright/test';
import { CORS, LAST_DATE, YEN, frankfurter, money, useMockApis, open } from './e2e-fixtures.mjs';

useMockApis();

const stored = (page, key) => page.evaluate(k => JSON.parse(localStorage.getItem('fx:' + k)), key);
// 保存済みの設定を入れてから開く（読み込みより前に localStorage へ入れる）
const withStored = (items) => ({ setup: p => p.addInitScript(s => {
  if (sessionStorage.getItem('seeded')) return; // 再読み込みでは入れ直さない
  sessionStorage.setItem('seeded', '1');
  for (const [k, v] of Object.entries(s)) localStorage.setItem('fx:' + k, JSON.stringify(v));
}, items) });
const readDownload = async d => readFile(await d.path(), 'utf8');

/* ---------- データ管理 ---------- */
test('設定を書き出し、読み込むと元に戻る', async ({ page }) => {
  await open(page);
  await page.fill('#alert-target', '200');
  await page.click('#alert-add');
  await expect(page.locator('#alert-list tbody tr')).toHaveCount(1);
  const watchCards = page.locator('#watch-grid .rate.watch');
  await page.click('#watch-grid .rate.watch[data-key="AUD/USD"] button[data-act="del"]');
  await expect(watchCards).toHaveCount(2);

  const dl = page.waitForEvent('download');
  await page.click('#export-settings');
  const file = await dl;
  expect(file.suggestedFilename(), 'ファイル名に日付が入る').toBe('fx-dashboard-settings-2026-12-09.json');
  const json = JSON.parse(await readDownload(file));
  expect(json.app).toBe('fx-dashboard');
  expect(json.settings.alerts, 'アラートを書き出す').toHaveLength(1);
  expect(json.settings.watch, 'ウォッチリストを書き出す').toEqual(['EUR/USD', 'GBP/USD']);
  expect(json.settings.rates, 'レートの保存分は書き出さない').toBeUndefined();
  await expect(page.locator('#data-msg')).toContainText('項目を書き出しました');

  // 変えてから読み込むと、書き出した時点に戻る（確認ダイアログに OK → 再読み込み）
  await page.click('#alert-list button[data-act="del"]');
  await page.selectOption('#watch-base', 'NZD');
  await page.click('#watch-add');
  await expect(watchCards).toHaveCount(3);
  let dialog = '';
  page.once('dialog', d => { dialog = d.message(); d.accept(); });
  const reloaded = page.waitForEvent('load');
  await page.setInputFiles('#import-file', { name: 'settings.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(json)) });
  await reloaded;
  expect(dialog, '読み込む前に確認する').toContain('置き換えます');
  await expect(page.locator('#alert-list tbody tr'), 'アラートが戻る').toHaveCount(1);
  await expect(watchCards, 'ウォッチリストが戻る').toHaveCount(2);
});

test('読めない設定ファイルはエラーを出し、今の設定を変えない', async ({ page }) => {
  await open(page);
  const msg = page.locator('#data-msg');
  await page.setInputFiles('#import-file', { name: 'broken.json', mimeType: 'application/json', buffer: Buffer.from('{ broken') });
  await expect(msg.locator('.err'), 'JSON でないファイル').toHaveText('読み込めませんでした（JSON として読めません）');
  const none = { app: 'fx-dashboard', version: 1, settings: { watch: 'EUR/USD', theme: 'pink' } };
  await page.setInputFiles('#import-file', { name: 'none.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(none)) });
  await expect(msg.locator('.err'), '形の合う項目がないファイル').toHaveText('読み込めませんでした（読み込める項目がありません）');
  await expect(page.locator('#watch-grid .rate.watch'), 'ウォッチリストはそのまま').toHaveCount(3);
});

/* ---------- アラート ---------- */
test('アラートの編集と、追加できない条件', async ({ page }) => {
  await open(page);
  const rows = page.locator('#alert-list tbody tr');
  const msg = page.locator('#alert-msg');
  await page.selectOption('#alert-pair', 'USD/JPY');
  await page.selectOption('#alert-op', '<=');
  await page.fill('#alert-target', '200');
  await page.click('#alert-add');
  await expect(msg, '今のレート（150）で満たす条件は追加しない').toContainText('既に条件を満たしているため追加しません');
  await expect(rows).toHaveCount(0);

  await page.selectOption('#alert-op', '>=');
  await page.click('#alert-add');
  await expect(rows).toHaveCount(1);
  await page.fill('#alert-target', '200');
  await page.click('#alert-add');
  await expect(msg, '同じ条件は追加しない').toHaveText('同じアラートが登録済みです');
  await expect(rows).toHaveCount(1);

  // 編集：フォームに今の値が入り、更新すると置き換わる
  await page.click('#alert-list button[data-act="edit"]');
  await expect(page.locator('#alert-add')).toHaveText('更新');
  await expect(page.locator('#alert-target'), '目標が入る').toHaveValue('200.00');
  await expect(rows.first(), '編集中の行が分かる').toHaveClass(/\bediting\b/);
  await page.fill('#alert-target', '210');
  await page.click('#alert-add');
  await expect(rows, '件数は変わらない').toHaveCount(1);
  await expect(rows.first().locator('td[data-label="条件"]')).toHaveText('210.00 以上');
  await expect(page.locator('#alert-add'), '更新したら追加に戻る').toHaveText('追加');
  await expect(page.locator('#alert-cancel')).toBeHidden();
  expect((await stored(page, 'alerts'))[0].target, '更新を保存する').toBe(210);
});

test('前日比アラートの発動と発動履歴の消去', async ({ page }) => {
  await open(page);
  // 最新の USD/JPY は前日比 −0.20%（e2e-fixtures.mjs の yenOn）
  await page.selectOption('#alert-type', 'pct');
  await expect(page.locator('#alert-target'), '変動率の既定は 1%').toHaveValue('1.0');
  await expect(page.locator('#alert-unit')).toBeVisible();
  await page.selectOption('#alert-pair', 'USD/JPY');
  await page.click('#alert-add');
  const row = page.locator('#alert-list tbody tr');
  await expect(row.locator('td[data-label="条件"]')).toHaveText('前日比 ±1.00% 以上（上下とも）');
  await expect(row.locator('td[data-label="前日比"]')).toHaveText('-0.20%');
  await expect(row.locator('td[data-label="状態"]'), '1% は動いていないので監視中').toHaveText('監視中');

  await page.fill('#alert-target', '0.1');
  await page.click('#alert-add');
  await expect(row.nth(1).locator('td[data-label="状態"]'), '0.1% は動いたのですぐ発動').toContainText(`発動 ${LAST_DATE}`);
  await expect(page.locator('#alert-banner'), 'お知らせを出す').toBeVisible();
  await expect(page.locator('#alert-history li'), '発動履歴に載る').toHaveCount(1);
  await expect(page.locator('#alert-history li')).toContainText('前日比 -0.20% 動きました');

  page.once('dialog', d => d.dismiss());
  await page.click('#history-clear');
  await expect(page.locator('#alert-history li'), '確認で取り消すと消さない').toHaveCount(1);
  page.once('dialog', d => d.accept());
  await page.click('#history-clear');
  await expect(page.locator('#alert-history li')).toHaveText('まだ発動していません。');
  await expect(page.locator('#history-clear')).toBeDisabled();
});

// ページを開いたまま SW の定期確認が発動したとき。SW の代わりに、SW が残す記録を IndexedDB に入れる
test('SW が発動させたアラートを、画面でもう一度発動させない', async ({ page, context }) => {
  const alert = { id: 1, op: '>=', status: 'waiting', hitDate: null, hitRate: null, pair: 'USD/JPY', target: 200 };
  await open(page, '', withStored({ alerts: [alert] }));
  const history = page.locator('#alert-history li');
  const putEvent = event => page.evaluate(e => globalThis.fxAlertCore.withStore('fx-bg', 'readwrite', s => { s.put([e], 'events'); }), event);
  const events = () => page.evaluate(() => globalThis.fxAlertCore.withStore('fx-bg', 'readonly', s => { const r = s.get('events'); return () => r.result ?? null; }));
  const comeBack = () => page.evaluate(() => { document.dispatchEvent(new Event('visibilitychange')); });
  const event = { id: 1, date: LAST_DATE, rate: 210, text: 'SW の発動', at: Date.parse('2026-12-09T00:30:00Z') };

  // SW の発動の後に、画面も条件を満たすレート（1 USD = 210 円）を取る
  await putEvent(event);
  await context.route(/^https:\/\/api\.frankfurter\.dev\/v1\/.*base=JPY/, route => {
    const body = frankfurter(new URL(route.request().url()));
    body.rates[LAST_DATE].USD = 1 / 210;
    return route.fulfill({ json: body, headers: CORS });
  });
  await page.click('#reload-rates');
  await expect(page.locator('#alert-list td[data-label="状態"]')).toHaveText(`達成 ${LAST_DATE}（210.00）`);
  await comeBack();
  await expect.poll(events, { message: 'SW の記録を取り込む' }).toBeNull();
  await expect(history, '発動履歴は SW の 1 件だけ').toHaveCount(1);
  await expect(history).toContainText('SW の発動');

  // 適用済みの発動の記録が後から届いても、履歴に足さない
  await putEvent(event);
  await comeBack();
  await expect.poll(events).toBeNull();
  await expect(history, '同じ発動は足さない').toHaveCount(1);

  // 発動のあとに削除されたアラートの記録は、これまでどおり履歴に残す
  await putEvent({ ...event, id: 99, text: '削除済みの発動' });
  await comeBack();
  await expect(history, '削除済みのアラートの発動は残す').toHaveCount(2);
  await expect(history.first()).toContainText('削除済みの発動');
});

// 画面が SW の記録を取り込んだ直後に、SW の判定（fx-sw.js の recordBackgroundHits と同じ処理）を割り込ませる
test('画面と SW の判定が重なっても、通知は 1 回だけ', async ({ page, context }) => {
  const alert = { id: 1, op: '>=', status: 'waiting', hitDate: null, hitRate: null, pair: 'USD/JPY', target: 200 };
  const seed = withStored({ alerts: [alert] });
  await open(page, '', { setup: async p => {
    await seed.setup(p);
    await p.addInitScript(() => {
      globalThis.notified = [];
      globalThis.Notification = class { static permission = 'granted'; constructor(_, o) { globalThis.notified.push(`画面: ${o.body}`); } };
    });
  } });
  await context.route(/^https:\/\/api\.frankfurter\.dev\/v1\/.*base=JPY/, route => {
    const body = frankfurter(new URL(route.request().url()));
    body.rates[LAST_DATE].USD = 1 / 210;
    return route.fulfill({ json: body, headers: CORS });
  });
  await page.evaluate(({ date }) => {
    const { withStore, evaluateAlerts, applyHits } = globalThis.fxAlertCore;
    const rates = { date, last: { JPY: 1, USD: 1 / 210 }, prev: { JPY: 1, USD: 1 / 150 } };
    const swCheck = () => withStore('fx-bg', 'readwrite', s => {
      const r = s.get('alerts');
      r.onsuccess = () => {
        const hits = evaluateAlerts(r.result, rates);
        if (!hits.length) return;
        applyHits(r.result, hits);
        s.put(r.result, 'alerts');
        s.put(hits.map(h => ({ ...h, at: Date.now() })), 'events');
        globalThis.notified.push(...hits.map(h => `SW: ${h.text}`));
      };
    });
    const del = IDBObjectStore.prototype.delete;
    IDBObjectStore.prototype.delete = function (key) {
      const req = del.call(this, key);
      if (key === 'events' && !globalThis.swDone) globalThis.swDone = swCheck();
      return req;
    };
  }, { date: LAST_DATE });
  await page.click('#reload-rates');
  await expect(page.locator('#alert-list td[data-label="状態"]')).toHaveText(`達成 ${LAST_DATE}（210.00）`);
  await page.evaluate(() => globalThis.swDone);
  await page.evaluate(() => { document.dispatchEvent(new Event('visibilitychange')); });
  await expect.poll(() => page.evaluate(() => globalThis.fxAlertCore.withStore('fx-bg', 'readonly', s => { const r = s.get('events'); return () => r.result ?? null; }))).toBeNull();
  expect(await page.evaluate(() => globalThis.notified), '通知は画面か SW のどちらか 1 回').toHaveLength(1);
  await expect(page.locator('#alert-history li')).toHaveCount(1);
});

test('達成したアラートの再設定', async ({ page }) => {
  const hit = { op: '>=', status: 'hit', hitDate: '2026-12-01', pair: 'USD/JPY' };
  await open(page, '', withStored({ alerts: [
    { id: 1, ...hit, target: 200, hitRate: 201 }, // 今は満たしていない → 再設定できる
    { id: 2, ...hit, target: 100, hitRate: 151 }, // 今も満たしている → 再設定できない
  ] }));
  const rows = page.locator('#alert-list tbody tr');
  await expect(rows.nth(0).locator('td[data-label="状態"]')).toHaveText('達成 2026-12-01（201.00）');
  await rows.nth(1).locator('button[data-act="rearm"]').click();
  await expect(page.locator('#alert-msg')).toContainText('現在のレートも条件を満たしているため再設定できません');
  await expect(rows.nth(1).locator('td[data-label="状態"]')).toContainText('達成');
  await rows.nth(0).locator('button[data-act="rearm"]').click();
  await expect(rows.nth(0).locator('td[data-label="状態"]'), '待機中に戻る').toHaveText('待機中');
  await expect(page.locator('#alert-msg')).toHaveText('');
  expect((await stored(page, 'alerts'))[0].status).toBe('waiting');
});

test('通知しない時間帯を保存する', async ({ page }) => {
  await open(page);
  await expect(page.locator('#quiet-to'), '開始が「なし」なら終了は選べない').toBeDisabled();
  await page.selectOption('#quiet-from', '22');
  await expect(page.locator('#quiet-to')).toBeEnabled();
  await page.selectOption('#quiet-to', '6');
  await page.check('#notify-group');
  expect(await stored(page, 'notify')).toEqual({ quietFrom: 22, quietTo: 6, group: true });
  await page.reload();
  await expect(page.locator('#quiet-from'), '再読み込みしても残る').toHaveValue('22');
  await expect(page.locator('#quiet-to')).toHaveValue('6');
  await expect(page.locator('#notify-group')).toBeChecked();
});

/* ---------- ウォッチリスト ---------- */
test('ウォッチリストの追加・削除・ドラッグでの並べ替え', async ({ page }) => {
  await open(page);
  const cards = page.locator('#watch-grid .rate.watch');
  const keys = () => cards.evaluateAll(cs => cs.map(c => c.dataset.key));
  const msg = page.locator('#watch-msg');
  await expect(cards).toHaveCount(3);

  await page.selectOption('#watch-base', 'USD');
  await page.selectOption('#watch-quote', 'USD');
  await page.click('#watch-add');
  await expect(msg).toHaveText('同じ通貨どうしは追加できません');
  await page.selectOption('#watch-base', 'EUR');
  await page.click('#watch-add');
  await expect(msg).toHaveText('EUR/USD は登録済みです');
  await page.selectOption('#watch-base', 'NZD');
  await expect(msg, '選び直すとメッセージを消す').toHaveText('');
  await page.click('#watch-add');
  expect(await keys(), '最後に足す').toEqual(['EUR/USD', 'GBP/USD', 'AUD/USD', 'NZD/USD']);
  await expect(page.locator('#pair optgroup[label="ウォッチリスト"] option[value="NZD/USD"]'), 'チャートの選択肢にも入る').toHaveCount(1);

  // 取っ手（⠿）をつかんで先頭のカードの上へ動かす
  const handle = cards.nth(2).locator('.drag-handle');
  const from = await handle.boundingBox();
  const to = await cards.nth(0).boundingBox();
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 5 });
  await page.mouse.up();
  expect(await keys(), 'ドラッグで並べ替える').toEqual(['AUD/USD', 'EUR/USD', 'GBP/USD', 'NZD/USD']);
  expect(await stored(page, 'watch'), '並びを保存する').toEqual(['AUD/USD', 'EUR/USD', 'GBP/USD', 'NZD/USD']);

  // 表示中のペアを消すと USD/JPY に戻る
  await cards.nth(3).locator('.watch-main').click();
  await expect(page.locator('#pair')).toHaveValue('NZD/USD');
  await cards.nth(3).locator('button[data-act="del"]').click();
  expect(await keys()).toEqual(['AUD/USD', 'EUR/USD', 'GBP/USD']);
  await expect(page.locator('#pair'), '表示中のペアを消したら USD/JPY').toHaveValue('USD/JPY');
});

/* ---------- ニュース ---------- */
test('ニュースの通貨の絞り込み・キーワード・既読', async ({ page, context }) => {
  await context.route('https://example.com/**', route => route.fulfill({ body: '' })); // 記事を開いたときの通信を止める
  await open(page);
  const items = page.locator('#news li');
  await expect(items).toHaveCount(2);
  await page.click('#news-cur .chip[data-cur="EUR"]');
  await expect(items, 'EUR は「ユーロ」の記事だけ').toHaveCount(1);
  await expect(items).toContainText('ユーロ円が上昇');
  await expect(page.locator('#news-cur .chip[data-cur="EUR"]')).toHaveAttribute('aria-pressed', 'true');
  await page.click('#news-cur .chip[data-cur="CHF"]');
  await expect(items, '関係する記事がなければそう書く').toHaveText('CHF に関係する記事は見つかりませんでした（全 2 件中）。');
  expect(await stored(page, 'newsCur'), '選んだ通貨を保存する').toBe('CHF');
  await page.click('#news-cur .chip[data-cur="all"]');
  await expect(items).toHaveCount(2);

  // キーワードを保存して表示 → 選択肢に入り、# にも入る → 削除すると定番に戻る
  const q = page.locator('#news-q');
  await page.fill('#news-kw', '  ＦＯＭＣ   利上げ ');
  await page.press('#news-kw', 'Enter');
  await expect(q, '全角・空白をそろえて選ぶ').toHaveValue('FOMC 利上げ');
  await expect(page.locator('#news-q optgroup[label="保存したキーワード"] option')).toHaveText(['FOMC 利上げ']);
  await expect(page.locator('#news-kw')).toHaveValue('');
  expect(await stored(page, 'newsSaved')).toEqual(['FOMC 利上げ']);
  await expect.poll(() => page.evaluate(() => new URLSearchParams(location.hash.slice(1)).get('news')), { message: '# に検索語が入る' }).toBe('FOMC 利上げ');
  await expect(page.locator('#news-kw-del')).toBeVisible();
  await page.click('#news-kw-del');
  await expect(page.locator('#news-q optgroup[label="保存したキーワード"]'), '削除すると選択肢から消える').toHaveCount(0);
  await expect(page.locator('#news-kw-del')).toBeHidden();
  expect(await stored(page, 'newsSaved')).toEqual([]);

  // 記事を開くと既読になる
  const popup = page.waitForEvent('popup');
  await items.first().locator('a').click();
  await (await popup).close();
  await expect(items.first(), '開いた記事は既読の表示').toHaveClass(/\bread\b/);
  expect(await stored(page, 'newsRead')).toEqual(['https://example.com/news/1']);
});

/* ---------- チャート ---------- */
test('チャートの CSV 保存', async ({ page }) => {
  await open(page, '#pair=USDJPY&p=1M');
  await expect(page.locator('#stats')).toContainText('期間');
  const dl = page.waitForEvent('download');
  await page.click('#csv');
  const file = await dl;
  expect(file.suggestedFilename(), 'ファイル名にペアと期間が入る').toMatch(new RegExp(`^fx-usdjpy-\\d{4}-\\d{2}-\\d{2}_${LAST_DATE}\\.csv$`));
  const text = await readDownload(file);
  expect(text.startsWith('﻿'), 'Excel 向けに BOM を付ける').toBe(true);
  const lines = text.slice(1).split('\r\n');
  expect(lines[0], '見出しの行（移動平均は既定で表示）').toBe('日付,USD/JPY,25日移動平均,75日移動平均');
  expect(lines.at(-1).split(',').slice(0, 2), '最後の行は最新の基準日と値').toEqual([LAST_DATE, String(YEN.USD)]);
  expect(lines.length - 1, '1 か月分（見出しを除く）の行').toBeGreaterThanOrEqual(20);
});

test('チャートの拡大・移動・拡大リセット', async ({ page }) => {
  await open(page, '#pair=USDJPY&p=3M');
  await expect(page.locator('#stats')).toContainText('期間');
  const reset = page.locator('#zoom-reset');
  const range = () => page.evaluate(() => { const x = globalThis.Chart.getChart('chart').scales.x; return [x.min, x.max]; });
  await expect(reset).toBeDisabled();
  const full = await range();

  await page.locator('#chart').scrollIntoViewIfNeeded();
  const box = await page.locator('#chart').boundingBox();
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  await page.mouse.move(cx, cy);
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -300);
  await page.keyboard.up('Control');
  await page.clock.runFor(100); // 拡大は次の描画のときに反映される
  await expect(reset, '拡大すると「拡大リセット」が押せる').toBeEnabled();
  const zoomed = await range();
  expect(zoomed[1] - zoomed[0], '表示する日数が減る').toBeLessThan(full[1] - full[0]);

  // 右へドラッグすると古い方へ動く
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + 150, cy, { steps: 5 });
  await page.mouse.up();
  await page.clock.runFor(100);
  const panned = await range();
  expect(panned[0], '古い方へ動く').toBeLessThan(zoomed[0]);

  await reset.click();
  expect(await range(), '元の範囲に戻る').toEqual(full);
  await expect(reset).toBeDisabled();

  // Ctrl なしのホイールは拡大せず、ページのスクロールに使う（最後に試す。スクロールでチャートの位置が変わるため）
  await page.mouse.move(cx, cy);
  await page.mouse.wheel(0, 300);
  await page.clock.runFor(100);
  expect(await range(), 'Ctrl なしのホイールでは拡大しない').toEqual(full);
  await expect(reset).toBeDisabled();
});

test('比較する通貨をすべて外したとき', async ({ page }) => {
  await open(page, '#mode=compare&c=USD');
  await expect(page.locator('#stats')).toContainText('USD:');
  await page.uncheck('#compare-main input[value="USD"]');
  await expect(page.locator('#stats')).toHaveText('比較する通貨を1つ以上選んでください。');
  await expect(page.locator('#zoom-reset')).toBeDisabled();
  expect(await page.evaluate(() => globalThis.Chart.getChart('chart')), 'チャートを消す').toBeUndefined();
});

/* ---------- 換算・テーマ ---------- */
test('換算の入れ替えとテーマの切り替え', async ({ page }) => {
  await open(page);
  await page.click('#conv-swap');
  await expect(page.locator('#conv-from')).toHaveValue('USD');
  await expect(page.locator('#conv-to')).toHaveValue('JPY');
  await expect(page.locator('#conv-result'), '入れ替えた向きで換算する').toHaveText(`10,000.00 USD = ${money(10000 * YEN.USD).replace(/\.\d+$/, '')} JPY`);
  await page.clock.runFor(1000);
  expect(await stored(page, 'conv'), '入れ替えを保存する').toMatchObject({ from: 'USD', to: 'JPY' });

  const html = page.locator('html');
  await page.click('#theme .btn[data-theme-pref="dark"]');
  await expect(html).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('#theme .btn[data-theme-pref="dark"]')).toHaveAttribute('aria-pressed', 'true');
  await page.click('#theme .btn[data-theme-pref="light"]');
  await expect(html).toHaveAttribute('data-theme', 'light');
  await expect(page.locator('#theme-color'), 'バーの色も変える').toHaveAttribute('content', '#f5f6f8');
  expect(await stored(page, 'theme')).toBe('light');
});
