/* 영수증 인식 공용 모듈: 앱 화면과 서비스워커(백그라운드)가 함께 사용 */
(function (g) {
  const DB_NAME = 'receipts-db', DB_VER = 2, LEASE_MS = 90000;

  function openDB() {
    return new Promise((res, rej) => {
      const r = indexedDB.open(DB_NAME, DB_VER);
      r.onupgradeneeded = () => {
        const d = r.result;
        if (!d.objectStoreNames.contains('receipts')) d.createObjectStore('receipts', { keyPath: 'id', autoIncrement: true });
        if (!d.objectStoreNames.contains('photos')) d.createObjectStore('photos');
        if (!d.objectStoreNames.contains('kv')) d.createObjectStore('kv');
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  }
  const rq = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const done = t => new Promise((res, rej) => { t.oncomplete = () => res(); t.onerror = t.onabort = () => rej(t.error); });
  const getKV = (db, k) => rq(db.transaction('kv').objectStore('kv').get(k));
  async function setKV(db, k, v) { const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').put(v, k); return done(t); }
  const localDate = ts => { const d = new Date(ts); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };

  const PROMPT = '이 이미지는 한국 영수증 또는 카드 매출전표입니다. 다음 값을 읽어 JSON 객체 하나만 출력하세요. 설명이나 코드블록은 쓰지 마세요.\n{"date":"YYYY-MM-DD","time":"HH:MM","merchant":"상호명","amount":정수}\n규칙: amount는 실제 결제(승인) 합계 금액이며 숫자만 씁니다. 읽을 수 없는 값은 date, time, merchant는 빈 문자열, amount는 0으로 둡니다. 연도가 두 자리면 20XX로 해석합니다.';

  async function toB64(blob) {
    const u = new Uint8Array(await blob.arrayBuffer());
    let s = '';
    for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode.apply(null, u.subarray(i, i + 32768));
    return btoa(s);
  }

  /* 영수증 한 장 인식. 실패 시 e.network(통신 끊김), e.fatal(재시도 무의미) 표시 */
  async function recognize(blob, cfg) {
    let r;
    try {
      r = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-api-key': cfg.key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' },
        body: JSON.stringify({ model: cfg.model || 'claude-haiku-5-5', max_tokens: 300, messages: [{ role: 'user', content: [
          { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: await toB64(blob) } },
          { type: 'text', text: PROMPT }] }] })
      });
    } catch (e) { throw Object.assign(new Error('네트워크 연결 없음'), { network: true }); }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      const msg = (j.error && j.error.message) || ('HTTP ' + r.status);
      throw Object.assign(new Error(msg), { fatal: r.status >= 400 && r.status < 500 && r.status !== 429 && r.status !== 408 });
    }
    const txt = (j.content || []).map(x => x.text || '').join('');
    let o;
    try { o = JSON.parse(txt.slice(txt.indexOf('{'), txt.lastIndexOf('}') + 1)); }
    catch { throw Object.assign(new Error('인식 결과를 해석하지 못함'), { fatal: false }); }
    return {
      date: /^\d{4}-\d{2}-\d{2}$/.test(o.date) ? o.date : '',
      time: /^\d{2}:\d{2}$/.test(o.time) ? o.time : '',
      merchant: (o.merchant || '').toString().trim(),
      amount: parseInt(o.amount, 10) || 0
    };
  }

  /* 대기 중인 영수증 하나를 잠금(lease) 후 가져옴. 화면과 백그라운드가 같은 건을 중복 처리하지 않도록 함 */
  async function claim(db, lease, owner) {
    const t = db.transaction('receipts', 'readwrite'), st = t.objectStore('receipts');
    const all = await rq(st.getAll()), now = Date.now();
    const r = all.find(x => x.status === 'pending' || (x.status === 'processing' && (x.leaseUntil || 0) < now));
    if (r) { r.status = 'processing'; r.lease = lease; r.owner = owner; r.leaseUntil = now + LEASE_MS; st.put(r); }
    await done(t);
    return r || null;
  }
  /* 잠금이 유지된 경우에만 결과를 기록. 그 사이 사용자가 직접 저장했거나 삭제했으면 건드리지 않음 */
  async function finish(db, id, lease, patch) {
    const t = db.transaction('receipts', 'readwrite'), st = t.objectStore('receipts');
    const r = await rq(st.get(id));
    if (r && r.status === 'processing' && r.lease === lease) {
      Object.assign(r, patch); delete r.lease; delete r.leaseUntil; delete r.owner; st.put(r);
    }
    await done(t);
  }
  /* 앱을 다시 열었을 때, 이전 화면이 처리하다 끊긴 건을 즉시 대기 상태로 되돌림 */
  async function releaseOwner(db, owner) {
    const t = db.transaction('receipts', 'readwrite'), st = t.objectStore('receipts');
    for (const r of await rq(st.getAll())) {
      if (r.status === 'processing' && r.owner === owner) { r.status = 'pending'; delete r.lease; delete r.leaseUntil; delete r.owner; st.put(r); }
    }
    await done(t);
  }
  async function countPending(db) {
    const all = await rq(db.transaction('receipts').objectStore('receipts').getAll());
    return all.filter(x => x.status === 'pending' || x.status === 'processing').length;
  }

  /* 대기 중인 영수증을 동시에 여러 장 인식 */
  async function processPending(db, opt = {}) {
    const concurrency = opt.concurrency || 3, onUpdate = opt.onUpdate || (() => {});
    const cfg = (await getKV(db, 'cfg')) || {};
    if (!cfg.key) return { netFail: false, noKey: true };
    let netFail = false;
    const sleep = ms => new Promise(s => setTimeout(s, ms));
    async function worker() {
      while (!netFail) {
        const lease = Math.random().toString(36).slice(2) + Date.now();
        const r = await claim(db, lease, opt.owner || 'page');
        if (!r) return;
        onUpdate();
        const blob = await rq(db.transaction('photos').objectStore('photos').get(r.id));
        try {
          if (!blob) throw Object.assign(new Error('사진을 찾을 수 없음'), { fatal: true });
          const o = await recognize(blob, cfg);
          await finish(db, r.id, lease, {
            status: 'done', checked: false, err: '',
            date: o.date || localDate(r.savedAt || Date.now()), dateGuessed: !o.date,
            time: o.time, merchant: o.merchant, amount: o.amount
          });
        } catch (e) {
          if (e.network) { netFail = true; await finish(db, r.id, lease, { status: 'pending', err: e.message }); return; }
          const tries = (r.tries || 0) + 1, giveUp = e.fatal || tries >= 3;
          await finish(db, r.id, lease, { status: giveUp ? 'failed' : 'pending', tries, err: e.message });
          if (!giveUp) await sleep(1500 * tries);
        }
        onUpdate();
      }
    }
    await Promise.all(Array.from({ length: concurrency }, worker));
    return { netFail, noKey: false };
  }

  g.RC = { openDB, rq, done, getKV, setKV, recognize, processPending, countPending, releaseOwner, localDate };
})(self);
