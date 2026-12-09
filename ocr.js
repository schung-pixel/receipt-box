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

  const PROMPT = '이 이미지는 한국 영수증 또는 카드 매출전표입니다. 다음 값을 읽어 JSON 객체 하나만 출력하세요. 설명이나 코드블록은 쓰지 마세요.\n{"date":"YYYY-MM-DD","time":"HH:MM","merchant":"상호명","amount":정수}\n규칙: merchant는 실제로 결제한 매장 이름입니다. 백화점, 쇼핑몰, 공항, 호텔 안의 매장이면 시설 이름과 매장 이름을 함께 씁니다(예: 더현대서울 에이치키친). 지점명이 있으면 포함합니다. amount는 실제 결제(승인) 합계 금액이며 숫자만 씁니다. 읽을 수 없는 값은 date, time, merchant는 빈 문자열, amount는 0으로 둡니다. 연도가 두 자리면 20XX로 해석합니다.';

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

  /* ---------- 폰 안 문자 인식 결과에서 값 뽑기(규칙 기반) ----------
     lines: [{text, x, y, w, h}] (ML Kit 줄 단위 결과). 같은 높이의 줄은 한 행으로 묶어 표 형태 영수증을 읽음 */
  function parseReceipt(lines, now) {
    now = now || new Date();
    const ls = (lines || []).map(l => ({ t: String(l.text || '').replace(/\s+/g, ' ').trim(), x: +l.x || 0, y: +l.y || 0, h: +l.h || 20 })).filter(l => l.t);
    ls.sort((a, b) => (a.y + a.h / 2) - (b.y + b.h / 2));
    const rows = [];
    for (const l of ls) {
      const c = l.y + l.h / 2, r = rows[rows.length - 1];
      if (r && Math.abs(r.c - c) < 0.5 * Math.min(r.h, l.h)) { r.items.push(l); r.c = (r.c + c) / 2; } else rows.push({ c, h: l.h, items: [l] });
    }
    rows.forEach(r => { r.items.sort((a, b) => a.x - b.x); r.t = r.items.map(i => i.t).join('  '); r.n = r.t.replace(/\s/g, ''); });
    const pad = n => String(n).padStart(2, '0');

    /* 날짜 */
    const okDate = (y, m, d) => {
      y = +y; m = +m; d = +d; if (y < 100) y += 2000;
      if (y < 2015 || m < 1 || m > 12 || d < 1 || d > 31) return '';
      const dt = new Date(y, m - 1, d); if (dt.getMonth() !== m - 1 || dt - now > 2 * 864e5) return '';
      return `${y}-${pad(m)}-${pad(d)}`;
    };
    const dateIn = t => {
      let m = t.match(/(?<!\d)(20\d{2}|\d{2})\s*[.\-\/년]\s*(\d{1,2})\s*[.\-\/월]\s*(\d{1,2})(?!\d)/);
      if (m) { const v = okDate(m[1], m[2], m[3]); if (v) return v; }
      m = t.match(/(?<!\d)(20\d{2})(\d{2})(\d{2})(?!\d)/);
      if (m && /거래|승인|일시|일자|날짜|판매|매출/.test(t)) return okDate(m[1], m[2], m[3]);
      return '';
    };
    const DK = /거래일시|승인일시|결제일시|거래일자|승인일자|판매일|매출일|일시|일자|날짜/;
    let date = '', dateRow = -1;
    for (const pass of [true, false]) {
      for (let i = 0; i < rows.length && !date; i++) {
        if (pass && !DK.test(rows[i].n)) continue;
        const v = dateIn(rows[i].t) || (pass && rows[i + 1] ? dateIn(rows[i + 1].t) : '');
        if (v) { date = v; dateRow = dateIn(rows[i].t) ? i : i + 1; }
      }
      if (date) break;
    }

    /* 시각: 날짜와 같은 줄 우선, 다음은 시각 관련 단어가 있는 줄 */
    const timeIn = t => { const m = t.match(/(?<!\d)([01]?\d|2[0-3])\s*:\s*([0-5]\d)(?:\s*:\s*[0-5]\d)?(?!\d)/); return m ? `${pad(m[1])}:${m[2]}` : ''; };
    let time = dateRow >= 0 ? timeIn(rows[dateRow].t) || (rows[dateRow + 1] ? timeIn(rows[dateRow + 1].t) : '') : '';
    if (!time) for (const r of rows) if (/시각|시간|일시|거래|승인/.test(r.n) && (time = timeIn(r.t))) break;
    if (!time) for (const r of rows) if ((time = timeIn(r.t))) break;

    /* 금액: 결제금액 계열 > 합계 계열. 부가세, 할인, 받은 돈 같은 줄은 제외 */
    const P1 = /결제금액|승인금액|카드결제|신용카드|청구금액|받을금액|결제액|총결제/;
    const P2 = /합계금액|총합계|합계|총액|총금액|판매금액|TOTAL/i;
    const NO = /부가세|부가가치세|과세|면세|공급가|봉사료|할인|받은금액|받은돈|거스름|잔액|포인트|적립|마일리지|단가|수량|개수|면세물품|세액/;
    const nums = t => (t.replace(/(?<=\d)[oO](?=\d)/g, '0').match(/(?<![\d.,*\-])(\d{1,3}(?:[,.]\d{3})+|\d{3,8})(?![\d,.*\-]*[\d*])(?:\s*원)?/g) || [])
      .map(x => parseInt(x.replace(/[^\d]/g, ''), 10)).filter(v => v >= 100 && v <= 50000000);
    let amount = 0;
    for (const K of [P1, P2]) {
      const c = [];
      rows.forEach((r, i) => {
        if (!K.test(r.n) || NO.test(r.n)) return;
        const kw = r.t.search(K);
        let v = nums(kw >= 0 ? r.t.slice(kw) : r.t);
        if (!v.length && rows[i + 1] && !/[가-힣A-Za-z]{2,}/.test(rows[i + 1].t.replace(/원/g, ''))) v = nums(rows[i + 1].t);
        if (v.length) c.push(v[v.length - 1]);
      });
      if (c.length) { amount = Math.max(...c); break; }
    }

    /* 사용처: 가맹점명, 상호 같은 항목 우선. 없으면 맨 위쪽 줄 중 상호로 보이는 줄.
       같은 줄에서 조각난 글자는 모두 이어 붙이고, 백화점이나 쇼핑몰 이름만 있으면 다음 줄의 매장명을 덧붙임 */
    let merchant = '', mRow = -1;
    const TAIL = /\s*(가맹점번호|사업자|등록번호|대표자|대표|전화|TEL|Tel|FAX|Fax|☎|POS|포스|\d{2,4}-\d{3,4}-\d{4}|\d{3}-\d{2}-\d{5}).*$/;
    const clean = t => t.replace(TAIL, '').replace(/[:：]/g, ' ').replace(/^[\[\(<*\-=\s]+|[\]\)>*\-=\s]+$/g, '').replace(/\s+/g, ' ').trim();
    const MK = /(가맹점명|가맹점|상호명|상호|매장명|점포명|업체명|판매자)\s*[:：]?\s*/;
    for (let i = 0; i < rows.length && !merchant; i++) {
      const r = rows[i], m = r.t.match(MK);
      if (!m || /번호|주소|전화|대표자/.test(r.n.slice(0, 8))) continue;
      let v = clean(r.t.slice(m.index + m[0].length));
      let at = i;
      if (!v && rows[i + 1]) { v = clean(rows[i + 1].t); at = i + 1; }
      if (/[가-힣A-Za-z]{2,}/.test(v) && !/^\d/.test(v)) { merchant = v; mRow = at; }
    }
    const NOISE = /영수증|매출전표|카드전표|전표|고객용|가맹점용|보관용|신용승인|승인정보|사업자|등록번호|대표|TEL|Tel|전화|주소|www|http|POS|포스|No\.|NO\.|번호|일시|날짜|교환|환불|감사|안녕|반품|^[^가-힣A-Za-z]*$|^(서울|부산|대구|인천|광주|대전|울산|세종|경기|강원|충북|충남|전북|전남|경북|경남|제주)|(로|길|동|번지)\s*\d/;
    const okName = t => { const d = (t.match(/\d/g) || []).length; return t.length >= 2 && t.length <= 30 && !NOISE.test(t) && d / t.length <= 0.3 && /[가-힣A-Za-z]{2,}/.test(t); };
    const stop = rows.findIndex(r => P1.test(r.n) || P2.test(r.n) || /품명|상품명|메뉴|단가|수량/.test(r.n));
    const lim = Math.min(6, stop >= 0 ? stop : 6);
    if (!merchant) {
      for (let i = 0; i < lim; i++) { const t = clean(rows[i].t); if (okName(t)) { merchant = t; mRow = i; break; } }
    }
    /* 백화점, 쇼핑몰, 공항 등 시설 이름만 잡혔으면 바로 다음 줄의 매장명을 붙임 */
    const MALL = /^(더현대|현대백화점|현대아울렛|롯데백화점|롯데아울렛|롯데몰|롯데월드몰|신세계|갤러리아|AK플라자|NC백화점|뉴코아|스타필드|코엑스|아이파크몰|타임스퀘어|IFC|여의도IFC|파르나스몰|용산아이파크몰|인천공항|김포공항|하나로마트)/i;
    if (merchant && !/\s/.test(merchant) && MALL.test(merchant)) {
      const nx = rows[mRow + 1] && clean(rows[mRow + 1].t);
      if (nx && okName(nx) && !MALL.test(nx) && nx.length <= 20) merchant = merchant + ' ' + nx;
    }
    return { date, time, merchant, amount };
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
    if (!cfg.key && !opt.local) return { netFail: false, noKey: true };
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
          /* 혼합 인식: 폰 안 인식으로 날짜, 금액, 사용처가 모두 잡히면 그대로 쓰고, 하나라도 비면 Claude로 다시 읽음 */
          let o = null, loc = null, src = 'claude';
          if (opt.local) {
            try { loc = await opt.local(blob); } catch { loc = null; }
            if (loc && loc.date && loc.amount && loc.merchant) { o = loc; src = 'device'; }
          }
          if (!o) {
            if (!cfg.key) {
              if (loc && (loc.date || loc.amount || loc.merchant)) { o = loc; src = 'device'; }
              else throw Object.assign(new Error('API 키가 없어 인식하지 못함'), { fatal: true });
            } else {
              o = await recognize(blob, cfg);
              if (loc) { for (const k of ['date', 'time', 'merchant']) if (!o[k] && loc[k]) o[k] = loc[k]; if (!o.amount && loc.amount) o.amount = loc.amount; }
            }
          }
          await finish(db, r.id, lease, {
            status: 'done', checked: false, err: '', ocrSrc: src,
            date: o.date || localDate(r.savedAt || Date.now()), dateGuessed: !o.date,
            time: o.time || '', merchant: o.merchant || '', amount: o.amount || 0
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

  g.RC = { openDB, rq, done, getKV, setKV, recognize, processPending, countPending, releaseOwner, localDate, parseReceipt, toB64 };
})(self);
