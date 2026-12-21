// レートアラートの登録フォーム・編集・一覧の表・カードの 🔔（判定・通知・発動履歴は alert-hits.js）
import { $, fmt, esc, digitsFor, parseAmount, keepFocus } from './util.js';
import { pairOf, pairLabel } from './pairs.js';
import { state, cross } from './state.js';
import { OP_LABEL, DIR_LABEL, DIR_TEXT, isPct, isMet, nextAlertId } from './alert-rules.js';
import { checkAlerts, saveAlerts } from './alert-hits.js';

/** @type {(a: PctAlert) => string} */
const pctCond = a => `前日比 ${DIR_LABEL[a.dir]}${fmt(a.pct)}% ${DIR_TEXT[a.dir]}`;
/** @type {(p: Pair) => number} */
const dayChg = p => { const v = cross(p, 'last'), b = cross(p, 'prev'); return (v - b) / b * 100; };
/** @type {(a: FxAlert) => boolean} */
const firedToday = a => isPct(a) && !!state.rates && a.lastHit === state.rates.date;

/* ---------- 編集 ---------- */
// 編集中のアラートの id（追加フォームを編集に使う）
/** @type {number | null} */
let editingId = null;

/** @param {FxAlert} a */
function startEdit(a) {
  editingId = a.id;
  $('alert-type').value = isPct(a) ? 'pct' : 'price';
  $('alert-pair').value = a.pair;
  if (isPct(a)) { $('alert-dir').value = a.dir; $('alert-target').value = String(a.pct); }
  else { $('alert-op').value = a.op; $('alert-target').value = a.target.toFixed(digitsFor(a.target)); }
  syncAlertForm();
  $('alert-add').textContent = '更新';
  $('alert-cancel').hidden = false;
  $('alert-msg').textContent = '';
  renderAlerts();
  $('alert-target').focus();
}

export function cancelEdit() {
  if (editingId == null) return;
  editingId = null;
  $('alert-add').textContent = '追加';
  $('alert-cancel').hidden = true;
  $('alert-msg').textContent = '';
  renderAlerts();
}

// 追加、または編集中のアラートとの置き換え。編集したものは新しい id で待機中から始める
// （SW が古い条件で残した発動の記録が、新しい条件に当てはまらないように）
/** @param {FxAlert} item */
function commitAlert(item) {
  const i = editingId == null ? -1 : state.alerts.findIndex(a => a.id === editingId);
  if (i >= 0) state.alerts[i] = item; else state.alerts.push(item);
  if (editingId != null) {
    editingId = null;
    $('alert-add').textContent = '追加';
    $('alert-cancel').hidden = true;
  }
}

/** @type {(a: FxAlert, hit: boolean) => string} */
const rowClass = (a, hit) => [hit && 'hit', a.id === editingId && 'editing'].filter(Boolean).join(' ');
/** @type {(a: FxAlert, p: Pair) => string} */
const opButtons = (a, p) => `
  <button class="btn" data-act="edit" data-id="${a.id}" aria-label="${esc(pairLabel(p))} のアラートを編集">編集</button>
  <button class="btn" data-act="del" data-id="${a.id}" aria-label="${esc(pairLabel(p))} のアラートを削除">削除</button>`;

export function renderAlerts() {
  const box = $('alert-list');
  if (!state.alerts.length) { box.innerHTML = '<div class="msg">アラートはまだありません。</div>'; markCards(); return; }
  keepFocus(box, () => { box.innerHTML = `<table class="alert-list">
    <thead><tr><th>ペア</th><th>条件</th><th>現在値</th><th>目標まで／前日比</th><th>状態</th><th><span class="sr-only">操作</span></th></tr></thead>
    <tbody>${state.alerts.map(a => {
      const p = pairOf(a.pair), v = cross(p, 'last');
      if (isPct(a)) {
        const chg = isNaN(v) ? NaN : dayChg(p), today = firedToday(a);
        const st = today ? `<span class="badge hit">発動 ${esc(a.lastHit)}（${(a.hitChg ?? 0) > 0 ? '+' : ''}${fmt(a.hitChg)}%）</span>`
          : `<span class="badge">監視中${a.lastHit ? `（前回 ${esc(a.lastHit)}）` : ''}</span>`;
        return `<tr class="${rowClass(a, today)}">
          <td data-label="ペア"><b>${esc(pairLabel(p))}</b></td>
          <td data-label="条件">${esc(pctCond(a))}</td>
          <td data-label="現在値">${isNaN(v) ? '—' : fmt(v, digitsFor(v))}</td>
          <td data-label="前日比">${isNaN(chg) ? '—' : `<span class="${chg > 0 ? 'up' : chg < 0 ? 'down' : ''}">${chg > 0 ? '+' : ''}${fmt(chg)}%</span>`}</td>
          <td data-label="状態">${st}</td>
          <td class="ops">${opButtons(a, p)}</td>
        </tr>`;
      }
      const dg = digitsFor(a.target);
      const dist = isNaN(v) ? '—' : `${a.target >= v ? '+' : ''}${fmt((a.target - v) / v * 100)}%`;
      const st = a.status === 'hit'
        ? `<span class="badge hit">達成 ${esc(a.hitDate)}（${fmt(a.hitRate, dg)}）</span>`
        : '<span class="badge">待機中</span>';
      return `<tr class="${rowClass(a, a.status === 'hit')}">
        <td data-label="ペア"><b>${esc(pairLabel(p))}</b></td>
        <td data-label="条件">${fmt(a.target, dg)} ${OP_LABEL[a.op]}</td>
        <td data-label="現在値">${isNaN(v) ? '—' : fmt(v, dg)}</td>
        <td data-label="目標まで">${a.status === 'hit' ? '—' : dist}</td>
        <td data-label="状態">${st}</td>
        <td class="ops">
          ${a.status === 'hit' ? `<button class="btn" data-act="rearm" data-id="${a.id}">再設定</button>` : ''}
          ${opButtons(a, p)}
        </td>
      </tr>`;
    }).join('')}</tbody></table>`; });
  box.querySelectorAll('button[data-act]').forEach((/** @type {HTMLButtonElement} */ b) => b.onclick = () => {
    const a = state.alerts.find(x => x.id === Number(b.dataset.id));
    if (!a) return;
    if (b.dataset.act === 'edit') { startEdit(a); return; }
    if (b.dataset.act === 'del') {
      state.alerts = state.alerts.filter(x => x !== a);
      if (editingId === a.id) cancelEdit();
      $('alert-msg').textContent = '';
    } else {
      if (isPct(a)) return; // 再設定のボタンはレート指定のアラートにだけある
      // 今も条件を満たしているなら、待機中に戻すとすぐ再達成するので戻さない
      const v = cross(pairOf(a.pair), 'last');
      if (!isNaN(v) && isMet(a, v)) { $('alert-msg').textContent = '現在のレートも条件を満たしているため再設定できません。新しい目標で追加してください。'; return; }
      Object.assign(a, { status: 'waiting', hitDate: null, hitRate: null });
      $('alert-msg').textContent = '';
    }
    saveAlerts(); renderAlerts();
  });
  markCards();
}

