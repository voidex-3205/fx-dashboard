// Service Worker のキャッシュ判定（キャッシュや fetch に触れない部分だけ。テストから読み込めるようにしている）
// SW の importScripts とテストのモジュール読み込みの両方で使うため、import / export は使わず globalThis.fxSwCore に入れる
(() => {
  const RANGE_PATH = /^\/v1\/(\d{4}-\d{2}-\d{2})\.\.$/; // Frankfurter の期間指定 /v1/2026-11-27..

  // ?fbclid=… などが付いても同じファイルとして扱うため、? と # 以降を除いた URL をキーにする
  /** @param {string} u @param {string} [base] */
  function shellKey(u, base) {
    const key = new URL(u, base);
    key.search = '';
    key.hash = '';
    return key.href;
  }

  // 期間指定の URL は開始日が毎日変わるので、同じホスト・同じ条件で開始日がいちばん近いものを選ぶ
  // keyUrls はキャッシュのキー（URL 文字列）。選んだ URL を返す（なければ null）
  /** @param {string} wantUrl @param {string[]} keyUrls @returns {string | null} */
  function pickClosestRange(wantUrl, keyUrls) {
    const url = new URL(wantUrl);
    const m = url.pathname.match(RANGE_PATH);
    if (!m) return null;
    const want = Date.parse(m[1]);
    /** @type {string | null} */
    let best = null;
    let bestDiff = Infinity;
    for (const k of keyUrls) {
      const u = new URL(k);
      const km = u.pathname.match(RANGE_PATH);
      if (!km || u.hostname !== url.hostname || u.search !== url.search) continue;
      const diff = Math.abs(Date.parse(km[1]) - want);
      if (diff < bestDiff) { best = k; bestDiff = diff; }
    }
    return best;
  }

  // 件数をグループごとの上限に抑えるために消すもの（keys は古い順＝追加順）。
  // groupOf(key) でグループ（取得元など）を決め、limits[グループ] を超えた分を古いものから返す。
  // グループに分けるのは、ニュースを多く見てもレートのキャッシュが押し出されないようにするため。上限のないグループは消さない
  // keys は SW ではキャッシュのキー（Request）。テストでは文字列も使う
  /** @template K @param {K[]} keys @param {Record<string, number>} limits @param {(key: K) => string} groupOf @returns {K[]} */
  function keysToTrim(keys, limits, groupOf) {
    /** @type {Map<string, K[]>} */
    const groups = new Map();
    for (const k of keys) {
      const g = groupOf(k);
      let list = groups.get(g);
      if (!list) groups.set(g, list = []);
      list.push(k);
    }
    return [...groups].flatMap(([g, ks]) => Object.hasOwn(limits, g) ? ks.slice(0, Math.max(0, ks.length - limits[g])) : []);
  }

  // 通信（network: Promise）を待ちつつ、ms たっても終わらなければ fallback()（キャッシュを探す。なければ null）を返す。
  // fallback で見つからなければ通信を待ち続ける。通信が失敗したときも fallback を試し、なければ通信の例外を返す
  /** @template T @param {Promise<T>} network @param {() => Promise<T | null>} fallback @param {number} ms @returns {Promise<T>} */
  function raceWithFallback(network, fallback, ms) {
    return new Promise((resolve, reject) => {
      let done = false;
      /** @type {(fn: (v: any) => void, v: any) => void} */
      const finish = (fn, v) => { if (!done) { done = true; clearTimeout(timer); fn(v); } };
      const tryFallback = async () => { try { return await fallback(); } catch { return null; } };
      const timer = setTimeout(async () => { const hit = await tryFallback(); if (hit) finish(resolve, hit); }, ms);
      network.then(v => finish(resolve, v), async (/** @type {any} */ err) => {
        if (done) return;
        const hit = await tryFallback();
        hit ? finish(resolve, hit) : finish(reject, err);
      });
    });
  }

  // 同じ URL の取得が重なったとき、先に始めた取得の遅い応答で、後に始めた取得の保存分を上書きしないようにする。
  // start() で取得の番号をもらい、save(url, 番号, 保存の処理) で保存する（保存したら true、見送ったら false。保存の例外はそのまま返す）。
  // 番号は保存できた後に記録するので、後の取得や保存が失敗したときは、先の取得の応答を保存できる。
  // 同じ URL の保存は 1 つずつ行う（保存の途中で、別の保存が古い番号を見て追い越さないように）
  function createWriteOrder() {
    let last = 0;
    /** @type {Map<string, number>} */
    const written = new Map();
    /** @type {Map<string, Promise<unknown>>} */
    const queue = new Map();
    return {
      start: () => ++last,
      save: (/** @type {string} */ key, /** @type {number} */ id, /** @type {() => Promise<unknown>} */ put) => {
        const result = (queue.get(key) ?? Promise.resolve()).then(async () => {
          if ((written.get(key) ?? 0) > id) return false;
          await put();
          written.set(key, id);
          return true;
        });
        queue.set(key, result.catch(() => {}));
        return result;
      },
    };
  }

  globalThis.fxSwCore = { RANGE_PATH, shellKey, pickClosestRange, keysToTrim, raceWithFallback, createWriteOrder };
})();
