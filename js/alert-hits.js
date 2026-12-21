// レートアラートの判定・保存・通知（通知しない時間帯など）・発動履歴と、ページを閉じている間の確認の取り込み
import { MAX_HISTORY } from './config.js';
import { $, store, esc } from './util.js';
import { state } from './state.js';
import { evaluateAlerts, applyHits, DEFAULT_NOTIFY, notificationsFor } from './alert-rules.js';
import { mirrorAlerts, mirrorNotify, settleAlerts, syncPeriodicCheck, BG_STATUS_TEXT } from './bg-sync.js';

// 保存のたびに、ページを閉じている間の確認（SW）用の写しと登録も更新する（アラートが 0 件なら解除）
export const saveAlerts = () => { store.set('alerts', state.alerts); mirrorAlerts(() => state.alerts); syncBackgroundCheck(); };

// アラートを判定する。レート指定は達成時に 1 回だけ、前日比は基準日ごとに 1 回知らせる。
// renderAlerts: 発動したときに一覧を描き直す関数（alerts.js を import すると循環するので、呼び出し側から渡す）
/** @param {() => void} renderAlerts */
export const checkAlerts = renderAlerts => settle(true, renderAlerts);

// SW が発動させた分だけを取り込む（通知は SW が出し済み）
/** @param {() => void} renderAlerts */
export const applyBackgroundHits = renderAlerts => settle(false, renderAlerts);

// SW の発動の取り込みと画面の判定を続けて行い、結果を SW 用の写しに書く。
// ここまでを 1 つのトランザクションで済ませてから知らせるので、SW と重なっても同じ発動を両方が知らせることはない。
// 画面で既に発動させた分は履歴に足さない（発動のあとに削除されたアラートの分は載せる）
/** @param {boolean} check 画面でも判定するか @param {() => void} renderAlerts */
async function settle(check, renderAlerts) {
  /** @type {(AlertHit & { at: number })[]} */
  let events = [];
  /** @type {AlertHit[]} */
  let hits = [];
  await settleAlerts(taken => {
    events = taken.filter(e => applyHits(state.alerts, [e]) > 0 || !state.alerts.some(a => a.id === e.id));
    if (check && !state.ratesSaved) hits = evaluateAlerts(state.alerts, state.rates); // 前回の保存分では判定しない
    applyHits(state.alerts, hits);
    return state.alerts;
  });
  if (!events.length && !hits.length) return;
  store.set('alerts', state.alerts);
  if (events.length) recordHits(events.map(e => ({ at: e.at, text: `${e.text}（ページを閉じている間に確認）` })).sort((a, b) => b.at - a.at));
  if (hits.length) {
    const now = Date.now();
    recordHits(hits.map(h => ({ at: now, text: h.text })));
    // 通知しない時間帯なら通知は出さない（発動履歴とお知らせ欄には載る）
    if ('Notification' in window && Notification.permission === 'granted') notificationsFor(hits, notifyPrefs()).forEach(notify);
  }
  renderAlerts();
}

// 発動履歴とお知らせ欄に載せる（entries: { at, text }）
/** @param {HistoryEntry[]} entries */
function recordHits(entries) {
  state.history = [...entries, ...state.history].slice(0, MAX_HISTORY);
  store.set('alertHistory', state.history);
  renderHistory();
  $('alert-banner-list').innerHTML += entries.map(e => `<li>${esc(e.text)}</li>`).join('');
  $('alert-banner').hidden = false;
}

// ページを閉じている間の確認の登録・解除と、その状態の表示
export async function syncBackgroundCheck() {
  const status = await syncPeriodicCheck(state.alerts.length > 0);
  $('alert-bg').textContent = BG_STATUS_TEXT[status] ?? '';
  $('alert-bg').hidden = !$('alert-bg').textContent;
}

// Android の Chrome は new Notification() を受け付けない（例外になる）ので、
// Service Worker があればその showNotification を使い、なければ従来の方法で出す
/** @param {FxNotification} n */
async function notify({ body, tag }) {
  const title = '為替レートアラート';
  const opts = { body, tag, icon: 'fx-icons/icon-192.png', badge: 'fx-icons/icon-192.png' };
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg) { await reg.showNotification(title, opts); return; }
  } catch {}
  try { new Notification(title, opts); } catch {}
}

/* ---------- 通知の設定（通知しない時間帯・まとめて通知） ---------- */
const notifyPrefs = () => ({ ...DEFAULT_NOTIFY, quietTo: 7, ...store.get('notify', {}) });

export function initNotifyPrefs() {
  const hours = Array.from({ length: 24 }, (_, h) => `<option value="${h}">${h}時</option>`).join('');
  $('quiet-from').innerHTML = `<option value="">なし</option>${hours}`;
  $('quiet-to').innerHTML = hours;
  const p = notifyPrefs();
  $('quiet-from').value = p.quietFrom ?? '';
  $('quiet-to').value = p.quietTo ?? 7;
  $('notify-group').checked = p.group;
  const sync = () => { $('quiet-to').disabled = $('quiet-from').value === ''; };
  const save = () => {
    const from = $('quiet-from').value;
    const prefs = { quietFrom: from === '' ? null : +from, quietTo: +$('quiet-to').value, group: $('notify-group').checked };
    store.set('notify', prefs);
    mirrorNotify(prefs); // ページを閉じている間の確認（SW）でも同じ設定を使う
    sync();
  };
  ['quiet-from', 'quiet-to', 'notify-group'].forEach(id => $(id).onchange = save);
  sync();
  mirrorNotify(p);
}

/* ---------- 発動履歴 ---------- */
export function renderHistory() {
  const ul = $('alert-history');
  $('history-clear').disabled = !state.history.length;
  if (!state.history.length) { ul.innerHTML = '<li class="msg">まだ発動していません。</li>'; return; }
  const when = (/** @type {number} */ t) => new Date(t).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  ul.innerHTML = state.history.map(h => `<li><time datetime="${new Date(h.at).toISOString()}">${esc(when(h.at))}</time><span>${esc(h.text)}</span></li>`).join('');
}

export function clearHistory() {
  if (!confirm('アラートの発動履歴をすべて消去します。よろしいですか？')) return;
  state.history = []; store.set('alertHistory', []); renderHistory();
}

export function syncPermButton() {
  $('alert-perm').hidden = !('Notification' in window) || Notification.permission !== 'default';
}