export function addAlert() {
  const msg = $('alert-msg');
  const pair = $('alert-pair').value, op = $('alert-op').value;
  const target = parseAmount($('alert-target').value);
  if (!pair) return;
  const others = state.alerts.filter(a => a.id !== editingId); // 編集中は自分自身との重複を見ない
  if ($('alert-type').value === 'pct') {
    const dir = $('alert-dir').value;
    if (isNaN(target) || target <= 0 || target >= 100) { msg.textContent = '変動率を 0 より大きく 100 未満の数値（%）で入力してください'; return; }
    if (others.some(a => isPct(a) && a.pair === pair && a.dir === dir && a.pct === target)) {
      msg.textContent = '同じアラートが登録済みです'; return;
    }
    msg.textContent = '';
    commitAlert({ id: nextAlertId(state.alerts), type: 'pct', pair, dir, pct: target, lastHit: null, hitRate: null, hitChg: null });
    saveAlerts(); renderAlerts();
    checkAlerts(renderAlerts); // 今日の値動きがすでに条件を満たしていれば、その場で知らせる
    return;
  }
  if (isNaN(target) || target <= 0) { msg.textContent = '目標レートを正の数値で入力してください'; return; }
  const v = cross(pairOf(pair), 'last');
  if (!isNaN(v) && isMet({ op, target }, v)) {
    msg.textContent = `現在値 ${fmt(v, digitsFor(v))} で既に条件を満たしているため${editingId == null ? '追加' : '更新'}しません`;
    return;
  }
  if (others.some(a => !isPct(a) && a.pair === pair && a.op === op && a.target === target && a.status === 'waiting')) {
    msg.textContent = '同じアラートが登録済みです'; return;
  }
  msg.textContent = '';
  commitAlert({ id: nextAlertId(state.alerts), pair, op, target, status: 'waiting', hitDate: null, hitRate: null });
  saveAlerts(); renderAlerts();
}

// 目標レート欄に現在値（前日比なら 1%）を入れる
export function prefillAlertTarget() {
  if ($('alert-type').value === 'pct') {
    $('alert-target').value = '1.0';
  } else {
    const v = cross(pairOf($('alert-pair').value), 'last');
    $('alert-target').value = isNaN(v) ? '' : v.toFixed(digitsFor(v));
  }
  $('alert-msg').textContent = '';
}

// 種類に合わせて入力欄を切り替える
export function syncAlertForm() {
  const pct = $('alert-type').value === 'pct';
  $('alert-op').hidden = pct;
  $('alert-dir').hidden = !pct;
  $('alert-unit').hidden = !pct;
  $('alert-target').setAttribute('aria-label', pct ? '変動率（%）' : '目標レート');
}

// カードに 🔔（監視中）/ 強調（達成・本日発動）を付ける
export function markCards() {
  /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('.rate[data-key]')).forEach(card => {
    const mine = state.alerts.filter(a => a.pair === card.dataset.key);
    card.classList.toggle('alert-hit', mine.some(a => (!isPct(a) && a.status === 'hit') || firedToday(a)));
    const label = card.querySelector('.pair');
    if (!label) return;
    label.querySelector('.bell')?.remove();
    const waiting = mine.filter(a => isPct(a) || a.status === 'waiting').length;
    if (waiting) label.insertAdjacentHTML('beforeend', `<span class="bell" title="待機中のアラート ${waiting} 件">🔔</span>`);
  });
}
