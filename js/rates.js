// 主要通貨（対円）のレート一覧と、レートの取得
import { API, CURRENCIES } from './config.js';
import { $, store, fmt, hhmm, esc, digitsFor, relTime, keepFocus } from './util.js';
import { isRatesSnapshot } from './validate.js';
import { pairOf, pairLabel } from './pairs.js';
import { state, cross } from './state.js';
import { syncUI, loadChart } from './chart.js';
import { buildComparePicks } from './compare-picks.js';
import { fillWatchSelects, renderWatch } from './watch.js';
import { renderAlerts, prefillAlertTarget, markCards } from './alerts.js';
import { checkAlerts, applyBackgroundHits } from './alert-hits.js';
import { fillConvSelects } from './converter.js';

/* ---------- レート一覧 ---------- */
/** @param {Pair} p @param {string} title */
export function rateCardBody(p, title) {
  const now = cross(p, 'last'), before = cross(p, 'prev');
  if (isNaN(now)) return `<div class="pair">${esc(title)}</div><div class="val">—</div><div class="chg">レートなし</div>`;
  const dg = digitsFor(now);
  const head = `<div class="pair">${esc(title)}</div>
    <div class="val">${fmt(now, dg)}</div>`;
  // 前の営業日にない通貨（新しく加わった通貨など）は前日比を出さない
  if (isNaN(before)) return `${head}<div class="chg">前日比なし</div>`;
  const diff = now - before, pct = diff / before * 100;
  const cls = diff > 0 ? 'up' : diff < 0 ? 'down' : '';
  const sign = diff > 0 ? '+' : '';
  return `${head}
    <div class="chg ${cls}">${sign}${fmt(diff, dg)}（${sign}${fmt(pct)}%）</div>`;
}

/** @param {string} key 通貨ペア（例: USD/JPY） */
export function selectPair(key) {
  state.pair = key; state.mode = 'single'; $('pair').value = key; syncUI(); loadChart();
}

function renderRateGrid() {
  const grid = $('rate-grid');
  keepFocus(grid, () => {
    grid.innerHTML = CURRENCIES.map(c => {
      const p = pairOf(`${c.code}/JPY`);
      return `<button class="rate" data-key="${p.key}">${rateCardBody(p, `${pairLabel(p)}・${c.name}`)}</button>`;
    }).join('');
  });
  grid.querySelectorAll('.rate').forEach((/** @type {HTMLElement} */ b) => b.onclick = () => selectPair(/** @type {string} */ (b.dataset.key)));
  markCards();
}

// レート（{ date, last, prev }）を画面の各欄に反映する。アラートの判定は呼び出し側で行う
/** @param {LatestRates} rates */
function showRates(rates) {
  state.rates = rates;
  $('asof').textContent = `レート基準日: ${rates.date}（ECB 参照レート）`;
  renderRateGrid();
  buildComparePicks();
  fillWatchSelects();
  renderWatch();
  // 換算用：1通貨あたりの円（ウォッチリストと同じく、取得できた全通貨）
  state.yen = Object.fromEntries(Object.entries(rates.last).map(([c, v]) => [c, 1 / v]));
  state.rateDate = rates.date;
  fillConvSelects();
  renderAlerts();
  if (!$('alert-target').value) prefillAlertTarget();
  syncUI();
}

// 前回取得して保存したレート（fx:rates）。SW が使えない環境やオフラインでも、取得を待たずに表示するため
let savedAt = 0;
const savedStamp = () => `前回の保存分（取得: ${relTime(savedAt)}）`;
function showSavedRates() {
  const saved = store.get('rates', null);
  if (state.rates || !isRatesSnapshot(saved)) return;
  savedAt = saved.at;
  state.ratesSaved = true; // 保存分ではアラートを判定しない（取得できたら判定する）
  showRates(saved.rates);
  $('rates-stamp').textContent = savedStamp();
}

// 取得が重なったとき（手動の更新・自動更新・オンライン復帰）、後から届いた古い応答で
// 表示を上書きしたり、成功のあとに「更新失敗」を出したりしないよう、依頼ごとに番号を振る
let ratesReq = 0;

// チャートのキャッシュは消さない（取り直すときは呼び出し側＝main.js の reloadRates が消す）
export async function loadRates() {
  const req = ++ratesReq;
  const grid = $('rate-grid');
  showSavedRates();
  try {
    // 直近 2 営業日を全通貨まとめて base=JPY で取得（SW のバックグラウンド確認と同じ処理）
    const rates = await globalThis.fxAlertCore.fetchLatestRates(API);
    // 開いている間に SW が発動させた分を先に取り込む（同じアラートを画面でもう一度知らせないように）
    await applyBackgroundHits(renderAlerts);
    if (req !== ratesReq) return; // 後から始めた取得がある
    state.ratesSaved = false;
    showRates(rates);
    checkAlerts();
    renderAlerts();
    state.last.rates = Date.now();
    store.set('rates', { at: state.last.rates, rates });
    $('rates-stamp').textContent = `最終取得 ${hhmm(state.last.rates)}`;
  } catch (e) {
    if (req !== ratesReq) return;
    // 既に表示中のレートがあれば残し、取得時刻の横にエラーだけ出す
    if (grid.querySelector('.rate')) {
      const stamp = state.last.rates ? `最終取得 ${hhmm(state.last.rates)}` : savedStamp();
      $('rates-stamp').innerHTML = `${esc(stamp)}・<span class="err">更新失敗（${esc(e.message)}）</span>`;
    } else {
      grid.innerHTML = $('watch-grid').innerHTML = `<div class="msg err">レートを取得できませんでした（${esc(e.message)}）</div>`;
      $('asof').textContent = '';
    }
  }
}
