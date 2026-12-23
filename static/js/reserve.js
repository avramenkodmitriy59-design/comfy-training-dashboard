/* «Кадровий резерв» (Leader Hub) — built on the prototype by the training
   team (tabs Кадровий резерв / Leader Hub 1.0 / Leader Hub 2.0, its charts
   and metrics), fed by /api/reserve (reserve.lh_dataset: participants file
   + BI «Історія працівника») and extended with stream / participant editing
   and the «покриття плинності кадровим резервом» metric.
   Mounted by renderReserveView() in app.js: LeaderHub.mount(el, data, hooks). */
(() => {
'use strict';
const $ = (s, r = document) => r.querySelector(s);
const el = (tag, attrs = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') n.className = v; else if (k === 'text') n.textContent = v; else if (k === 'tip') n._tip = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v); else n.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) n.append(c.nodeType ? c : document.createTextNode(String(c)));
  return n;
};
const svgEl = (tag, attrs = {}) => { const n = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const [k, v] of Object.entries(attrs)) if (k === 'tip') n._tip = v; else n.setAttribute(k, v); return n; };
const fmtPct = (v) => v == null || isNaN(v) ? '—' : (Math.round(v * 1000) / 10).toFixed(1).replace('.', ',') + '%';
const fmtDate = (s) => s ? s.slice(8, 10) + '.' + s.slice(5, 7) + '.' + s.slice(0, 4) : '';
const ratio = (a, b) => b ? a / b : null;
const cmpUk = (a, b) => String(a ?? '').localeCompare(String(b ?? ''), 'uk', { numeric: true });
const uniqSorted = (arr) => [...new Set(arr.filter((v) => v != null && v !== ''))].sort(cmpUk);

let D, PEOPLE, ROOT, HOOKS;
const TABS = ['reserve', 'lh1', 'lh2', 'lhb', 'pot'];
// tab -> programme code (TZ — Leader Hub БЕК, target post Товарознавець)
const TAB_PROG = { lh1: 'LH1', lh2: 'LH2', lhb: 'TZ', lh3: 'LH3' };
const state = { tab: 'reserve', year: '', reg: '', store: '', pos: '', prog: '', status: '', q: '', rstat: '', rq: '', rview: '', stView: 'prog', workOnly: true, resTo: 'Директор', apTo: 'Директор', covTo: 'Заступник', covOpen: false, potStale: false, potWas: '', potTo: '', potSrc: 'all' };
let END = {}, START = {}; // stream dates: programme + year -> ISO date
const PROG = { LH1: 'LH 1.0', LH2: 'LH 2.0', TZ: 'LH БЕК', LH3: 'LH 3.0' };
const PROG_FULL = { LH1: 'Leader Hub 1.0', LH2: 'Leader Hub 2.0', TZ: 'Leader Hub БЕК', LH3: 'Leader Hub 3.0' };
const PROG_TARGET = { LH1: 'Заступника', LH2: 'Директора', TZ: 'Товарознавця', LH3: 'Регіонального керівника' };
// Leader Hub 3.0 is not in the HiPo contour (reserve, potentials, post cards) for now
const IN_RESERVE = (x) => x.prog !== 'LH3';
// «працює зараз» for retention: the company history where it is newer than the store one
const worksNow = (p) => (p.company ? p.company.work : !!p.work);

// ---------- vocab: statuses, colours, descriptions
const C = { green: 'var(--color-green)', yellow: 'var(--color-yellow)', orange: 'var(--color-orange)', red: 'var(--color-red)', graph: 'var(--color-graphite-dark)', grey: '#dadada', mid: '#8a8d95', blue: '#3b5bdb', violet: '#9c36b5', mob: '#6f8fb3' };
const PSTAT = {
  'Сертифікований': { c: '#12b886', cls: 'st-cert', d: 'Лише LH 2.0: пройшов сертифікацію, попереду може бути співбесіда на посаду Директора. Рахується як «Завершили успішно» і автоматично потрапляє в потенційні; у кадровий резерв — коли статус у програмі зміниться на «Кадровий резерв».' },
  'Кадровий резерв': { c: C.green, cls: 'st-kr', d: 'Успішно завершив програму і готовий до призначення на цільову посаду (LH БЕК — Товарознавець, LH 1.0 — Заступник, LH 2.0 — Директор).' },
  'ІПР': { c: C.yellow, cls: 'st-ipr', d: 'Завершив навчання, але перед призначенням потрібен індивідуальний план розвитку. Рахується як «Завершили успішно» і автоматично потрапляє в потенційні, доки статус у програмі не зміниться на «Кадровий резерв».' },
  'Призначення': { c: C.blue, cls: 'st-app', d: 'Отримав цільову посаду під час навчання або одразу після (LH БЕК — Товарознавець, LH 1.0 — Заступник, LH 2.0 — Директор).' },
  'Не сертифікований': { c: C.grey, cls: 'st-nc', d: 'Пройшов навчання, але не пройшов сертифікацію.' },
  'Не пройшов навчання': { c: C.red, cls: 'st-fail', d: 'Відрахований під час навчання: бали за тести чи ДЗ, дедлайни, рішення регіону.' },
  'Відмова': { c: C.mid, cls: 'st-ref', d: 'Сам відмовився продовжувати навчання або сертифікацію.' },
  'Мобілізація': { c: C.mob, cls: 'st-mob', d: 'Вибув із програми через мобілізацію.' },
  'Звільнення': { c: '#111', cls: 'st-dis', d: 'Звільнився під час програми.' },
  'Навчається': { c: '#4a7dfc', cls: 'st-app', d: 'Потік ще триває — фінального статусу поки немає.' },
};
const PSTAT_ORDER = Object.keys(PSTAT);
// participant's status NOW: the history (dismissed / on the target post / demoted) over the programme status
const ASTAT = {
  'Навчається': PSTAT['Навчається'], 'Сертифікований': PSTAT['Сертифікований'], 'Кадровий резерв': PSTAT['Кадровий резерв'], 'ІПР': PSTAT['ІПР'],
  'Призначення': { c: C.blue, cls: 'st-app', d: 'Зараз працює на цільовій посаді або вище (LH БЕК — Товарознавець, LH 1.0 — Заступник, LH 2.0 — Директор), за «Історією працівника».' },
  'Пониження': { c: '#9b2c2c', cls: 'st-fail', d: 'Уже працював Заступником чи Директором, а зараз — на нижчій посаді.' },
  'Не сертифікований': PSTAT['Не сертифікований'], 'Не пройшов навчання': PSTAT['Не пройшов навчання'], 'Відмова': PSTAT['Відмова'], 'Мобілізація': PSTAT['Мобілізація'],
  'Звільнення': { c: '#111', cls: 'st-dis', d: 'Зараз не працює в компанії (за «Історією працівника»).' },
};
function actualStatus(x) {
  const p = person(x.pid);
  if (p.work === false) return x.status === 'Мобілізація' ? 'Мобілізація' : 'Звільнення';
  if (p.work && (p.cur_rank || 0) >= tgtRank(x.prog)) return 'Призначення';
  if (p.work && p.demoted && (x.appointed || x.status === 'Призначення')) return 'Пониження';
  return x.status;
}
// current outcome of a graduate (Кадровий резерв tab)
const OSTAT = {
  'Кадровий резерв': { c: C.green, cls: 'st-kr', d: 'Статус у програмі «Кадровий резерв» (або «Призначення», якщо людина зараз не на цільовій посаді), працює і ще не на цільовій посаді. Адмін може поставити цей статус вручну.' },
  'Сертифікований': { c: '#12b886', cls: 'st-cert', d: 'Поставлено вручну. LH 2.0: пройшов сертифікацію, попереду може бути співбесіда на посаду Директора. У доступний кадровий резерв не входить.' },
  'Потенційний': { c: C.yellow, cls: 'st-ipr', d: 'Потенційний кадровий резерв: статус у програмі «ІПР» чи «Сертифікований» (автоматично) або додано вручну на вкладці «HiPo». Переходить у кадровий резерв, коли статус у програмі стане «Кадровий резерв». У доступний кадровий резерв не входить, у покриття вакансій — входить.' },
  'Навчається': { c: '#4a7dfc', cls: 'st-app', d: 'Потік ще триває.' },
  'Призначення Товарознавець': { c: C.blue, cls: 'st-app', d: 'Зараз працює Товарознавцем або вище (ціль LH БЕК досягнута).' },
  'Призначення Заступник': { c: C.blue, cls: 'st-app', d: 'Зараз працює на посаді Заступника з ТП або з ІТ-сервісів.' },
  'Призначення Директор': { c: C.violet, cls: 'st-dir', d: 'Зараз працює на посаді Директора.' },
  'Пониження': { c: C.red, cls: 'st-fail', d: 'Уже працював Заступником чи Директором, а зараз — на нижчій посаді. У резерв не входить, хіба що адмін поставить статус вручну (⭐).' },
  'Не в резерві': { c: C.grey, cls: 'st-nc', d: 'Не завершив програму успішно (не пройшов навчання, не сертифікований, відмова, мобілізація) або адмін поставив цей статус вручну.' },
  'Звільнення': { c: '#111', cls: 'st-dis', d: 'За «Історією працівника» зараз не працює в компанії.' },
  'Інша програма': { c: C.mid, cls: 'st-ref', d: 'Людина пізніше брала участь в іншій програмі чи потоці — статус рахується за останньою участю.' },
  'Немає в історії': { c: C.grey, cls: 'st-nc', d: 'Учасника не знайдено в «Історії працівника»: немає таб. номера, а ПІБ не збігся однозначно.' },
};
const OSTAT_ORDER = Object.keys(OSTAT);
const MET = {
  cert: ['Успішність сертифікації (Certification Success Rate)', '(Сертифікований + Кадровий резерв + ІПР + Призначення) / Пройшли 1 етап', 'Яка частка тих, хто дійшов до сертифікації, завершила програму успішно.'],
  prog: ['Успішність програми (Program Success Rate)', '(Сертифікований + Кадровий резерв + ІПР + Призначення) / Учасники, що пройшли відбір', 'Яка частка всіх учасників завершила програму успішно.'],
  conv: ['Конверсія в цільову посаду (Talent Pool Conversion)', 'Призначені на цільову посаду / Успішно завершили', 'Цільова посада: LH БЕК — Товарознавець або вище, LH 1.0 — Заступник або вище, LH 2.0 — Директор. Рахуються статус «Призначення» і призначення за «Історією працівника» від дати старту потоку.'],
  ret: ['Утримання випускників (Post-Program Retention)', 'Працюють зараз / Успішно завершили', '«Працює» — за «Історією працівника» з BI (магазини), а якщо «Історія працівника (компанія)» новіша — за нею: перехід в офіс чи на регіональну посаду рахується як «працює», мобілізовані — ні. Пошук за таб. номером, а без нього — за ПІБ.'],
  bench: ['Покриття магазинів резервом (Bench Coverage)', 'Магазини, де працює ≥1 людина з резерву / Усі магазини довідника «Магазини»', 'Резерв — кадровий резерв і потенційні (перемикач показує обидва разом або кожен окремо). Магазин — поточне місце роботи.'],
  avail: ['Доступний кадровий резерв (Available Talent Pool)', 'Статус резерву «Кадровий резерв», працює зараз і ще не на цільовій посаді', 'Випускники зі статусом у програмі «Кадровий резерв» і ті, кому адмін поставив цей статус вручну. Потенційні (ІПР, Сертифіковані, додані вручну) і понижені сюди не входять.'],
  ihr: ['Внутрішній потенціал (Internal Hire Rate)', '(Внутрішні призначення + Leader Hub) / Усі призначення на посаду', 'Частка посад, закритих власними співробітниками. Leader Hub — випускники програми (LH БЕК для Товарознавця, LH 1.0 для Заступника, LH 2.0 для Директора), призначені після старту свого потоку.'],
  lhs: ['Частка Leader Hub (Internal Successor Rate)', 'Призначення випускників Leader Hub / Усі призначення на посаду', 'Яку частку призначень закрили випускники програми.'],
  sk_n: ['Учасників', 'Хто склав хоча б один тест або здав хоча б одне домашнє завдання', 'Записані до потоку, які навчання не почали, не рахуються.'],
  sk_ok: ['Завершили успішно', 'Успішні / Усі учасники', 'За статусом із файлу відділу навчання. Критерій програми: 40+ балів за ДЗ і середній тест від 85% (2025) чи 80% (2026). Хто звільнився під час навчання, рахується як неуспішний.'],
  sk_t: ['Складені тести', 'Складали тести / Учасники × 7 модулів', 'Рахуємо кожен тест із результатом понад 0%.'],
  sk_dz: ['Виконані ДЗ', 'Здані домашні завдання / Учасники × 7 модулів', 'Рахуємо кожне ДЗ з оцінкою понад 0 балів.'],
  sk_ta: ['Середній тест', 'Сума результатів тестів / 7', 'Пропущений тест рахується як 0%.'],
  sk_da: ['Бали ДЗ', 'Сума оцінок за 7 домашніх завдань', 'Максимум 70, для успішного завершення потрібно 40+.'],
  apps: ['Заявок', 'Кількість заявок на участь у програмі', 'За файлом відділу навчання; «—» – списку заявок за цей потік немає. За магазином не рахується.'],
  csat: ['CSAT навчання', 'Сума оцінок / Кількість відповідей', 'Анкета після програми: «наскільки сподобалось навчання», від 1 до 5. Регіон – з анкети.'],
  p1: ['Пройшли 1 етап', 'Учасники − «Не пройшов навчання»', 'У потоці 2024 — за колонкою «Статус 1 етап» (без відмов і мобілізації на 1 етапі).'],
  potsince: ['У потенційних з', 'ІПР / Сертифікований — від дати завершення потоку; додані вручну — від дати додавання або останнього «✓ Залишити»', 'Понад рік — ⚠️ біля прізвища: треба вирішити, чи людина досі потенційна.'],
  turnover: ['Покриття вакансій HiPo', '(Кадровий резерв + потенційні на посаду) / Вакансії на цій посаді на рік (середнє за останні 2 роки, як у «Потребі на рік»)', 'HiPo — кадровий резерв і потенційні, які працюють зараз; потенційні — автоматично (ІПР, Сертифіковані) і додані вручну. Вакансія відкривається, коли Директор, Заступник чи Товарознавець звільняється, переходить на нижчу посаду (зокрема після тимчасового переведення), на вищу або йде з магазинів в офіс чи регіон (історія магазинів обривається; причину видно з «Історії працівника (компанія)»). Переведення на ту саму посаду в інший магазин не рахується. Регіон — магазину, де відкрилась вакансія. 100% — людей у резерві вистачить на всі вакансії за рік. Це не плинність у розумінні BI (там лише звільнення).'],
  nograd: ['Призначені без успішного завершення', 'Учасники зі статусом «Не сертифікований», «Не пройшов навчання», «Відмова» тощо, призначені на цільову посаду після старту потоку / Усі такі учасники', 'Не входять у конверсію й частку Leader Hub — це призначення повз резерв. Варто розібратися з регіоном, чому так.'],
  speed: ['Швидкість виходу на посаду (Time to Appointment)', 'Медіана днів від старту потоку до першого призначення на цільову посаду — серед призначених протягом 12 місяців від старту', 'Цільова посада: LH БЕК — Товарознавець або вище, LH 1.0 — Заступник або вище, LH 2.0 — Директор (за «Історією працівника»). Пізніші призначення в медіану не входять — так старі потоки не «пливуть» і їх можна порівнювати з новими.'],
  speed6: ['Призначені протягом 6 місяців (Appointed within 6 months)', 'Випускники, призначені на цільову посаду протягом 6 місяців від старту потоку / Усі випускники', 'Не рахуються ті, хто був на цільовій посаді ще до старту. Для потоку, який стартував менше ніж 6 місяців тому, показник ще не остаточний (позначено *).'],
  donor: ['Донор призначень', 'Внутрішні призначення на посаду вище, згруповані за магазином і регіоном до призначення', 'Магазин і регіон, де людина працювала безпосередньо перед призначенням. ⭐ — топ-3 за кількістю призначень.'],
};
const metTip = (k) => () => { const m = MET[k]; return [el('b', { text: m[0] }), el('div', { class: 'tip-f', text: m[1] }), el('div', { text: m[2] })]; };
// the reserve status «Потенційний» (a stored value) is shown in full
const stLabel = (s) => (s === 'Потенційний' ? 'Потенційний кадровий резерв' : s);
const statusTip = (dict, s, extra) => () => [el('b', { text: stLabel(s) }), el('div', { text: dict[s] ? dict[s].d : '' }), extra ? el('div', { class: 'tip-f', text: extra }) : null];
const pill = (dict, s, extra) => el('span', { class: 'pill ' + (dict[s] ? dict[s].cls : 'st-nc'), text: stLabel(s), tip: statusTip(dict, s, extra) });

// ---------- hover card
const tipBox = () => $('#tip');
let tipTarget = null;
document.addEventListener('mouseover', (e) => {
  let n = e.target; while (n && n !== document && !n._tip) n = n.parentNode;
  if (!n || n === document) { if (tipTarget) { tipBox().hidden = true; tipTarget = null; } return; }
  if (n === tipTarget) return;
  tipTarget = n; const t = tipBox(); const c = n._tip(); t.replaceChildren(...[].concat(c).filter(Boolean)); t.hidden = false;
});
document.addEventListener('mousemove', (e) => {
  if (!tipTarget) return; const t = tipBox();
  const w = t.offsetWidth, h = t.offsetHeight; let x = e.clientX + 14, y = e.clientY + 16;
  if (x + w > innerWidth - 8) x = Math.max(8, e.clientX - w - 14); if (y + h > innerHeight - 8) y = Math.max(8, e.clientY - h - 12);
  t.style.left = x + 'px'; t.style.top = y + 'px';
});
const namesList = (names, max = 18) => { const u = [...new Set(names)]; return el('div', { class: 'tip-names' }, u.slice(0, max).map((n) => el('div', { text: n })), u.length > max ? el('div', { class: 'muted', text: `… ще ${u.length - max}` }) : null); };

// ---------- table: header sort only
// sort state survives re-renders (e.g. after a status change) — keyed by the table's columns
const SORTS = new Map();
// people tables: post and store in small print under the name, not as columns
function foldPlace(cols) {
  const by = (k) => cols.find((c) => c.key === k), nm = by('name'), pos = by('pos'), store = by('store');
  if (!nm || !pos || !store) return cols;
  const name = Object.assign({}, nm, { cell: (r) => {
    const v = nm.cell ? nm.cell(r) : nm.text(r), sub = [pos.text(r), store.text(r)].filter((x) => x && x !== '—').join(' · ');
    return el('div', { class: 'p-name' }, v, sub ? el('div', { class: 'p-sub', text: sub }) : null);
  } });
  return cols.filter((c) => c !== pos && c !== store).map((c) => (c === nm ? name : c));
}
function makeTable(container, cols, rows, opts = {}) {
  cols = foldPlace(cols);
  const sk = cols.map((c) => c.key).join('|');
  const st = container._ts || (container._ts = SORTS.get(sk) || { sort: opts.sort || null, dir: opts.dir || 1 });
  SORTS.set(sk, st);
  container.replaceChildren();
  const head = el('tr');
  cols.forEach((c) => {
    const lab = el('span', { text: c.label, class: c.tip ? 'has-tip' : null, tip: c.tip ? metTip(c.tip) : null });
    const th = el('th', { class: 'sortable' + (st.sort === c.key ? ' sorted' : '') + (c.num ? ' num' : ''), 'aria-sort': st.sort === c.key ? (st.dir > 0 ? 'ascending' : 'descending') : null },
      lab, st.sort === c.key ? el('span', { class: 'arr', text: st.dir > 0 ? ' ▲' : ' ▼' }) : el('span', { class: 'arr idle', text: ' ⇅' }));
    th.addEventListener('click', () => { if (st.sort === c.key) st.dir = -st.dir; else { st.sort = c.key; st.dir = c.num ? -1 : 1; } makeTable(container, cols, rows, opts); });
    head.append(th);
  });
  let rs = rows;
  if (st.sort) {
    const c = cols.find((x) => x.key === st.sort);
    if (c) rs = rows.slice().sort((a, b) => {
      const va = c.sortv ? c.sortv(a) : c.text(a), vb = c.sortv ? c.sortv(b) : c.text(b);
      const ea = va == null || va === '', eb = vb == null || vb === '';
      if (ea && eb) return 0; if (ea) return 1; if (eb) return -1;
      return (typeof va === 'number' && typeof vb === 'number' ? va - vb : cmpUk(va, vb)) * st.dir;
    });
  }
  const tb = el('tbody');
  (opts.page ? pageSlice(opts.page, rs) : rs).forEach((r) => { // opts.page: 10 a page, the key of the site's pager
    const tr = el('tr', { class: [opts.onRow ? 'row-clickable' : '', opts.rowCls ? opts.rowCls(r) || '' : ''].join(' ').trim() || null });
    cols.forEach((c) => { const td = el('td', { class: [c.num ? 'num' : '', c.wrap ? 'wrap' : ''].join(' ').trim() || null }); const v = c.cell ? c.cell(r) : c.text(r); td.append(v == null ? '' : v); tr.append(td); });
    if (opts.onRow) tr.addEventListener('click', () => opts.onRow(r));
    tb.append(tr);
  });
  let foot = null;
  if (opts.total && rs.length > 1) { const t = opts.total(rs); foot = el('tfoot', {}, el('tr', {}, cols.map((c) => el('td', { class: c.num ? 'num' : null }, t[c.key] ?? '')))); }
  if (!rs.length) tb.append(el('tr', {}, el('td', { colspan: cols.length, class: 'empty', text: 'Немає даних за вибраними фільтрами' })));
  container.append( // no «Рядків: N» — not useful here
    el('div', { class: 'table-scroll' + (opts.tall ? ' tall' : '') }, el('table', { class: 'data-table' + (opts.cls ? ' ' + opts.cls : '') }, el('thead', {}, head), tb, foot)));
  if (opts.page) {
    const pager = el('div'); pager.innerHTML = paginationBarHtml(opts.page, rs.length);
    wirePagination(pager, opts.page, () => makeTable(container, cols, rows, opts));
    container.append(pager);
  }
}
const T = (key, label, text, extra = {}) => Object.assign({ key, label, text: (r) => { const v = text(r); return v == null ? '' : String(v); } }, extra);

// ---------- small UI pieces
function tile(value, label, sub, cls, tipKey) {
  return el('div', { class: 'kpi-tile' }, el('div', { class: 'kpi-value ' + (cls || ''), text: value }),
    el('div', { class: 'kpi-label' + (tipKey ? ' has-tip' : ''), text: label, tip: tipKey ? metTip(tipKey) : null }), sub ? el('div', { class: 'kpi-sub', text: sub }) : null);
}
const rateCls = (v) => v == null ? '' : v >= 0.8 ? 'v-good' : v >= 0.6 ? 'v-yellow' : 'v-red';
const cellCls = (v) => v == null ? 'c-none' : v >= 0.8 ? 'c-good' : v >= 0.6 ? 'c-yellow' : 'c-red';
const rateCell = (v) => el('span', { class: 'cell ' + cellCls(v), text: fmtPct(v) });
// a filter in the site's one format: small uppercase label above a rounded field
const ff = (label, control, cls) => el('div', { class: 'filter-field' + (cls ? ' ' + cls : '') }, el('label', { text: label }), control);
const seg = (opts, cur, set) => el('div', { class: 'tabs small', role: 'group' }, opts.map(([v, l]) => el('button', { class: 'tab-btn' + (cur === v ? ' active' : ''), 'aria-pressed': String(cur === v), text: l, onclick: () => { set(v); render(); } })));
const legend = (dict, keys) => el('div', { class: 'legend' }, keys.map((k) => el('span', { tip: statusTip(dict, k) }, el('i', { style: `background:${dict[k].c}` }), stLabel(k))));
// «Кадровий резерв» and HiPo blocks: no description under the title (the title's tooltip explains)
const NO_HINT = new Set(['turnover', 'available', 'internal', 'bench', 'donors', 'pot-list', 'pot-regions', 'gone']);
const card = (id, title, hint, ...kids) => el('div', { class: 'card', id }, el('h3', {}, ...[].concat(title)), hint && !NO_HINT.has(id) ? el('p', { class: 'field-hint', text: hint }) : null, ...kids);
// the same, collapsed until opened; stays open across re-renders (state[openKey])
const foldCard = (id, openKey, title, hint, ...kids) => {
  const det = el('details', { class: 'card', id }, el('summary', {}, ...[].concat(title)), hint && !NO_HINT.has(id) ? el('p', { class: 'field-hint', text: hint }) : null, ...kids);
  if (state[openKey]) det.open = true;
  det.addEventListener('toggle', () => { state[openKey] = det.open; });
  return det;
};

// horizontal stacked bars: rows [{label, segs:{key:[names]} }]
function stackBars(rows, dict, keys, opts = {}) {
  const totals = rows.map((r) => keys.reduce((a, k) => a + (r.segs[k] || []).length, 0));
  const max = opts.max || Math.max(1, ...totals);
  const box = el('div', { class: 'hbars' });
  rows.forEach((r, i) => {
    const tot = totals[i];
    const track = el('div', { class: 'hb-track' });
    keys.forEach((k) => {
      const arr = r.segs[k] || []; if (!arr.length) return;
      const w = arr.length / max * 100;
      track.append(el('div', { class: 'hb-seg', style: `width:${w}%;background:${dict[k].c};color:${['#111', C.graph, C.blue, C.violet, C.red, C.mob, C.mid].includes(dict[k].c) ? '#fff' : '#484848'}`,
        tip: () => [el('b', { text: `${r.label} · ${k}: ${arr.length}` }), opts.noNames || !arr.some(Boolean) ? null : namesList(arr.filter(Boolean))] }, w >= 4 ? String(arr.length) : ''));
    });
    box.append(el('div', { class: 'hb-row' + (r.sub ? ' hb-sub' : '') }, el('div', { class: 'hb-label', text: r.label }), track, el('div', { class: 'hb-tot', text: tot ? String(tot) : '—' })));
  });
  if (!rows.length) box.append(el('div', { class: 'empty', text: 'Немає даних за вибраними фільтрами' }));
  return box;
}
// line chart over streams, 0–100%: one line per series, value labels at the points
function lineChart(cats, series) {
  const W = 560, H = 260, L = 44, R = 70, T = 14, B = 34;
  const x = (i) => (cats.length === 1 ? (L + W - R) / 2 : L + i * ((W - L - R) / (cats.length - 1)));
  const y = (v) => T + (1 - v) * (H - T - B);
  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, width: '100%', class: 'line-chart', role: 'img' });
  [0, 0.5, 1].forEach((g) => {
    svg.append(svgEl('line', { x1: L, x2: W - R + 30, y1: y(g), y2: y(g), stroke: 'var(--color-border)' }));
    const t = svgEl('text', { x: L - 8, y: y(g) + 4, 'text-anchor': 'end', class: 'lc-axis' }); t.textContent = `${g * 100}%`; svg.append(t);
  });
  cats.forEach((c, i) => {
    svg.append(svgEl('line', { x1: x(i), x2: x(i), y1: T, y2: H - B, stroke: 'var(--color-border)', 'stroke-dasharray': '2 3' }));
    const t = svgEl('text', { x: x(i), y: H - B + 20, 'text-anchor': 'middle', class: 'lc-cat' }); t.textContent = c; svg.append(t);
  });
  series.forEach((s) => {
    const pts = s.vals.map((v, i) => (v == null ? null : [x(i), y(v)])).filter(Boolean);
    if (pts.length > 1) svg.append(svgEl('path', { d: pts.map((p, j) => `${j ? 'L' : 'M'}${p[0]},${p[1]}`).join(' '), fill: 'none', stroke: s.c, 'stroke-width': 2.5 }));
  });
  // per stream: the value labels sorted top-down and spread at least 14px apart
  cats.forEach((cat, i) => {
    const items = series.map((s) => ({ s, v: s.vals[i] })).filter((it) => it.v != null).map((it) => Object.assign(it, { py: y(it.v), ly: y(it.v) + 4 }))
      .sort((a, b) => a.ly - b.ly);
    items.forEach((it, j) => { if (j && it.ly < items[j - 1].ly + 14) it.ly = items[j - 1].ly + 14; });
    const over = items.length ? items[items.length - 1].ly - (H - B - 2) : 0;
    if (over > 0) items.forEach((it) => { it.ly -= over; });
    items.forEach(({ s, v, py, ly }) => {
      svg.append(svgEl('circle', { cx: x(i), cy: py, r: 5, fill: s.c, tip: () => [el('b', { text: `${cat} · ${s.label}` }), el('div', { text: fmtPct(v) })] }));
      const t = svgEl('text', { x: x(i) + 9, y: ly, class: 'lc-val', fill: s.c }); t.textContent = fmtPct(v); svg.append(t);
    });
  });
  return el('div', { class: 'line-chart-wrap' }, svg);
}

function donut(parts, center, sub) {
  const tot = parts.reduce((a, p) => a + p.n, 0), R = 86, r = 54, cx = 90, cy = 90;
  const svg = svgEl('svg', { viewBox: '0 0 180 180', width: '100%', role: 'img', 'aria-label': center });
  let a0 = -Math.PI / 2;
  parts.forEach((p) => {
    if (!p.n) return;
    const a1 = a0 + p.n / tot * Math.PI * 2 - (p.n === tot ? 0.0001 : 0);
    const large = a1 - a0 > Math.PI ? 1 : 0;
    const pt = (rad, a) => `${cx + rad * Math.cos(a)} ${cy + rad * Math.sin(a)}`;
    const d = `M ${pt(R, a0)} A ${R} ${R} 0 ${large} 1 ${pt(R, a1)} L ${pt(r, a1)} A ${r} ${r} 0 ${large} 0 ${pt(r, a0)} Z`;
    svg.append(svgEl('path', { d, fill: p.c, stroke: '#fff', 'stroke-width': 2, tip: () => [el('b', { text: `${p.k}: ${p.n} (${fmtPct(p.n / tot)})` }), p.names ? namesList(p.names) : null] }));
    const mid = (a0 + a1) / 2;
    if (p.n / tot >= 0.07) { const t = svgEl('text', { x: cx + (R + r) / 2 * Math.cos(mid), y: cy + (R + r) / 2 * Math.sin(mid) + 4, 'text-anchor': 'middle', class: 'dn-lbl', fill: p.ink || '#fff' }); t.textContent = fmtPct(p.n / tot).replace(',0%', '%'); svg.append(t); }
    a0 = a1;
  });
  const t1 = svgEl('text', { x: cx, y: cy + (sub && sub.includes(' ') ? -2 : 4), 'text-anchor': 'middle', class: 'dn-c' }); t1.textContent = center; svg.append(t1);
  if (sub) sub.split(' ').forEach((w, i) => { const t2 = svgEl('text', { x: cx, y: cy + 17 + i * 11, 'text-anchor': 'middle', class: 'dn-s' }); t2.textContent = w; svg.append(t2); });
  return el('div', { class: 'donut' }, svg);
}

// ---------- domain helpers
const person = (pid) => PEOPLE[pid];
const tgtRank = (prog) => (prog === 'TZ' ? 2 : prog === 'LH1' ? 3 : prog === 'LH3' ? 5 : 4);
// reserve status of a person: computed from the employee history + the
// status in their LAST programme (latest stream; LH 2.0 before LH 1.0 in the
// same year) — can be overridden by hand (admins, «Статус вручну» on HiPo), except
// dismissal / appointment (history wins)
const RKEY = (pid, prog) => `${pid}|${prog}`;
const HISTORY_WINS = new Set(['Звільнення', 'Призначення Товарознавець', 'Призначення Заступник', 'Призначення Директор']);
const AUTO_POTENTIAL = new Set(['Сертифікований', 'ІПР']);
const lastFirst = (a, b) => b.year - a.year || tgtRank(b.prog) - tgtRank(a.prog);
function autoReserve(pid, prog, last) {
  const p = person(pid);
  if (p.work === null) return 'Немає в історії';
  if (!p.work) return 'Звільнення';
  const rk = p.cur_rank || 0;
  if (rk >= tgtRank(prog)) return rk >= 4 ? 'Призначення Директор' : rk >= 3 ? 'Призначення Заступник' : 'Призначення Товарознавець';
  if (p.demoted) return 'Пониження';
  // not ready yet (LH 2.0 interview ahead / development plan): potential reserve
  // until the programme status becomes «Кадровий резерв»
  if (last && AUTO_POTENTIAL.has(last.status)) return 'Потенційний';
  if (last && last.grad) return 'Кадровий резерв';
  if (last && last.status === 'Навчається') return 'Навчається';
  return 'Не в резерві';
}
let RES = null; // pid -> entry
function resEntries() {
  if (RES) return RES;
  RES = new Map();
  D.parts.filter(IN_RESERVE).forEach((x) => { if (!RES.has(x.pid)) RES.set(x.pid, { pid: x.pid, rows: [] }); RES.get(x.pid).rows.push(x); });
  // marked by hand outside the programmes (latest mark wins)
  Object.entries(D.rstatus || {}).sort((a, b) => a[1].at.localeCompare(b[1].at)).forEach(([k]) => {
    const [pid, prog] = k.split('|');
    if (PEOPLE[pid] && (!RES.has(pid) || !RES.get(pid).rows.length)) RES.set(pid, { pid, rows: [], prog });
  });
  RES.forEach((e) => {
    e.rows.sort(lastFirst);
    e.last = e.rows[0] || null;
    if (e.last) e.prog = e.last.prog;
    e.key = RKEY(e.pid, e.prog);
    e.auto = autoReserve(e.pid, e.prog, e.last);
    e.manual = (D.rstatus || {})[e.key] || null;
    e.locked = HISTORY_WINS.has(e.auto);
    // a potential marked by hand moves on by itself: into a stream («Навчається»)
    // or into the reserve (programme status «Кадровий резерв»)
    const promoted = e.manual && e.manual.status === 'Потенційний' && (e.auto === 'Кадровий резерв' || e.auto === 'Навчається');
    e.final = e.manual && !e.locked && !promoted ? e.manual.status : e.auto;
  });
  return RES;
}
// how long someone has been a potential: since the end of the stream that made
// them one (ІПР / Сертифікований), or since the manual mark / last confirmation
function potSince(e) {
  if (e.final !== 'Потенційний') return null;
  if (e.manual && e.manual.status === 'Потенційний') return e.manual.at.slice(0, 10);
  return e.last ? END[e.last.prog + e.last.year] || `${e.last.year}-12-31` : null;
}
const POT_STALE_DAYS = 365;
const potStale = (e) => { const d = potSince(e); return !!d && daysBetween(d, D.today) > POT_STALE_DAYS; };
// ⚠️ after the name instead of a yellow row
const STALE_TEXT = 'Понад 12 місяців у потенційних (після завершення програми або від відмітки) і досі не призначений на посаду вище';
const staleMark = (e) => (potStale(e) ? el('span', { class: 'stale-ico', text: ' ⚠️', title: STALE_TEXT }) : null);
// status counts only for the person's last programme row (no double counting
// across programmes / streams)
function resStatus(x) {
  const e = resEntries().get(x.pid);
  if (!e) return undefined;
  if (!x.extra && e.last && (x.prog !== e.last.prog || x.year !== e.last.year)) {
    const h = autoReserve(x.pid, x.prog, x); // an earlier programme: only what the history says
    return HISTORY_WINS.has(h) ? h : 'Інша програма';
  }
  return e.final;
}
function outcome(x) { return resStatus(x); }
function availKind(x) { // 'КР' | null — available reserve toward the programme target
  return person(x.pid).work && resStatus(x) === 'Кадровий резерв' ? 'КР' : null;
}
const grads = () => D.parts.filter((x) => x.grad && IN_RESERVE(x));
const curReg = (x) => { const p = person(x.pid); return p.work ? p.cur_reg : x.reg; };
const curStore = (x) => { const p = person(x.pid); return p.work ? p.cur_store : x.store; };
const qOk = (name) => !state.q || name.toLowerCase().includes(state.q.toLowerCase());

function personTip(x) {
  return () => {
    const p = person(x.pid); const all = D.parts.filter((y) => y.pid === x.pid);
    // старт → зараз as a small table: post / store / region (the status is in the row already)
    const now = (v) => (p.work ? v || '—' : p.work === false ? 'не працює' : 'невідомо');
    const line = (label, from, to) => [el('span', { class: 'muted', text: label }), el('span', { text: `${from || '—'} → ${to}` })];
    return [el('b', { text: p.name }),
      p.work === null ? el('div', { class: 'muted', text: 'Немає в «Історії працівника»' }) : null,
      ...all.map((y) => el('div', { class: 'tip-prog' }, el('span', { text: `${PROG[y.prog]} · ${y.year}: ${y.status}` }),
        y.test != null || y.dz ? el('div', { class: 'tip-f', text: [y.test != null ? `Тест: ${fmtPct(y.test / 100)}` : '', y.dz ? `ДЗ: ${y.dz}` : ''].filter(Boolean).join(' · ') }) : null)),
      el('div', { class: 'tip-grid' },
        ...line('Посада', x.pos_in, now(p.cur_pos)), ...line('Магазин', x.store, now(p.cur_store)), ...line('Регіон', x.reg, now(p.cur_reg))),
      el('div', { class: 'muted', text: 'Натисніть, щоб відкрити історію' })];
  };
}
const nameCell = (x) => el('span', { class: 'link', text: person(x.pid).name, tip: personTip(x) });

// ---------- person card
const tabsOf = (p) => (p.tabs ? p.tabs.join(' → ') : p.tab || '—'); // a rehired person has several

function fmtTenure(days) { // «2 р. 4 міс.», «5 міс.», «менше місяця»
  const months = Math.floor(days / 30.44); const y = Math.floor(months / 12); const m = months % 12;
  if (!y && !m) return 'менше місяця';
  return [y ? `${y} р.` : '', m ? `${m} міс.` : ''].filter(Boolean).join(' ');
}

function openPerson(pid) {
  const p = PEOPLE[pid]; if (!p) return;
  const parts = D.parts.filter((x) => x.pid === pid).sort((a, b) => a.year - b.year);
  const ev = [];
  if (p.company) ev.push({ d: p.company.d, icon: '🏢', t: p.company.mobilized ? 'Мобілізований' : p.company.work ? `${p.company.pos}${p.company.place ? `, ${p.company.place}` : ''}` : 'Звільнення', s: 'За «Історією працівника (компанія)»' });
  // each employment: hire and dismissal; a rehire comes with a new tab number
  const many = (p.periods || []).length > 1;
  (p.periods || []).forEach((q, i) => {
    ev.push({ d: q.hire, icon: '🟢', t: i ? 'Повторний прийом' : 'Дата прийому',
      s: many ? [`Таб. ${q.tab}`, q.pos_in, q.store_in].filter(Boolean).join(' · ') + (i ? ' · за збігом ПІБ' : '') : '' });
    if (q.fired) ev.push({ d: q.fired, icon: '🔴', t: 'Дата звільнення', s: [q.pos, q.store].filter(Boolean).join(', ') });
  });
  (p.ev || []).forEach((e) => {
    if (e.mv === 'up') ev.push({ d: e.d, icon: '⬆️', t: `${e.frm} → ${e.to}`, s: [e.store_fr, e.store_to].filter(Boolean).join(' → ') });
    else if (e.mv === 'down') ev.push({ d: e.d, icon: '⬇️', t: `Пониження: ${e.frm} → ${e.to}`, s: [e.store_fr, e.store_to].filter(Boolean).join(' → ') });
    else if (e.mv === 'ext') ev.push({ d: e.d, icon: '🔁', t: `Прийом на посаду ${e.to}`, s: e.store_to || '' });
  });
  parts.forEach((x) => ev.push({ d: END[x.prog + x.year] || `${x.year}-12-31`, icon: '🎓', prog: true, t: `${PROG_FULL[x.prog]} · потік ${x.year}: ${x.status}`,
    // only what there is: no «Тест: — · ДЗ: —» for programmes without tests
    s: [x.test != null ? `Тест: ${fmtPct(x.test / 100)}` : '', x.dz ? `ДЗ: ${x.dz}` : '',
      x.pos_in || x.store ? `старт: ${[x.pos_in, x.store].filter(Boolean).join(', ')}` : ''].filter(Boolean).join(' · ') }));
  if (p.work && p.demoted) ev.push({ d: '9999', icon: '⬇️', t: `Зараз: ${p.cur_pos} — нижче за отриману раніше посаду`, s: '' });
  ev.sort((a, b) => a.d.localeCompare(b.d));
  const root = $('#modal-root');
  const close = () => { root.replaceChildren(); document.removeEventListener('keydown', esc); };
  const esc = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', esc);
  const modal = el('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': p.name },
    el('button', { class: 'modal-close', 'aria-label': 'Закрити', text: '✕', onclick: close }),
    el('h2', { text: '👤 ' + p.name }),
    el('p', { class: 'modal-subtitle', text: `Таб. ${tabsOf(p)} · ` + (p.work === null ? 'немає в «Історії працівника»' : p.work ? `${p.cur_pos}, ${p.cur_store} (${p.cur_reg || '—'})` : `остання посада: ${p.last_pos || '—'}, ${p.last_store || '—'}`) + (p.matchedBy === 'name' ? ' · знайдено за ПІБ' : p.matchedBy === 'name~' ? ' · знайдено за схожим ПІБ' : '') }),
    el('div', { class: 'chips' }, p.company ? (p.company.work ? el('span', { class: 'pill st-kr', text: '✅ Працює', title: `За історією компанії з ${fmtDate(p.company.d)}` })
      : p.company.mobilized ? el('span', { class: 'pill st-nc', text: '🪖 Мобілізований', title: `За історією компанії з ${fmtDate(p.company.d)}` })
        : el('span', { class: 'pill st-dis', text: '❌ Не працює', title: `За історією компанії з ${fmtDate(p.company.d)}` }))
      : p.work === null ? el('span', { class: 'pill st-nc', text: '❔ Немає в історії' }) : p.work ? el('span', { class: 'pill st-kr', text: '✅ Працює' }) : el('span', { class: 'pill st-dis', text: '❌ Не працює' }),
      p.tenure_days ? el('span', { class: 'pill st-nc', title: p.spells > 1 ? `Сума ${p.spells} періодів роботи в компанії` : 'Від дати прийому' + (p.work ? ' до сьогодні' : ' до звільнення'),
        text: `⏳ Стаж у компанії: ${fmtTenure(p.tenure_days)}` + (p.spells > 1 ? ` (${p.spells} періоди)` : '') }) : null),
    el('h3', { class: 'mt', text: '🗂 Історія' }),
    el('ol', { class: 'timeline' }, ev.map((e) => el('li', {}, el('span', { class: 'tl-ico', text: e.icon }),
      el('div', {}, el('div', { class: 'tl-date', text: e.prog ? 'Програма розвитку · завершення ' + fmtDate(e.d) : e.d === '9999' ? 'Зараз' : fmtDate(e.d) }), el('div', { class: 'tl-text', text: e.t }), e.s ? el('div', { class: 'tl-sub', text: e.s }) : null)))));
  root.replaceChildren(el('div', { class: 'modal-backdrop', onclick: (e) => { if (e.target === e.currentTarget) close(); } }, modal));
  modal.querySelector('.modal-close').focus();
}

// ================= TAB: Кадровий резерв =================
function reserveBase() { // graduate rows with derived fields, filtered by everything except status/work toggle
  const rows = grads().filter((x) => x.prog !== 'LH2' || ['Сертифікований', 'Кадровий резерв', 'Призначення'].includes(x.status));
  const have = new Set(rows.map((x) => x.pid));
  // set to «Кадровий резерв» by hand, not a graduate: counts in the reserve, not in conversion / retention
  resEntries().forEach((e) => {
    if (have.has(e.pid) || e.final !== 'Кадровий резерв') return;
    const p = person(e.pid), x = e.last;
    rows.push(Object.assign({ pid: e.pid, prog: e.prog, year: null, reg: p.cur_reg, store: p.cur_store, pos_in: p.cur_pos, status: '—', grad: false, appointed: false }, x || {}, { extra: true }));
  });
  return rows.map((x) => Object.assign({}, x, { o: outcome(x), av: availKind(x), fReg: curReg(x), fStore: curStore(x) }))
    .filter((x) => (!state.year || String(x.year) === state.year) && (!state.prog || x.prog === state.prog) && (!state.reg || x.fReg === state.reg) && (!state.store || x.fStore === state.store) && (!state.pos || x.pos_in === state.pos) && qOk(person(x.pid).name));
}
function renderReserve(root) {
  const base = reserveBase();
  const avail = (prog) => base.filter((x) => x.prog === prog && x.av);
  const a0 = avail('TZ'), a1 = avail('LH1'), a2 = avail('LH2');
  const AV_BY = { 'Товарознавець': a0, 'Заступник': a1, 'Директор': a2 };
  // one column per post: need on top, what is available below; then conversion / retention
  const fc = forecastRows(base);
  const NEED = { 'Товарознавець': 'товарознавцях', 'Заступник': 'заступниках', 'Директор': 'директорах' };
  // one white card per post: the post on top, then «Доступно зараз» (vacancies per year
  // are in «Покриття вакансій HiPo» below)
  const DOT = { 'Товарознавець': '🟠', 'Заступник': '🟢', 'Директор': '🟣' };
  const val = (v, label, tipKey, fn, badge, cls) => el(fn ? 'button' : 'div', { type: fn ? 'button' : null, class: 'rt-cell' + (fn ? ' rt-click' : ''), onclick: fn || null },
    el('div', { class: 'rt-val ' + (cls || (Number(v) === 0 ? 'v-red' : '')), text: String(v) }), // nobody — red
    el('div', { class: 'rt-lab' + (tipKey ? ' has-tip' : ''), text: label, tip: tipKey ? metTip(tipKey) : null }), badge || null);
  const resCard = (r) => {
    const grp = r.grp, p = potRows(GRP_PROG[grp]), a = AV_BY[grp];
    const avail = el('div', { class: 'rt-tile', title: 'Працюють зараз · натисніть на число, щоб побачити перелік' },
      el('div', { class: 'rt-head', text: '👥 Доступно зараз' }),
      el('div', { class: 'rt-vals two' },
        val(a.length, 'Кадровий резерв', 'avail', () => openAvailable(grp, a), goneBadge(GRP_PROG[grp], GRP_TO[grp], 'res')),
        val(p.length, 'Потенційні', null, () => openPotAvailable(p, grp), goneBadge(GRP_PROG[grp], GRP_TO[grp], 'pot'))));
    return el('div', { class: 'res-group' }, el('div', { class: 'res-group-title', text: `${DOT[grp]} ${grp}` }), avail);
  };
  root.append(el('div', { class: 'pot-groups' },
    ...['Директор', 'Заступник', 'Товарознавець'].map((g) => fc.find((r) => r.grp === g)).filter(Boolean).map(resCard)));

  // available reserve by region + internal appointments
  root.append(renderTurnover(base));
  const grid = el('div', { class: 'grid-2' });
  const aRows = AV_BY[state.resTo] || a1;
  const pRows = potRows(GRP_PROG[state.resTo] || 'LH1'); // potentials toward the same post
  const byReg = !state.reg;
  const where = (x) => (byReg ? x.fReg : x.fStore);
  const keys = uniqSorted(aRows.concat(pRows).map(where));
  const AV = { 'Кадровий резерв': { c: C.green }, 'Потенційні': { c: C.yellow, ink: '#484848' } };
  const avChart = stackBars(keys.map((k) => ({ label: k, segs: {
    'Кадровий резерв': aRows.filter((x) => where(x) === k).map((x) => person(x.pid).name),
    'Потенційні': pRows.filter((x) => where(x) === k).map((x) => person(x.pid).name) } }))
    .sort((a, b) => (b.segs['Кадровий резерв'].length + b.segs['Потенційні'].length) - (a.segs['Кадровий резерв'].length + a.segs['Потенційні'].length)
      || b.segs['Кадровий резерв'].length - a.segs['Кадровий резерв'].length), AV, Object.keys(AV));
  grid.append(card('available', ['🧩 ', el('span', { class: 'has-tip', text: 'Доступний кадровий резерв', tip: metTip('avail') })],
    `Хто працює зараз і готовий до посади ${GRP_TO[state.resTo]} (${PROG[GRP_PROG[state.resTo]]}) — кадровий резерв і потенційні на цю посаду (ІПР, Сертифіковані та додані вручну). ${byReg ? 'По регіонах' : 'По магазинах регіону'}, за поточним місцем роботи. Наведіть на смугу, щоб побачити ПІБ.`,
    el('div', { class: 'seg-row' }, seg([['Директор', 'Директор'], ['Заступник', 'Заступник'], ['Товарознавець', 'Товарознавець']], state.resTo, (v) => state.resTo = v)),
    el('div', { class: 'legend' }, Object.keys(AV).map((k) => el('span', {}, el('i', { style: `background:${AV[k].c}` }), k))), avChart));
  grid.append(renderInternal());
  root.append(grid);
  root.append(renderInternalRegions());

  root.append(renderBench(base));
  root.append(...renderDonors());
}

// coverage table rows (region / store level): reserve + potentials vs vacancies on one post
const GRP_PROG = { 'Товарознавець': 'TZ', 'Заступник': 'LH1', 'Директор': 'LH2' };
const GRP_TO = { 'Товарознавець': 'Товарознавця', 'Заступник': 'Заступника', 'Директор': 'Директора' };
const GRP_OF_PROG = { TZ: 'Товарознавець', LH1: 'Заступник', LH2: 'Директор' };
// people marked «Потенційний» on a programme who work now (region / store filters apply)
function potRows(prog) {
  return [...resEntries().values()].filter((e) => e.prog === prog && e.final === 'Потенційний').map((e) => ({ e, p: person(e.pid) }))
    .filter(({ p }) => p.work && (!state.reg || p.cur_reg === state.reg) && (!state.store || p.cur_store === state.store))
    .map(({ e, p }) => ({ pid: e.pid, prog, pot: true, av: 'П', fReg: p.cur_reg, fStore: p.cur_store, last: e.last, note: e.manual ? e.manual.note : '' }));
}
function coverageRow(k, lv, people, grp) {
  const prog = GRP_PROG[grp];
  const a = people.filter((x) => x.prog === prog && x.av === 'КР').length, p = people.filter((x) => x.prog === prog && x.pot).length;
  return { k, a, p, o: perYear(lv.filter((l) => l.grp === grp).length) };
}
function coverageCols(label, grp) {
  return [
    T('k', label, (r) => r.k || '—'),
    T('a', 'Резерв', (r) => r.a, { num: true, sortv: (r) => r.a }),
    T('p', 'Потенційні', (r) => r.p, { num: true, sortv: (r) => r.p }),
    T('o', 'Вакансій на рік', (r) => fmtVac(r.o), { num: true, sortv: (r) => r.o }),
    T('c', 'Покриття', (r) => fmtPct(ratio(r.a + r.p, r.o)), { num: true, sortv: (r) => ratio(r.a + r.p, r.o), cell: (r) => rateCell(ratio(r.a + r.p, r.o)), tip: 'turnover' }),
  ].filter(Boolean);
}
// region -> its stores; store -> the people in the reserve / potentials there
function openRegionStores(reg, lv, people, grp) {
  const prog = GRP_PROG[grp];
  const mine = people.filter((x) => x.prog === prog);
  const stores = uniqSorted(D.stores.filter(([r]) => r === reg).map(([, st]) => st).concat(lv.filter((l) => l.grp === grp).map((l) => l.s), mine.map((x) => x.fStore)));
  const box = el('div');
  makeTable(box, coverageCols('Магазин', grp), stores.map((st) => coverageRow(st, lv.filter((l) => l.s === st), people.filter((x) => x.fStore === st), grp)),
    { sort: 'c', dir: 1, tall: true, onRow: (row) => openStoreReserve(reg, row.k, mine.filter((x) => x.fStore === row.k), lv.filter((l) => l.s === row.k && l.grp === grp), grp) });
  openModal(`📉 ${reg}: покриття вакансій ${grp === 'Товарознавець' ? 'Товарознавця' : grp === 'Заступник' ? 'Заступника' : 'Директора'} по магазинах`, 'Вакансії на рік — середнє за останні 2 роки, за магазином, де відкрилась вакансія; резерв і потенційні — за поточним магазином. Натисніть на магазин, щоб побачити людей.', box);
}
const AVL = { 'КР': 'Кадровий резерв', 'П': 'Потенційний' };
const progYear = (r) => (r.pot ? (r.last ? `${PROG[r.last.prog]} · ${r.last.year}` : 'поза програмою') : `${PROG[r.prog]} · ${r.year}`);
function openStoreReserve(reg, store, people, lv, grp) {
  const box = el('div');
  makeTable(box, [
    T('name', 'ПІБ', (r) => person(r.pid).name, { cell: (r) => el('span', { class: 'link', text: person(r.pid).name, tip: personTip(r) }) }),
    T('av', 'Тип', (r) => AVL[r.av], { cell: (r) => pill(OSTAT, AVL[r.av]), sortv: (r) => (r.av === 'КР' ? 0 : 1) }),
    T('prog', 'Програма · потік', progYear),
    T('pos', 'Посада зараз', (r) => person(r.pid).cur_pos || '—'),
  ], people, { onRow: (r) => openPerson(r.pid), sort: 'av', dir: 1 });
  openModal(`🏪 ${store} · на ${GRP_TO[grp]} ${people.length}`, `${reg}. Вакансій ${GRP_TO[grp]} на рік (середнє за 2 роки): ${fmtVac(perYear(lv.length))}. Натисніть на рядок, щоб відкрити історію.`, box);
}

// «Прогноз потреби в резерві»: yearly vacancies = average of the last two
// years (the tile shows it in full); INTERNAL_TARGET of them should be closed
// by internal appointments (agreed target); participants needed = internal
// appointments / the programme's participant -> target-post yield.
// Headcount is assumed flat.
const INTERNAL_TARGET = 0.8;
const clickTile = (t, onClick) => { t.style.cursor = 'pointer'; t.addEventListener('click', onClick); return t; };

function openModal(title, subtitle, ...kids) {
  const root = $('#modal-root');
  const close = () => { root.replaceChildren(); document.removeEventListener('keydown', esc); };
  const esc = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', esc);
  const modal = el('div', { class: 'modal lh-root', role: 'dialog', 'aria-modal': 'true', style: 'max-width:980px' },
    el('button', { class: 'modal-close', 'aria-label': 'Закрити', text: '✕', onclick: close }),
    el('h2', { text: title }), subtitle ? el('p', { class: 'modal-subtitle', text: subtitle }) : null, ...kids);
  root.replaceChildren(el('div', { class: 'modal-backdrop', onclick: (e) => { if (e.target === e.currentTarget) close(); } }, modal));
}

// list behind the «Доступний резерв» tiles; a name opens the person card
// a list table with its own region filter (when the page isn't filtered to one region)
function regionTable(cols, rows, opts) {
  const box = el('div');
  const draw = (reg) => { box.replaceChildren(); makeTable(box, cols, reg ? rows.filter((r) => r.fReg === reg) : rows, opts); };
  draw('');
  const regs = uniqSorted(rows.map((r) => r.fReg).filter(Boolean));
  if (state.reg || regs.length < 2) return [box];
  const sel = el('select', { 'aria-label': 'Регіон', onchange: (e) => draw(e.target.value) },
    el('option', { value: '', text: 'Усі регіони' }), regs.map((r) => el('option', { value: r, text: `${r} · ${rows.filter((x) => x.fReg === r).length}` })));
  return [el('div', { class: 'filters-inline' }, ff('Регіон', sel)), box];
}
function openAvailable(grp, rows) {
  const kids = regionTable([
    T('name', 'ПІБ', (r) => person(r.pid).name, { cell: (r) => el('span', { class: 'link', text: person(r.pid).name, tip: personTip(r) }) }),
    T('av', 'Резерв', (r) => AVL[r.av], { cell: (r) => pill(OSTAT, AVL[r.av]), sortv: (r) => (r.av === 'КР' ? 0 : 1) }),
    T('prog', 'Програма · потік', (r) => `${PROG[r.prog]} · ${r.year}`),
    T('pos', 'Посада зараз', (r) => person(r.pid).cur_pos || '—'),
    T('store', 'Магазин', (r) => r.fStore || ''),
    T('reg', 'Регіон', (r) => r.fReg || ''),
  ], rows, { onRow: (r) => openPerson(r.pid), sort: 'av', dir: 1, tall: true });
  openModal(`🧩 Доступний резерв на ${GRP_TO[grp]} · ${rows.length}`,
    `Випускники ${PROG[GRP_PROG[grp]]} зі статусом «Кадровий резерв», які працюють і ще не на посаді ${GRP_TO[grp]}${state.reg ? ` · регіон ${state.reg}` : ''}. Натисніть на рядок, щоб відкрити історію.`, ...kids);
}

function openPotAvailable(rows, grp = 'Товарознавець') {
  const kids = regionTable([
    T('name', 'ПІБ', (r) => person(r.pid).name, { cell: (r) => el('span', { class: 'link', text: person(r.pid).name, tip: personTip(r) }) }),
    T('pos', 'Посада зараз', (r) => person(r.pid).cur_pos || '—'),
    T('store', 'Магазин', (r) => r.fStore || ''),
    T('reg', 'Регіон', (r) => r.fReg || ''),
    T('note', 'Коментар', (r) => r.note || ''),
  ], rows, { onRow: (r) => openPerson(r.pid), sort: 'name', tall: true });
  openModal(`🌱 Потенційні на ${GRP_TO[grp]} · ${rows.length}`, `ІПР / Сертифіковані та відмічені вручну на вкладці «HiPo», які працюють зараз${state.reg ? ` · регіон ${state.reg}` : ''}. Натисніть на рядок, щоб відкрити історію.`, ...kids);
}

// «Швидкість виходу на посаду»: days from the stream start to the first
// appointment to the target post; bucket — when, relative to the stream end
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
const median = (a) => { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2); };
const SPEED = {
  'Під час навчання': { c: C.green }, 'До 3 міс після': { c: '#12b886' }, '3–6 міс': { c: C.yellow }, '6–12 міс': { c: C.orange }, 'Понад 12 міс': { c: C.red },
  'Ще не призначені': { c: C.grey }, 'Звільнились без призначення': { c: '#111' }, 'На посаді ще до старту': { c: C.mid }, 'Без дати в історії': { c: C.mob },
};
function speedRows(grads) {
  return grads.map((x) => {
    const st = START[x.prog + x.year] || `${x.year}-01-01`, end = END[x.prog + x.year] || `${x.year}-12-31`;
    const e = targetAppointment(x), p = person(x.pid);
    let bucket;
    if (e) { const d = daysBetween(end, e.d); bucket = d <= 0 ? 'Під час навчання' : d <= 91 ? 'До 3 міс після' : d <= 183 ? '3–6 міс' : d <= 365 ? '6–12 міс' : 'Понад 12 міс'; }
    else if (p.work && (p.cur_rank || 0) >= tgtRank(x.prog)) bucket = 'На посаді ще до старту';
    else if (p.work === false) bucket = 'Звільнились без призначення';
    else if (x.status === 'Призначення') bucket = 'Без дати в історії';
    else bucket = 'Ще не призначені';
    return Object.assign({}, x, { st, end, ap: e, days: e ? daysBetween(st, e.d) : null, bucket });
  });
}
const SPEED_WINDOW = 365, SPEED_SHARE = 183; // days from the stream start
const speedMedian = (rows) => median(rows.filter((r) => r.days != null && r.days <= SPEED_WINDOW).map((r) => r.days));
// share of graduates appointed within 6 months; open = some stream is younger than 6 months
function speedShare(rows) {
  const base = rows.filter((r) => r.bucket !== 'На посаді ще до старту');
  const n = base.filter((r) => r.days != null && r.days <= SPEED_SHARE).length;
  const open = base.some((r) => daysBetween(r.st, D.today) < SPEED_SHARE);
  return { v: base.length ? n / base.length : null, n, of: base.length, open };
}
const fmtShare = (sh) => (sh.v == null ? '—' : fmtPct(sh.v) + (sh.open ? '*' : ''));
function openSpeed(rows, title) {
  const keys = Object.keys(SPEED).filter((k) => rows.some((r) => r.bucket === k));
  const years = uniqSorted(rows.map((r) => `${PROG[r.prog]} · ${r.year}`));
  const bars = stackBars(years.map((y) => { const g = rows.filter((r) => `${PROG[r.prog]} · ${r.year}` === y); const segs = {}; keys.forEach((k) => segs[k] = g.filter((r) => r.bucket === k).map((r) => person(r.pid).name)); const md = speedMedian(g); return { label: `${y}${md != null ? ` · медіана ${md} дн.` : ''}`, segs }; }), SPEED, keys);
  const box = el('div');
  makeTable(box, [
    T('name', 'ПІБ', (r) => person(r.pid).name, { cell: (r) => el('span', { class: 'link', text: person(r.pid).name, tip: personTip(r) }) }),
    T('prog', 'Потік', (r) => `${PROG[r.prog]} · ${r.year}`),
    T('st', 'Старт потоку', (r) => fmtDate(r.st), { sortv: (r) => r.st }),
    T('ap', 'Призначення', (r) => (r.ap ? `${fmtDate(r.ap.d)} · ${r.ap.to}` : ''), { sortv: (r) => (r.ap ? r.ap.d : '') }),
    T('days', 'Днів від старту', (r) => r.days, { num: true, sortv: (r) => r.days }),
    T('bucket', 'Коли', (r) => r.bucket, { cell: (r) => el('span', { class: 'pill', style: `background:${SPEED[r.bucket].c};color:${[C.green, '#12b886', C.yellow, C.grey].includes(SPEED[r.bucket].c) ? '#484848' : '#fff'}`, text: r.bucket }), sortv: (r) => Object.keys(SPEED).indexOf(r.bucket) }),
    T('now', 'Зараз', (r) => { const p = person(r.pid); return p.work === null ? 'немає в історії' : p.work ? `${p.cur_pos} · ${p.cur_store}` : 'не працює'; }),
  ], rows, { onRow: (r) => openPerson(r.pid), sort: 'days', dir: 1, tall: true });
  const md = speedMedian(rows), n = rows.filter((r) => r.days != null && r.days <= SPEED_WINDOW).length, sh = speedShare(rows);
  openModal(`⏱ ${title} · медіана ${md != null ? md + ' дн.' : '—'} · за 6 міс ${fmtShare(sh)}`,
    `Медіана — по ${n} призначених протягом 12 міс від старту. Призначені протягом 6 міс: ${sh.n} з ${sh.of} випускників${sh.open ? ' (* потік ще не досяг 6 міс)' : ''}. «Коли» — відносно дати завершення потоку. Натисніть на рядок, щоб відкрити історію.`,
    el('div', { class: 'legend' }, keys.map((k) => el('span', {}, el('i', { style: `background:${SPEED[k].c}` }), k))), bars, box);
}

// first promotion to the programme's target post after the stream started
function targetAppointment(x) {
  const ev = (person(x.pid).ev || []).filter((e) => (e.mv === 'up' || e.mv === 'ext') && e.rank_to >= tgtRank(x.prog) && e.d >= (START[x.prog + x.year] || `${x.year}-01-01`));
  return ev[0] || null;
}
function openAppointed(rows) {
  const box = el('div');
  makeTable(box, [
    T('name', 'ПІБ', (r) => person(r.pid).name, { cell: (r) => el('span', { class: 'link', text: person(r.pid).name, tip: personTip(r) }) }),
    T('prog', 'Програма · потік', (r) => `${PROG[r.prog]} · ${r.year}`),
    T('d', 'Дата', (r) => { const e = targetAppointment(r); return e ? fmtDate(e.d) : ''; }, { sortv: (r) => (targetAppointment(r) || {}).d || '' }),
    T('from', 'Звідки', (r) => { const e = targetAppointment(r); return e ? [e.frm || 'прийом ззовні', e.store_fr].filter(Boolean).join(' · ') : `${r.pos_in || '—'} · ${r.store || '—'} (старт)`; }),
    T('to', 'Куди', (r) => { const e = targetAppointment(r); return e ? [e.to, e.store_to].filter(Boolean).join(' · ') : 'статус «Призначення» у програмі'; }),
    T('now', 'Зараз', (r) => { const p = person(r.pid); return p.work === null ? 'немає в історії' : p.work ? `${p.cur_pos} · ${p.cur_store}` : 'не працює'; }),
  ], rows, { onRow: (r) => openPerson(r.pid), sort: 'd', dir: -1, tall: true });
  openModal(`🚀 Призначені на цільову посаду · ${rows.length}`,
    `Випускники, які отримали цільову посаду (LH 1.0 — Заступник або вище, LH 2.0 — Директор) від старту свого потоку${state.reg ? ` · регіон ${state.reg}` : ''}. «Звідки / Куди» — перше таке призначення за «Історією працівника».`, box);
}
function openNoGrad(rows, target) {
  const box = el('div');
  makeTable(box, [
    T('name', 'ПІБ', (r) => person(r.pid).name, { cell: (r) => el('span', { class: 'link', text: person(r.pid).name, tip: personTip(r) }) }),
    T('prog', 'Потік', (r) => `${PROG[r.prog]} · ${r.year}`),
    T('status', 'Статус у програмі', (r) => r.status, { cell: (r) => pill(PSTAT, r.status), sortv: (r) => PSTAT_ORDER.indexOf(r.status) }),
    T('d', 'Призначення', (r) => fmtDate(targetAppointment(r).d), { sortv: (r) => targetAppointment(r).d }),
    T('to', 'Куди', (r) => { const e = targetAppointment(r); return [e.to, e.store_to].filter(Boolean).join(' · '); }),
    T('reg', 'Регіон', (r) => curReg(r) || ''),
    T('now', 'Зараз', (r) => { const p = person(r.pid); return p.work === null ? 'немає в історії' : p.work ? `${p.cur_pos} · ${p.cur_store}` : 'не працює'; }),
  ], rows, { onRow: (r) => openPerson(r.pid), sort: 'd', dir: -1, tall: true });
  openModal(`🔀 Призначені на посаду ${target} без успішного завершення · ${rows.length}`,
    'Учасники, які не завершили програму успішно, але отримали цільову посаду після старту потоку (за «Історією працівника»). У конверсію не входять. Натисніть на рядок, щоб відкрити історію.', box);
}
function openDismissed(rows) {
  const box = el('div');
  makeTable(box, [
    T('name', 'ПІБ', (r) => person(r.pid).name, { cell: (r) => el('span', { class: 'link', text: person(r.pid).name, tip: personTip(r) }) }),
    T('prog', 'Програма · потік', (r) => `${PROG[r.prog]} · ${r.year}`),
    T('status', 'Статус у програмі', (r) => r.status, { cell: (r) => pill(PSTAT, r.status) }),
    T('pos', 'Остання посада', (r) => person(r.pid).last_pos || '—'),
    T('store', 'Магазин', (r) => person(r.pid).last_store || ''),
    T('d', 'Звільнення', (r) => { const p = person(r.pid); return p.work === null ? 'немає в історії' : fmtDate(p.dismissed); }, { sortv: (r) => person(r.pid).dismissed || '' }),
  ], rows, { onRow: (r) => openPerson(r.pid), sort: 'd', dir: -1, tall: true });
  openModal(`🤝 Звільнені резервісти · ${rows.length}`,
    `Випускники Leader Hub, які зараз не працюють у компанії${state.reg ? ` · регіон ${state.reg}` : ''}. Натисніть на рядок, щоб відкрити історію.`, box);
}

function forecastRows(base) {
  const from = new Date(D.today); from.setFullYear(from.getFullYear() - 2);
  const since = from.toISOString().slice(0, 10);
  const inReg = (x) => (!state.reg || x.r === state.reg) && (!state.store || x.s === state.store);
  const rows = ['Товарознавець', 'Заступник', 'Директор'].map((grp) => {
    const prog = GRP_PROG[grp];
    const vac = D.leaves.filter((l) => l.grp === grp && ['Звільнення', 'Пониження', 'Підвищення', 'Перехід поза магазини'].includes(l.kind) && l.d >= since && inReg(l)).length / 2;
    const ap = D.aps.filter((a) => a.grp === grp && a.d >= since && inReg(a));
    const lh = ap.filter((a) => a.cat === 'LH').length;
    const factShare = ratio(lh, ap.length);
    const inner = ap.filter((a) => a.cat !== 'ЗП').length, innerShare = ratio(inner, ap.length);
    const share = INTERNAL_TARGET;
    const done = D.parts.filter((x) => x.prog === prog && x.status !== 'Навчається');
    const yieldRate = ratio(done.filter((x) => x.grad && x.appointed).length, done.length);
    const need = share != null ? vac * share : null;
    const reserve = base.filter((x) => x.prog === prog && x.av).length;
    const lastYear = Math.max(0, ...D.parts.filter((x) => x.prog === prog).map((x) => x.year));
    const lastStream = D.parts.filter((x) => x.prog === prog && x.year === lastYear).length;
    return { grp, prog, vac, ap: ap.length, lh, factShare, inner, innerShare, share, yieldRate, need, reserve, lastYear, lastStream,
      months: need ? reserve / (need / 12) : null, participants: need != null && yieldRate ? need / yieldRate : null };
  });
  return rows;
}

function openForecast(base, grp) {
  const rows = forecastRows(base).filter((r) => r.grp === grp);
  const box = el('div', { class: 'kpi-grid inner', style: 'grid-template-columns:minmax(0,1fr)' }, rows.map((r) => {
    const line = (label, value, sub) => el('div', { style: 'display:flex;justify-content:space-between;gap:10px;padding:5px 0;border-bottom:1px solid var(--color-border)' },
      el('span', { text: label }), el('span', { style: 'text-align:right' }, el('b', { text: value }), sub ? el('div', { class: 'kpi-sub', style: 'margin-top:0', text: sub }) : null));
    const nf = (v) => v == null ? '—' : String(Math.round(v * 10) / 10).replace('.', ',');
    return el('div', { class: 'kpi-tile' },
      el('div', { class: 'kpi-label', style: 'margin:0 0 8px;font-size:15px', text: `${r.grp} · ${PROG[r.prog]}` }),
      line('Потреба: вакансій на рік', nf(r.vac), 'прогноз — середнє за 2 роки'),
      line('Внутрішні призначення (факт)', fmtPct(r.innerShare), `${r.inner} з ${r.ap} призначень за 2 роки`),
      line('з них випускники Leader Hub', fmtPct(r.factShare), `${r.lh} з ${r.ap} призначень`),
      line('Ціль: внутрішні призначення', fmtPct(r.share), 'від вакансій на посаду'),
      line('Треба внутрішніх призначень на рік', nf(r.need), 'вакансії × ціль'),
      line('Доступний резерв зараз', String(r.reserve), r.months != null ? `вистачить ≈ на ${nf(r.months)} міс` : null),
      line('Віддача програми', fmtPct(r.yieldRate), 'учасник → цільова посада'),
      null);
  }));
  const root = $('#modal-root');
  const close = () => { root.replaceChildren(); document.removeEventListener('keydown', esc); };
  const esc = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', esc);
  const modal = el('div', { class: 'modal lh-root', role: 'dialog', 'aria-modal': 'true', style: 'max-width:560px' },
    el('button', { class: 'modal-close', 'aria-label': 'Закрити', text: '✕', onclick: close }),
    el('h2', { text: `📈 Потреба в ${grp === 'Товарознавець' ? 'товарознавцях' : grp === 'Заступник' ? 'заступниках' : 'директорах'} на рік` }),
    el('p', { class: 'modal-subtitle', text: `Вакансії — середнє за 2 роки (звільнення, пониження, підвищення), чисельність незмінна. Внутрішні призначення — усі, крім прийому ззовні (у т. ч. випускники Leader Hub); ціль — 80% вакансій закрити внутрішніми призначеннями. Віддача — частина учасників завершених потоків, яка отримала цільову посаду.${state.reg ? ' Вакансії й призначення — по обраному регіону, віддача — по всій мережі.' : ''}` }), box);
  root.replaceChildren(el('div', { class: 'modal-backdrop', onclick: (e) => { if (e.target === e.currentTarget) close(); } }, modal));
}


// «Покриття вакансій кадровим резервом»: available reserve toward a position
// vs. vacancies that opened on it over the last 12 months.
// vacancies per year, as in «Потреба на рік»: the last 2 years / 2
const VAC_YEARS = 2;
const perYear = (n) => n / VAC_YEARS;
const fmtVac = (v) => (Number.isInteger(v) ? String(v) : String(Math.round(v * 10) / 10).replace('.', ','));
function renderTurnover(base) {
  const from = new Date(D.today); from.setFullYear(from.getFullYear() - VAC_YEARS);
  const since = from.toISOString().slice(0, 10);
  // a vacancy opens on dismissal, demotion or promotion from the post
  const KINDS = { 'Звільнення': { c: '#111' }, 'Пониження': { c: C.red }, 'Підвищення': { c: C.blue }, 'Перехід поза магазини': { c: C.violet } };
  const lv = D.leaves.filter((l) => KINDS[l.kind] && l.d >= since && l.d <= D.today && (!state.reg || l.r === state.reg) && (!state.store || l.s === state.store));
  // available reserve (LH graduates) + people marked «Потенційний», by current store
  const people = base.filter((x) => x.av).concat(potRows('TZ'), potRows('LH1'), potRows('LH2'));
  // «1 людина / 2 людини / 5 людей», «на 1 вакансію / 2 вакансії / 5 вакансій»
  const plural = (n, f) => { const t = n % 100, u = n % 10; return f[t > 10 && t < 20 ? 2 : u === 1 ? 0 : u >= 2 && u <= 4 ? 1 : 2]; };
  const one = (grp) => {
    const prog = GRP_PROG[grp];
    const res = people.filter((x) => x.prog === prog && x.av === 'КР').length, pot = people.filter((x) => x.prog === prog && x.pot).length;
    const out = lv.filter((l) => l.grp === grp);
    const vac = perYear(out.length); // a year, on average
    const cov = ratio(res + pot, vac);
    const months = vac ? (res + pot) / (vac / 12) : null;
    const n = res + pot, vacR = Math.round(vac);
    // the reasons and the people — in a window on click
    const open = () => {
      const box = el('div');
      makeTable(box, [
        T('d', 'Дата', (l) => fmtDate(l.d), { sortv: (l) => l.d }),
        T('n', 'ПІБ', (l) => l.n || ''),
        T('kind', 'Причина', (l) => l.kind, { cell: (l) => el('span', {}, el('i', { class: 'dot', style: `background:${KINDS[l.kind].c}` }), ` ${l.kind}`) }),
        T('s', 'Магазин', (l) => l.s || ''),
        T('r', 'Регіон', (l) => l.r || ''),
      ], out, { sort: 'd', dir: -1, tall: true });
      const by = Object.keys(KINDS).map((k) => [k, out.filter((l) => l.kind === k).length]).filter(([, c]) => c);
      openModal(`📉 Покриття вакансій · ${grp} · ${out.length ? fmtPct(cov) : '—'}`,
        `Кадровий резерв ${res} + потенційні ${pot} на ${fmtVac(vac)} ${plural(vacR, ['вакансію', 'вакансії', 'вакансій'])} на рік — середнє за 2 роки (${out.length} з ${fmtDate(since)})`
          + (months != null ? `; резерву вистачить ≈ на ${String(Math.round(months * 10) / 10).replace('.', ',')} міс` : '')
          + (by.length ? `. ${by.map(([k, c]) => `${k}: ${c}`).join(' · ')}.` : '.'),
        box);
    };
    const fc1 = forecastRows(base).find((r) => r.grp === grp);
    const cell = (v, label, cls, fn, title) => el('div', { class: 'rt-cell' + (fn ? ' rt-click' : ''), title: title || null,
      onclick: fn ? (ev) => { ev.stopPropagation(); fn(); } : null },
    el('div', { class: 'rt-val ' + (cls || ''), text: v }), el('div', { class: 'rt-lab', text: label }));
    return el('div', { class: 'rt-tile cov-tile', role: 'button', tabindex: 0, title: 'Натисніть, щоб побачити вакансії і причини',
      onclick: open, onkeydown: (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); open(); } } },
      el('div', { class: 'rt-head cov-head', text: grp }),
      el('div', { class: 'rt-vals three' },
        // vacancies → HiPo → the share they cover
        cell(String(vacR), 'Вакансій на рік', '', () => openForecast(base, grp),
          fc1 ? `Ціль ${fmtPct(fc1.share).replace(',0%', '%')} з внутрішніх призначень · натисніть для розрахунку потреби` : null),
        cell(String(n), 'HiPo', n === 0 ? 'v-red' : ''),
        cell(out.length ? fmtPct(cov) : '—', 'Покриття', rateCls(cov))));
  };
  const grp = state.covTo;
  const glv = lv.filter((l) => l.grp === grp), gpeople = people.filter((x) => x.prog === GRP_PROG[grp]);
  const regs = uniqSorted(glv.map((l) => l.r).concat(gpeople.map((x) => x.fReg)));
  const box = el('div');
  makeTable(box, coverageCols('Регіон', grp), regs.map((r) => coverageRow(r, glv.filter((l) => l.r === r), gpeople.filter((x) => x.fReg === r), grp)),
    { sort: 'c', dir: 1, onRow: (row) => openRegionStores(row.k, glv.filter((l) => l.r === row.k), gpeople.filter((x) => x.fReg === row.k), grp) });
  const det = el('details', { class: 'lh-regions' }, el('summary', { text: 'По регіонах' }),
    el('div', { class: 'seg-row' }, seg([['Директор', 'Директор'], ['Заступник', 'Заступник'], ['Товарознавець', 'Товарознавець']], grp, (v) => { state.covTo = v; state.covOpen = true; })), box);
  if (state.covOpen) det.open = true;
  det.addEventListener('toggle', () => { state.covOpen = det.open; });
  return card('turnover', ['📉 ', el('span', { class: 'has-tip', text: 'Покриття вакансій HiPo', tip: metTip('turnover') })],
    'Скільки людей у кадровому резерві та потенційних припадає на одну вакансію Директора, Заступника чи Товарознавця за останні 12 місяців. Вакансія — звільнення, перехід на нижчу або на вищу посаду; регіон — магазину, де вона відкрилась. Наведіть на причину, щоб побачити ПІБ.',
    el('div', { class: 'kpi-grid inner k3' }, one('Директор'), one('Заступник'), one('Товарознавець')),
    det);
}

const apsYears = () => [...new Set(D.aps.map((a) => a.y))].sort();
function apsFiltered(grp, ignoreYear) {
  return D.aps.filter((a) => a.grp === grp && (ignoreYear || !state.year || String(a.y) === state.year) && (!state.reg || a.r === state.reg) && (!state.store || a.s === state.store));
}
const APC = { 'Внутрішнє призначення': { c: C.green }, 'Зовнішнє призначення': { c: C.orange }, 'Leader Hub': { c: C.grey } };
function renderInternal() {
  const grp = state.apTo, prog = PROG[GRP_PROG[grp]];
  const years = state.year ? [Number(state.year)] : apsYears();
  const wrap = el('div', { class: 'donuts' });
  years.forEach((y) => {
    const a = apsFiltered(grp, true).filter((x) => x.y === y);
    const n = { LH: a.filter((x) => x.cat === 'LH'), VP: a.filter((x) => x.cat === 'ВП').length, ZP: a.filter((x) => x.cat === 'ЗП').length };
    const ihr = ratio(n.LH.length + n.VP, a.length);
    wrap.append(el('div', { class: 'donut-col' }, el('div', { class: 'yr-chip', text: String(y) + (y === Number(D.today.slice(0, 4)) ? '*' : '') }),
      a.length ? donut([{ k: 'Внутрішнє призначення', n: n.VP, c: C.green }, { k: 'Зовнішнє призначення', n: n.ZP, c: C.orange }, { k: `Leader Hub (${prog})`, n: n.LH.length, c: C.grey, ink: '#484848', names: n.LH.map((x) => x.n) }], fmtPct(ihr), 'внутрішній потенціал') : el('div', { class: 'empty', text: 'Немає призначень' }),
      el('div', { class: 'kpi-sub center', text: `${a.length} призначень · LH ${fmtPct(ratio(n.LH.length, a.length))}` })));
  });
  return card('internal', ['🔄 ', el('span', { class: 'has-tip', text: 'Внутрішні призначення', tip: metTip('ihr') })],
    `Усі призначення на посаду ${grp === 'Заступник' ? 'Заступника (ТП + ІТ)' : GRP_TO[grp]}: внутрішні (не навчались у ${prog}), зовнішні та випускники ${prog}. *${D.today.slice(0, 4)} — по ${fmtDate(D.today)}. Регіон і магазин — місце призначення.`,
    el('div', { class: 'seg-row' }, seg([['Директор', 'Директор'], ['Заступник', 'Заступник'], ['Товарознавець', 'Товарознавець']], state.apTo, (v) => state.apTo = v)),
    el('div', { class: 'legend' }, Object.keys(APC).map((k) => el('span', { tip: k === 'Leader Hub' ? metTip('lhs') : null }, el('i', { style: `background:${APC[k].c}` }), k === 'Leader Hub' ? `Leader Hub (${prog})` : k))), wrap);
}
function renderInternalRegions() {
  const grp = state.apTo, a = apsFiltered(grp, false);
  const years = state.year ? [Number(state.year)] : apsYears();
  const regs = uniqSorted(a.map((x) => x.r));
  const rows = [];
  regs.forEach((r) => years.forEach((y) => { const g = a.filter((x) => x.r === r && x.y === y); if (!g.length && years.length > 1) { rows.push({ label: `${r} · ${y}`, segs: {} }); return; }
    rows.push({ label: years.length > 1 ? `${r} · ${y}` : r, segs: { 'Внутрішнє призначення': g.filter((x) => x.cat === 'ВП').map(() => ''), 'Зовнішнє призначення': g.filter((x) => x.cat === 'ЗП').map(() => ''), 'Leader Hub': g.filter((x) => x.cat === 'LH').map((x) => x.n) } }); }));
  const ch = stackBars(rows, APC, Object.keys(APC), {});
  const det = el('details', { class: 'card', id: 'internal-regions' }, el('summary', { text: '🗺 Внутрішні призначення першої лінії магазинів по роках' }),
    // same switch as «Внутрішні призначення» above (shared choice)
    el('div', { class: 'seg-row' }, seg([['Директор', 'Директор'], ['Заступник', 'Заступник'], ['Товарознавець', 'Товарознавець']], grp, (v) => { state.apTo = v; state.irOpen = true; })),
    el('div', { class: 'legend' }, Object.keys(APC).map((k) => el('span', {}, el('i', { style: `background:${APC[k].c}` }), k))), ch);
  if (state.irOpen) det.open = true;
  det.addEventListener('toggle', () => { state.irOpen = det.open; });
  return det;
}

const BENCH_KINDS = { '': 'Усі', 'КР': 'Кадровий резерв', 'П': 'Потенційні' };
function renderBench(base) {
  const by = new Map(D.stores.filter(([r, s]) => (!state.reg || r === state.reg) && (!state.store || s === state.store)).map(([r, s]) => [s, { reg: r, store: s, Товарознавець: [], Заступник: [], Директор: [] }]));
  // available reserve (КР) + potentials (ІПР / Сертифіковані / marked by hand), by current store
  const people = base.filter((x) => x.av).concat(potRows('TZ'), potRows('LH1'), potRows('LH2'));
  const kind = state.benchKind || '';
  people.forEach((x) => { if (kind && x.av !== kind) return; const b = by.get(person(x.pid).cur_store); if (!b) return; b[GRP_OF_PROG[x.prog]].push(x); });
  const rows = [...by.values()];
  const covered = rows.filter((b) => b.Товарознавець.length + b.Заступник.length + b.Директор.length > 0).length;
  const what = kind === 'П' ? 'потенційних' : kind === 'КР' ? 'кадрового резерву' : 'резерву';
  const cnt = (k) => (r) => {
    const g = r[k]; if (!g.length) return el('span', { class: 'flag-red', text: '🚩', tip: () => [el('b', { text: `${r.store}: немає ${what} на ${GRP_TO[k]}` })] });
    const kr = g.filter((x) => x.av === 'КР'), pt = g.filter((x) => x.av === 'П');
    return el('span', { class: 'num-tip', text: String(g.length), tip: () => [el('b', { text: `${r.store} · резерв на ${GRP_TO[k]}` }),
      kr.length ? el('div', { class: 'tip-f', text: `Кадровий резерв: ${kr.length}` }) : null, kr.length ? namesList(kr.map((x) => person(x.pid).name)) : null,
      pt.length ? el('div', { class: 'tip-f', text: `Потенційні: ${pt.length}` }) : null, pt.length ? namesList(pt.map((x) => person(x.pid).name)) : null,
    ] });
  };
  const box = el('div');
  const c = foldCard('bench', 'benchOpen', ['🏬 ', el('span', { class: 'has-tip', text: 'Покриття магазинів кадровим резервом', tip: metTip('bench') }), ` · ${covered} з ${rows.length} магазинів (${fmtPct(ratio(covered, rows.length))})`],
    'Скільки людей із кадрового резерву та потенційних працює в кожному магазині зараз. Наведіть на число, щоб побачити, хто це; 🚩 — у магазині нікого немає.',
    el('div', { class: 'seg-row' }, seg(Object.entries(BENCH_KINDS), kind, (v) => { state.benchKind = v; state.benchOpen = true; })), box);
  makeTable(box, [
    T('reg', 'Регіон', (r) => r.reg),
    T('store', 'Магазин', (r) => r.store),
    T('dir', 'Директор', (r) => r.Директор.length, { num: true, sortv: (r) => r.Директор.length, cell: cnt('Директор') }),
    T('dep', 'Заступник', (r) => r.Заступник.length, { num: true, sortv: (r) => r.Заступник.length, cell: cnt('Заступник') }),
    T('tz', 'Товарознавець', (r) => r.Товарознавець.length, { num: true, sortv: (r) => r.Товарознавець.length, cell: cnt('Товарознавець') }),
  ], rows, { sort: 'dep', dir: 1, tall: true });
  return c;
}

const donorState = { who: 'all', to: 'Директор', year: '' };
// «Донори»: where internal appointments to a post come from — regions and
// stores side by side, top 3 of each marked ⭐
function renderDonors() {
  const apps = D.apps.filter((a) => a.rf && (donorState.who === 'all' || a.g) && a.to === donorState.to && (!donorState.year || String(a.y) === donorState.year) && (!state.reg || a.rf === state.reg) && (!state.store || a.sf === state.store));
  const agg = (keyF) => {
    const m = new Map();
    apps.forEach((a) => { const k = keyF(a); const o = m.get(k) || { k, reg: a.rf, all: [], same: [], other: [], oreg: [] }; o.all.push(a);
      (a.stt === a.sf ? o.same : a.rt === a.rf ? o.other : o.oreg).push(a); m.set(k, o); });
    const rows = [...m.values()];
    // ⭐ top 3 by the number of appointments; a tie on the 3rd place isn't starred
    // (no arbitrary pick among equals), so it may be fewer than 3
    const n = rows.map((r) => r.all.length).sort((x, y) => y - x);
    const cut = n.length > 3 ? n[3] : 0;
    const flat = n.length > 1 && n[0] === n[n.length - 1]; // all equal — nothing stands out
    rows.forEach((r) => { r.top = !flat && r.all.length > cut && n.indexOf(r.all.length) < 3; });
    return rows;
  };
  const destTip = (title, arr, byStore) => () => {
    const m = new Map(); arr.forEach((a) => { const k = byStore ? `${a.stt || '—'} (${a.rt || '—'})` : (a.rt || '—'); m.set(k, (m.get(k) || 0) + 1); });
    return [el('b', { text: title }), el('div', { class: 'tip-names' }, [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 18).map(([k, v]) => el('div', { text: `${k} — ${v}` })))];
  };
  const numCell = (f, title, byStore) => (r) => { const arr = r[f]; return arr.length ? el('span', { class: 'num-tip', text: String(arr.length), tip: destTip(`${r.k} · ${title}`, arr, byStore) }) : el('span', { class: 'muted', text: '0' }); };
  const nameCell = (r) => (r.top ? el('span', { class: 'donor-top', text: `⭐ ${r.k}` }) : el('span', { text: r.k, title: r.reg && r.reg !== r.k ? r.reg : null }));
  const cols = (label, byStore) => [
    T('k', label, (r) => r.k, { cell: nameCell }),
    T('all', 'Призначень', (r) => r.all.length, { num: true, sortv: (r) => r.all.length, cell: numCell('all', 'куди призначені', byStore), tip: 'donor' }),
    T('same', 'Той самий магазин', (r) => r.same.length, { num: true, sortv: (r) => r.same.length, cell: numCell('same', 'у тому ж магазині', true) }),
    T('other', 'Інший магазин регіону', (r) => r.other.length, { num: true, sortv: (r) => r.other.length, cell: numCell('other', 'в інші магазини регіону', true) }),
    T('oreg', 'Інший регіон', (r) => r.oreg.length, { num: true, sortv: (r) => r.oreg.length, cell: numCell('oreg', 'в інші регіони', byStore) }),
    T('share', '% в інші регіони', (r) => fmtPct(ratio(r.oreg.length, r.all.length)), { num: true, sortv: (r) => ratio(r.oreg.length, r.all.length) })];
  const b1 = el('div'), b2 = el('div');
  makeTable(b1, cols('Регіон', false), agg((a) => a.rf), { sort: 'all', dir: -1, cls: 'donors', rowCls: (r) => (r.top ? 'row-top' : null) });
  makeTable(b2, cols('Магазин', true), agg((a) => a.sf), { sort: 'all', dir: -1, cls: 'donors', rowCls: (r) => (r.top ? 'row-top' : null) });
  const sub = (icon, text) => el('h4', { class: 'donor-sub' }, icon + ' ', text);
  return [card('donors', ['🔄 ', el('span', { class: 'has-tip', text: 'Донори', tip: metTip('donor') })], null,
    el('div', { class: 'seg-row' },
      seg([['Директор', 'Директор'], ['Заступник', 'Заступник'], ['Товарознавець', 'Товарознавець']], donorState.to, (v) => donorState.to = v),
      seg([['grad', '🎓 Випускники програм'], ['all', 'Усі внутрішні']], donorState.who, (v) => donorState.who = v),
      seg([['', 'Усі роки'], ...[...new Set(D.apps.map((a) => String(a.y)))].sort().map((y) => [y, y === D.today.slice(0, 4) ? `${y}*` : y])], donorState.year, (v) => donorState.year = v)),
    el('div', { class: 'grid-2 donors-grid' },
      el('div', {}, sub('🗺', `Регіони · ${apps.length} призначень${donorState.year ? ` за ${donorState.year}${donorState.year === D.today.slice(0, 4) ? ` (по ${fmtDate(D.today)})` : ''}` : ' з 2024 року'}`), b1),
      el('div', { class: 'donor-right' }, el('div', { class: 'donor-fill' }, sub('🏪', 'Магазини'), b2))))];
}

// ================= TABS: programs =================
// status in the programme, editable in place (see /api/lh-participants)
function statusEditCell(r) {
  if (HOOKS.readOnly) return pill(PSTAT, r.status); // HR: programme statuses are read-only
  const s = el('select', { class: 'lh-status st-sel ' + (PSTAT[r.status] ? PSTAT[r.status].cls : 'st-nc'), onclick: (e) => e.stopPropagation(),
    onchange: (e) => HOOKS.setStatus(r, e.target.value) },
  D.statuses.filter((x) => r.prog === 'LH2' || !(D.lh2OnlyStatuses || []).includes(x)).map((x) => { const o = el('option', { value: x, text: x }); if (x === r.status) o.selected = true; return o; }));
  if (!D.statuses.includes(r.status)) s.append(el('option', { value: r.status || '', text: r.status || '—', selected: true }));
  if (!r.statusFile) return s;
  // set automatically: the history shows the target post
  const ap = targetAppointment(r), p = person(r.pid);
  s.title = `Було «${r.statusFile}» — змінено автоматично за «Історією працівника»`;
  return el('span', { class: 'st-auto' }, s, el('span', { class: 'st-auto-mark', text: '🔄', tip: () => [el('b', { text: 'Статус змінено автоматично' }),
    el('div', { text: `У файлі / вручну: «${r.statusFile}»` }),
    el('div', { text: ap ? `За історією: ${ap.to} з ${fmtDate(ap.d)}` : `За історією зараз: ${p.cur_pos}` })] }));
}
function metrics(parts) {
  const n = parts.length, p1 = parts.filter((x) => x.passed1).length, g = parts.filter((x) => x.grad);
  const cnt = {}; PSTAT_ORDER.forEach((s) => cnt[s] = parts.filter((x) => x.status === s).length);
  const app = g.filter((x) => x.appointed).length, work = g.filter((x) => worksNow(person(x.pid))).length;
  return { n, p1, g: g.length, cnt, app, work, cert: ratio(g.length, p1), prog: ratio(g.length, n), conv: ratio(app, g.length), ret: ratio(work, g.length) };
}
function renderProgram(root, prog) {
  const isL1 = prog !== 'LH2', target = PROG_TARGET[prog]; // LH БЕК works like LH 1.0
  const all = D.parts.filter((x) => x.prog === prog);
  const base = all.filter((x) => (!state.year || String(x.year) === state.year) && (!state.reg || x.reg === state.reg) && (!state.store || x.store === state.store));
  // search / start position / status filter only the participants table at the bottom
  const parts = base.filter((x) => (!state.status || x.status === state.status) && (!state.pos || x.pos_in === state.pos) && qOk(person(x.pid).name));
  const m = metrics(base);
  const stKeys = PSTAT_ORDER.filter((s) => all.some((x) => x.status === s));
  // row 1: people and outcome; row 2: speed and appointments past the reserve
  const spr = speedRows(base.filter((x) => x.grad)), md = speedMedian(spr), sh = speedShare(spr);
  const inWin = spr.filter((r) => r.days != null && r.days <= SPEED_WINDOW), during = inWin.filter((r) => r.bucket === 'Під час навчання').length;
  const openSp = () => openSpeed(spr, `Швидкість виходу на посаду ${target}`);
  const ng = base.filter((x) => !x.grad && x.status !== 'Навчається'), hit = ng.filter((x) => targetAppointment(x));
  const ngSt = PSTAT_ORDER.filter((st) => hit.some((x) => x.status === st)).map((st) => `«${st}»`);
  const ngList = ngSt.length > 1 ? `${ngSt.slice(0, -1).join(', ')} чи ${ngSt[ngSt.length - 1]}` : ngSt[0] || '';
  root.append(el('div', { class: 'kpi-grid k4' },
    tile(String(m.n), '👥 Учасників', `пройшли відбір; 1 етап — ${m.p1}`),
    tile(String(m.g), '🎓 Завершили успішно', isL1 ? `КР ${m.cnt['Кадровий резерв']} · ІПР ${m.cnt['ІПР']} · Призн. ${m.cnt['Призначення']}` : `Серт. ${m.cnt['Сертифікований']} · КР ${m.cnt['Кадровий резерв']} · Призн. ${m.cnt['Призначення']}`),
    tile(fmtPct(m.conv), `🚀 Конверсія в ${target}`, `${m.app} з ${m.g}`, rateCls(m.conv), 'conv'),
    tile(fmtPct(m.ret), '🤝 Утримання випускників', `${m.work} з ${m.g}`, rateCls(m.ret), 'ret')));
  const fb = hasFeedback(prog) ? csatOf(prog, state.year, state.reg) : null;
  const shownYears = [...new Set(base.map((x) => x.year))];
  const fbYears = fb ? uniqSorted(fb.rows.map((o) => String(o.y))) : [];
  root.append(el('div', { class: 'kpi-grid ' + (fb ? 'k4' : 'k3') },
    clickTile(tile(md != null ? `${md} дн.` : '—', '⏱ Швидкість виходу на посаду',
      md != null ? `≈ ${String(Math.round(md / 30.4 * 10) / 10).replace('.', ',')} міс · медіана з ${inWin.length} призначень (≤ 12 міс від старту)${during ? ` · з них ${during} — під час навчання` : ''}` : 'ще немає призначень', null, 'speed'), openSp),
    clickTile(tile(fmtShare(sh), '⚡ Призначені за 6 місяців', `${sh.n} з ${sh.of} випускників${sh.open ? ' · * потік ще триває' : ''}`, rateCls(sh.v), 'speed6'), openSp),
    clickTile(tile(String(hit.length), '🔀 Призначення неуспішних', hit.length ? `отримали посаду ${target} зі статусом ${ngList} · натисніть для переліку` : `ніхто без успішного завершення не отримав посаду ${target}`, null, 'nograd'),
      () => openNoGrad(hit, target)),
    fb ? tile(state.store || fb.avg == null ? '—' : num2(fb.avg), '😊 CSAT навчання', state.store ? 'за магазином не рахується'
      : fb.n ? `з 5 · ${fb.n} відповідей · ${fbYears.join(', ')}` : 'опитування ще не було', null, 'csat') : null));

  // Leader Hub 3.0: selection → check-points → final status
  if ((D.funnel || []).some((f) => f.prog === prog)) root.append(renderFunnel(prog));

  // switch: programme outcome / status now (from the employee history)
  const now = state.stView === 'now';
  const dict = now ? ASTAT : PSTAT, stOf = now ? actualStatus : (x) => x.status;
  const stSwitch = () => el('div', { class: 'seg-row' }, seg([['prog', 'На момент завершення програми'], ['now', 'Зараз']], now ? 'now' : 'prog', (v) => state.stView = v));
  if (fb) root.append(renderPath(prog, base, dict, stOf, stSwitch(), shownYears));
  // donut + success by region
  const g1 = el('div', { class: 'grid-2' });
  const dParts = stKeys.map((s) => ({ k: s, n: base.filter((x) => x.status === s).length, c: PSTAT[s].c, ink: [C.yellow, C.grey, C.green].includes(PSTAT[s].c) ? '#484848' : '#fff', names: base.filter((x) => x.status === s).map((x) => person(x.pid).name) }));
  if (!fb) g1.append(card(prog + '-summary', '📊 Підсумки навчання | Статуси' + (state.year ? ` · потік ${state.year}` : ''), 'Розподіл учасників за фінальним статусом. Наведіть на сектор, щоб побачити ПІБ.',
    el('div', { class: 'donut-wrap' }, donut(dParts, String(m.n), 'учасників'), el('div', { class: 'legend col' }, stKeys.map((s) => el('span', { tip: statusTip(PSTAT, s) }, el('i', { style: `background:${PSTAT[s].c}` }), `${s} — ${m.cnt[s]}`))))));
  const regs = uniqSorted(base.map((x) => x.reg));
  const sr = regs.map((r) => Object.assign({ r }, metrics(base.filter((x) => x.reg === r))));
  const tot = metrics(base);
  const pair = (label, a, b, bold) => el('div', { class: 'pb-row' + (bold ? ' pb-total' : '') }, el('div', { class: 'hb-label', text: label }),
    el('div', { class: 'pb-bars' }, el('div', { class: 'pb-bar', style: `width:${(a || 0) * 100}%;background:var(--color-orange)`, tip: () => [el('b', { text: `${label}: успішність сертифікації ${fmtPct(a)}` })] }, el('span', { text: fmtPct(a) })),
      el('div', { class: 'pb-bar', style: `width:${(b || 0) * 100}%;background:var(--color-graphite-dark)`, tip: () => [el('b', { text: `${label}: успішність програми ${fmtPct(b)}` })] }, el('span', { text: fmtPct(b) }))));
  // whole programme on top (green box), then each region
  const overall = (label, v, color, tipKey) => el('div', { class: 'pb-row' }, el('div', { class: 'hb-label has-tip', text: label, tip: metTip(tipKey) }),
    el('div', { class: 'pb-bars' }, el('div', { class: 'pb-bar big', style: `width:${(v || 0) * 100}%;background:${color}`, tip: () => [el('b', { text: `Загалом: ${label.toLowerCase()} ${fmtPct(v)}` })] }, el('span', { text: fmtPct(v) }))));
  g1.append(card(prog + '-success', '🏆 Успішність по регіонах', 'Регіон — на момент старту програми.',
    el('div', { class: 'pb-overall' }, el('div', { class: 'pb-overall-title', text: 'Загалом по програмі' }),
      overall('Успішність сертифікації', tot.cert, 'var(--color-green)', 'cert'), overall('Успішність програми', tot.prog, C.violet, 'prog')),
    el('div', { class: 'legend' }, el('span', { class: 'has-tip', tip: metTip('cert') }, el('i', { style: 'background:var(--color-orange)' }), 'Успішність сертифікації'), el('span', { class: 'has-tip', tip: metTip('prog') }, el('i', { style: 'background:var(--color-graphite-dark)' }), 'Успішність програми')),
    el('div', { class: 'pbars' }, sr.sort((a, b) => (b.prog || 0) - (a.prog || 0)).map((r) => pair(r.r, r.cert, r.prog)))));
  root.append(g1);

  // statuses by region (beside the success where there is no donut)
  const aKeys = Object.keys(dict).filter((k) => parts.some((x) => stOf(x) === k));
  (fb ? g1 : root).append(card(prog + '-regions', '🗺 Статуси учасників по регіонах',
    now ? `Статус зараз, за «Історією працівника» на ${fmtDate(D.today)}: звільнені — «Звільнення», ті, хто на посаді ${target} чи вище — «Призначення», понижені після призначення — «Пониження»; решта — статус у програмі. Регіон — на момент старту. Наведіть на смугу, щоб побачити ПІБ.`
      : 'Регіон — на момент старту. Наведіть на смугу, щоб побачити ПІБ.',
    fb ? null : stSwitch(),
    legend(dict, aKeys), stackBars(regs.map((r) => { const g = parts.filter((x) => x.reg === r); const segs = {}; aKeys.forEach((s) => segs[s] = g.filter((x) => stOf(x) === s).map((x) => person(x.pid).name)); return { label: r, segs }; })
      .sort((a, b) => Object.values(b.segs).flat().length - Object.values(a.segs).flat().length), dict, aKeys)));

  // top stores + graduates outcome
  const g2 = el('div', { class: 'grid-2' });
  const okKeys = isL1 ? ['Кадровий резерв', 'ІПР', 'Призначення'] : ['Сертифікований', 'Кадровий резерв', 'Призначення'];
  const stores = uniqSorted(base.filter((x) => x.grad).map((x) => x.store));
  const sRows = stores.map((s) => { const g = base.filter((x) => x.store === s && x.grad); const segs = {}; okKeys.forEach((k) => segs[k] = g.filter((x) => x.status === k).map((x) => person(x.pid).name)); return { label: s, segs, n: g.length }; })
    .sort((a, b) => b.n - a.n || cmpUk(a.label, b.label)).slice(0, 12);
  g2.append(card(prog + '-stores', '⭐ Топ магазинів за випускниками', 'Магазини на момент старту, де найбільше учасників завершили програму успішно (до 12 магазинів).', legend(PSTAT, okKeys), stackBars(sRows, PSTAT, okKeys)));
  // «Потенційний» named as in the reserve table: «Потенційний (ІПР)»
  const potSt = PSTAT_ORDER.filter((st) => base.some((x) => x.grad && outcome(x) === 'Потенційний' && x.status === st));
  const POTL = `Потенційний (${potSt.join(' / ') || 'ІПР'})`;
  const ODICT = Object.fromEntries(OSTAT_ORDER.map((k) => [k === 'Потенційний' ? POTL : k, OSTAT[k]]));
  const gr = base.filter((x) => x.grad).map((x) => { const o = outcome(x); return Object.assign({}, x, { o: o === 'Потенційний' ? POTL : o }); });
  const oKeys = Object.keys(ODICT).filter((k) => gr.some((x) => x.o === k));
  const oRows = uniqSorted(gr.map((x) => x.reg)).map((r) => { const g = gr.filter((x) => x.reg === r); const segs = {}; oKeys.forEach((k) => segs[k] = g.filter((x) => x.o === k).map((x) => person(x.pid).name)); return { label: r, segs, n: g.length }; }).sort((a, b) => b.n - a.n);
  g2.append(card(prog + '-outcome', '🧭 Де випускники зараз', 'Поточний статус тих, хто завершив програму успішно, за регіоном старту.', legend(ODICT, oKeys), stackBars(oRows, ODICT, oKeys)));
  root.append(g2);

  // compact region table
  const rbox = el('div');
  root.append(card(prog + '-table', '📋 Показники по регіонах', 'Наведіть на назву показника, щоб побачити формулу.', rbox));
  makeTable(rbox, [
    T('r', 'Регіон', (r) => r.r),
    fb ? T('ap', 'Заявок', (r) => dash(r.ap), { num: true, sortv: (r) => r.ap, tip: 'apps' }) : null,
    T('n', 'Учасників', (r) => r.n, { num: true, sortv: (r) => r.n }),
    T('p1', 'Пройшли 1 етап', (r) => r.p1, { num: true, sortv: (r) => r.p1, tip: 'p1' }),
    T('g', 'Завершили успішно', (r) => r.g, { num: true, sortv: (r) => r.g }),
    T('cert', 'Успішність сертифікації', (r) => fmtPct(r.cert), { num: true, sortv: (r) => r.cert, cell: (r) => rateCell(r.cert), tip: 'cert' }),
    T('prog', 'Успішність програми', (r) => fmtPct(r.prog), { num: true, sortv: (r) => r.prog, cell: (r) => rateCell(r.prog), tip: 'prog' }),
    T('conv', 'Конверсія', (r) => fmtPct(r.conv), { num: true, sortv: (r) => r.conv, cell: (r) => rateCell(r.conv), tip: 'conv' }),
    T('ret', 'Утримання', (r) => fmtPct(r.ret), { num: true, sortv: (r) => r.ret, cell: (r) => rateCell(r.ret), tip: 'ret' }),
  ].filter(Boolean), sr.map((r) => Object.assign(r, { ap: state.store ? null : appsOf(prog, shownYears, r.r) })), { sort: 'prog', dir: -1, total: () => ({ r: 'Разом', ap: dash(state.store ? null : appsOf(prog, shownYears, state.reg)), n: tot.n, p1: tot.p1, g: tot.g, cert: fmtPct(tot.cert), prog: fmtPct(tot.prog), conv: fmtPct(tot.conv), ret: fmtPct(tot.ret) }) });
  // streams side by side: region / store filters apply, the year filter doesn't
  {
    const cb = all.filter((x) => (!state.reg || x.reg === state.reg) && (!state.store || x.store === state.store));
    const cr = [...new Set(cb.map((x) => x.year))].sort().map((y) => Object.assign({ y, ap: state.store ? null : appsOf(prog, [y], state.reg), cs: fb && !state.store ? csatOf(prog, y, state.reg).avg : null }, metrics(cb.filter((x) => x.year === y))));
    const cbox = el('div', { class: 'cohort-table' }); // stretched to the chart's height
    makeTable(cbox, [
      T('y', 'Потік', (r) => r.y), fb ? T('ap', 'Заявок', (r) => dash(r.ap), { num: true, sortv: (r) => r.ap, tip: 'apps' }) : null, T('n', 'Учасників', (r) => r.n, { num: true, sortv: (r) => r.n }), T('g', 'Успішно', (r) => r.g, { num: true, sortv: (r) => r.g }),
      T('cert', 'Сертифікація', (r) => fmtPct(r.cert), { num: true, sortv: (r) => r.cert, cell: (r) => rateCell(r.cert), tip: 'cert' }),
      T('prog', 'Програма', (r) => fmtPct(r.prog), { num: true, sortv: (r) => r.prog, cell: (r) => rateCell(r.prog), tip: 'prog' }),
      T('conv', 'Конверсія', (r) => fmtPct(r.conv), { num: true, sortv: (r) => r.conv, cell: (r) => rateCell(r.conv), tip: 'conv' }),
      T('ret', 'Утримання', (r) => fmtPct(r.ret), { num: true, sortv: (r) => r.ret, cell: (r) => rateCell(r.ret), tip: 'ret' }),
      fb ? T('cs', 'CSAT', (r) => (r.cs == null ? '—' : num2(r.cs)), { num: true, sortv: (r) => r.cs, tip: 'csat' }) : null,
    ].filter(Boolean), cr, { sort: 'y', dir: 1 });
    const SER = [['prog', 'Успішність програми', C.green], ['cert', 'Успішність сертифікації', C.violet], ['conv', 'Конверсія', C.yellow], ['ret', 'Утримання', C.blue]];
    // only when there is more than one stream to compare
    if (cr.length > 1) root.append(card(prog + '-cohorts', '📅 Порівняння потоків', 'Фільтри регіону й магазину діють; фільтр року — ні.',
      el('div', { class: 'cohort-grid' + (fb ? ' cohort-wide' : '') }, cbox, el('div', {}, lineChart(cr.map((r) => String(r.y)), SER.map(([k, label, c]) => ({ label, c, vals: cr.map((r) => r[k]) }))),
        el('div', { class: 'legend center' }, SER.map(([, label, c]) => el('span', {}, el('i', { style: `background:${c}` }), label)))))));
  }

  // participants
  // participants: own filters (on top of the bar above); status in the
  // programme and the comment — admins only
  const admin = !HOOKS.readOnly;
  const pf = partState;
  const rows0 = base.map((x) => Object.assign({}, x, { cur: partCurStatus(x), here: partWhere(x) }));
  const regsP = uniqSorted(rows0.map((x) => x.here.reg).filter(Boolean)), storesP = uniqSorted(rows0.filter((x) => !pf.reg || x.here.reg === pf.reg).map((x) => x.here.store).filter(Boolean));
  const yearsP = uniqSorted(rows0.map((x) => String(x.year))), pstP = PSTAT_ORDER.filter((st) => rows0.some((x) => x.status === st));
  const curP = uniqSorted(rows0.map((x) => x.cur));
  if (!regsP.includes(pf.reg)) pf.reg = ''; if (!storesP.includes(pf.store)) pf.store = ''; if (!yearsP.includes(pf.year)) pf.year = '';
  if (!pstP.includes(pf.pst)) pf.pst = ''; if (!curP.includes(pf.cur)) pf.cur = '';
  const worksP = (x) => worksNow(person(x.pid));
  const pRows0 = rows0.filter((x) => (!pf.reg || x.here.reg === pf.reg) && (!pf.store || x.here.store === pf.store) && (!pf.year || String(x.year) === pf.year)
    && (!pf.pst || x.status === pf.pst) && (!pf.cur || x.cur === pf.cur)
    && (!pf.q || person(x.pid).name.toLowerCase().includes(pf.q.toLowerCase()) || (person(x.pid).tabs || [person(x.pid).tab]).includes(pf.q.trim())));
  const nWork = pRows0.filter(worksP).length;
  const pRows = pf.work ? pRows0.filter((x) => worksP(x) === (pf.work === 'yes')) : pRows0;
  let qt;
  const pq = el('input', { type: 'search', class: 'search-input', id: 'pt-q', placeholder: 'ПІБ або таб. номер', value: pf.q,
    oninput: (ev) => { clearTimeout(qt); qt = setTimeout(() => { pf.q = ev.target.value.trim(); render(); const n = ROOT.querySelector('#pt-q'); if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }, 300); } });
  const psel = (label, k, all, items) => el('select', { 'aria-label': label, onchange: (ev) => { pf[k] = ev.target.value; if (k === 'reg') pf.store = ''; render(); } },
    el('option', { value: '', text: all }), items.map((v) => el('option', { value: v, text: v, selected: v === pf[k] || null })));
  const ptools = el('div', { class: 'filters-inline part-tools' },
    ff('ПІБ працівника', pq, 'wide'),
    ff('Регіон', psel('Регіон', 'reg', 'Усі регіони', regsP)), ff('Магазин', psel('Магазин', 'store', 'Усі магазини', storesP), 'wide'), ff('Рік (потік)', psel('Потік', 'year', 'Усі роки', yearsP)),
    ff('Статус у програмі', psel('Статус у програмі', 'pst', 'Усі статуси', pstP)), ff('Статус поточний', psel('Статус поточний', 'cur', 'Усі статуси', curP), 'wide'));
  const pbox = el('div');
  root.append(card(prog + '-people', '👥 Учасники ' + PROG_FULL[prog], null,
    el('div', { class: 'rs-hint' },
      el('p', { text: 'Посада, регіон і магазин — на момент оновлення дашборду (для звільнених — на момент звільнення); стартові — у підказці на ПІБ.' }),
      el('p', { text: `Наведіть на ПІБ, щоб побачити результати навчання та «старт → зараз»; натисніть — щоб відкрити історію.${admin ? ' Статус у програмі й коментар можна змінити, натиснувши на клітинку. Коментар тут — окремий, адмінський: його бачать лише адміністратори. Потоки й учасників — у ⚙️ Налаштуваннях угорі.' : ''}` })),
    ptools, el('div', { class: 'seg-row' }, seg([['', `Усі · ${pRows0.length}`], ['yes', `Працюють · ${nWork}`], ['no', `Звільнені · ${pRows0.length - nWork}`]], pf.work, (v) => pf.work = v)), pbox));
  makeTable(pbox, [
    T('name', 'ПІБ', (r) => person(r.pid).name, { cell: nameCell }),
    T('year', 'Потік', (r) => r.year, { num: true, sortv: (r) => r.year }),
    T('status', 'Статус у програмі', (r) => r.status, { cell: statusEditCell, sortv: (r) => PSTAT_ORDER.indexOf(r.status) }),
    T('cur', 'Статус поточний', (r) => r.cur, { cell: (r) => el('span', { class: 'pill ' + partCurCls(r), text: r.cur }), sortv: (r) => r.cur }),
    T('pos', 'Посада', (r) => r.here.pos || ''),
    T('reg', 'Регіон', (r) => r.here.reg || ''),
    T('store', 'Магазин', (r) => r.here.store || ''),
    // admin-only comment (separate from the reserve's shared one; see /api/admin-note)
    admin ? T('note', 'Коментар', (r) => (adminNote(r) || {}).note || '', { cell: (r) => { const n = adminNote(r); return editableNote(n ? n.note : '', n, (v) => HOOKS.setAdminNote(r, v)); }, wrap: true }) : null,
  ].filter(Boolean), pRows, { onRow: (r) => openPerson(r.pid), sort: 'status', dir: 1, tall: true, cls: 'rs-table' });
  // Leader Hub 3.0: the participants right after the stage funnel
  const fnCard = root.querySelector(`#${prog}-funnel`), peopleCard = root.querySelector(`#${prog}-people`);
  if (fnCard && peopleCard) fnCard.after(peopleCard);
  if (fb) renderFeedback(root, prog);
}

// ---------- Leader Hub 1.0 / 2.0: applications and CSAT (see lh_feedback.py)
const num2 = (v) => v.toFixed(2).replace('.', ',');
const dash = (v) => (v == null ? '—' : String(v));
const CSAT_C = { 5: 'var(--color-green)', 4: '#8fd97f', 3: 'var(--color-yellow)', 2: 'var(--color-orange)', 1: 'var(--color-red)' };
const hasFeedback = (prog) => ['apps', 'scores'].some((k) => ((D.feedback || {})[k] || []).some((o) => o.prog === prog));
function csatOf(prog, year, reg) {
  const rows = D.feedback.scores.filter((o) => o.prog === prog && (!year || String(o.y) === String(year)) && (!reg || o.reg === reg) && o.r != null);
  return { rows, n: rows.length, avg: rows.length ? rows.reduce((a, o) => a + o.r, 0) / rows.length : null };
}
// null when even one of the streams has no applications list
function appsOf(prog, years, reg) {
  const A = D.feedback ? D.feedback.apps.filter((a) => a.prog === prog) : [];
  if (!years.length || years.some((y) => !A.some((a) => a.y === y))) return null;
  return A.filter((a) => years.includes(a.y) && (!reg || a.reg === reg)).reduce((s, a) => s + a.n, 0);
}
// applications → participants → statuses, one bar
const DARK_SEG = new Set(['#111', C.graph, C.blue, C.violet, C.red, C.mob, C.mid, '#4a7dfc', '#9b2c2c']);
function renderPath(prog, base, dict, stOf, stSwitch, years) {
  const apps = state.store ? null : appsOf(prog, years, state.reg), n = base.length;
  const out = apps == null ? 0 : Math.max(0, apps - n);
  const segs = Object.keys(dict).map((k) => ({ k, c: dict[k].c, rows: base.filter((x) => stOf(x) === k) })).filter((x) => x.rows.length);
  const step = (v, label, sub) => el('div', { class: 'path-step' }, el('b', { text: v }), el('span', { text: label }), sub ? el('i', { text: sub }) : null);
  const okN = base.filter((x) => x.grad).length;
  const bar = el('div', { class: 'path-bar' },
    out ? el('div', { class: 'path-seg path-out', style: `flex:${out} 0 0`, tip: () => [el('b', { text: `Не потрапили до програми: ${out}` }), el('div', { class: 'muted', text: `${fmtPct(out / apps)} заявок` })] }, el('span', { text: String(out) })) : null,
    segs.map((x) => el('div', { class: 'path-seg', style: `flex:${x.rows.length} 0 0;background:${x.c};color:${DARK_SEG.has(x.c) ? '#fff' : '#484848'}`,
      tip: () => [el('b', { text: `${x.k}: ${x.rows.length} (${fmtPct(x.rows.length / n)} учасників)` }), namesList(x.rows.map((r) => person(r.pid).name))] },
    x.rows.length / (n + out) >= 0.035 ? el('span', { text: String(x.rows.length) }) : null)));
  const missing = years.filter((y) => appsOf(prog, [y]) == null);
  return card(prog + '-path', '🔻 Від заявки до результату' + (state.year ? ` · потік ${state.year}` : ''),
    'Скільки людей подали заявку, скільки потрапили до програми і чим для них закінчилось навчання. Наведіть на частину смуги, щоб побачити ПІБ.',
    stSwitch,
    el('div', { class: 'path-steps' }, step(dash(apps), 'подали заявку', apps == null && !state.store && missing.length ? `немає списку за ${missing.join(', ')}` : null),
      el('span', { class: 'path-arr', text: '→' }), step(String(n), 'учасників', apps ? `${fmtPct(n / apps)} від заявок` : null),
      el('span', { class: 'path-arr', text: '→' }), step(String(okN), 'завершили успішно', n ? `${fmtPct(okN / n)} учасників` : null)),
    bar,
    el('div', { class: 'legend' }, out ? el('span', {}, el('i', { class: 'path-out' }), `Не потрапили до програми — ${out}`) : null,
      segs.map((x) => el('span', { tip: statusTip(dict, x.k) }, el('i', { style: `background:${x.c}` }), `${x.k} — ${x.rows.length}`))));
}
const lhState = state;
const fbState = { kind: 'z', theme: -1, topicY: '' };
function renderFeedback(root, prog, state = lhState, words = { by: 'по регіонах', near: 'регіоном', off: 'Фільтри регіону й магазину тут не діють.', offCsat: 'Фільтр магазину тут не діє.' }) {
  const F = D.feedback, inP = (o) => o.prog === prog && (!state.year || String(o.y) === state.year);
  const cs = csatOf(prog, state.year, state.reg);
  if (!F.scores.some((o) => o.prog === prog)) return;
  const yearNote = state.year ? `потік ${state.year}` : `опитування ${uniqSorted(F.scores.filter((o) => o.prog === prog).map((o) => String(o.y))).join(', ')}`;
  const noReg = state.reg || state.store ? ` ${words.off}` : '';
  const none = () => el('div', { class: 'empty', text: 'Немає відповідей за вибраними фільтрами' });
  root.append(el('h3', { class: 'fb-title', text: '💬 Відгуки учасників' }));
  // scores by region + topics
  const keys = ['5 ★', '4 ★', '3 ★', '2 ★', '1 ★'], dict = Object.fromEntries(keys.map((k) => [k, { c: CSAT_C[k[0]] }]));
  const used = keys.filter((k) => cs.rows.some((o) => `${Math.round(o.r)} ★` === k));
  const rows = uniqSorted(cs.rows.map((o) => o.reg)).map((reg) => {
    const g = cs.rows.filter((o) => o.reg === reg), avg = g.reduce((a, o) => a + o.r, 0) / g.length;
    return { label: `${reg} · ${num2(avg)}`, avg, segs: Object.fromEntries(used.map((k) => [k, g.filter((o) => `${Math.round(o.r)} ★` === k).map(() => '')])) };
  }).sort((a, b) => b.avg - a.avg);
  const g = el('div', { class: 'grid-2' });
  g.append(card(prog + '-csat', `😊 CSAT ${words.by}`, `«Наскільки сподобалось навчання», 1–5: середня оцінка поруч із ${words.near}, праворуч – кількість відповідей. ${yearNote[0].toUpperCase()}${yearNote.slice(1)}.${state.store ? ` ${words.offCsat}` : ''}`,
    cs.n ? el('div', { class: 'legend' }, used.map((k) => el('span', {}, el('i', { style: `background:${dict[k].c}` }), `${k} — ${cs.rows.filter((o) => `${Math.round(o.r)} ★` === k).length}`))) : null,
    cs.n ? stackBars(rows, dict, used, { noNames: true }) : none()));
  const tAll = F.topics.filter(inP), tYears = uniqSorted(tAll.map((t) => String(t.y)));
  if (!tYears.includes(fbState.topicY)) fbState.topicY = tYears[tYears.length - 1] || '';
  const topics = tAll.filter((t) => String(t.y) === fbState.topicY).map((t) => Object.assign({ net: t.b - t.w }, t)).sort((a, b) => b.net - a.net || b.b - a.b);
  const mx = Math.max(1, ...topics.map((t) => Math.max(t.b, t.w)));
  const tbar = (v, cls, label, t) => el('div', { class: 'top-bar-line' }, el('i', { class: cls, style: `width:${v / mx * 85}%`, tip: () => [el('b', { text: t }), el('div', { text: `${label}: ${v}` })] }), el('span', { text: String(v) }));
  g.append(card(prog + '-topics', '🏅 Оцінка тем', `Скільки учасників назвали тему найцікавішою (зелений) і найменш цікавою (червоний); праворуч – різниця.${noReg}`,
    tYears.length > 1 ? el('div', { class: 'seg-row' }, seg(tYears.map((y) => [y, y]), fbState.topicY, (v) => fbState.topicY = v)) : null,
    topics.length ? el('div', { class: 'top-list' }, topics.map((t, i) => el('div', { class: 'top-row' }, el('span', { class: 'top-n', text: String(i + 1) }), el('span', { text: t.t }),
      el('div', {}, tbar(t.b, 'top-b', 'Найцікавіша', t.t), tbar(t.w, 'top-w', 'Найменш цікава', t.t)),
      el('b', { class: 'top-s ' + (t.net > 0 ? 'v-good' : t.net < 0 ? 'v-red' : ''), text: (t.net > 0 ? '+' : '') + t.net })))) : none()));
  root.append(g);
  // themes + comments (the text comes to administrators only)
  const Z = fbState.kind === 'z', names = Z ? F.zones : F.strong;
  const pool = F.comments.filter((c) => inP(c) && c.k === fbState.kind);
  const themes = names.map((k, i) => ({ k, i, n: pool.filter((c) => c.th.includes(i)).length })).filter((x) => x.n).sort((a, b) => b.n - a.n).slice(0, 10);
  if (!themes.some((x) => x.i === fbState.theme)) fbState.theme = -1;
  const texts = F.comments.some((c) => c.t != null), tmx = Math.max(1, ...themes.map((x) => x.n));
  const pick = (i) => { fbState.theme = fbState.theme === i ? -1 : i; render(); };
  const row = (x, j) => [el('span', { class: 'top-n', text: String(j + 1) }), el('span', { text: x.k }),
    el('span', { class: 'fb-bar' }, el('i', { style: `width:${x.n / tmx * 100}%;background:${Z ? C.orange : C.green}` })), el('b', { class: 'top-s', text: String(x.n) })];
  const top = card(prog + '-fb-top', `🔝 ТОП-10: ${Z ? 'зони розвитку' : 'сильні сторони'}`,
    `Скільки коментарів згадують тему; тему визначаємо за ключовими словами.${texts ? ' Натисніть на тему, щоб побачити її коментарі.' : ''}${noReg}`,
    el('div', { class: 'seg-row' }, seg([['z', 'Зони розвитку'], ['s', 'Сильні сторони']], fbState.kind, (v) => { fbState.kind = v; fbState.theme = -1; })),
    themes.length ? el('div', { class: 'top-list' }, themes.map((x, j) => (texts
      ? el('button', { type: 'button', class: 'top-row fb-th' + (x.i === fbState.theme ? ' on' : ''), 'aria-pressed': String(x.i === fbState.theme), onclick: () => pick(x.i) }, row(x, j))
      : el('div', { class: 'top-row' }, row(x, j))))) : none());
  if (!texts) { root.append(top); return; }
  const list = fbState.theme < 0 ? pool : pool.filter((c) => c.th.includes(fbState.theme));
  root.append(el('div', { class: 'grid-2' }, top, card(prog + '-fb-com', `💬 Коментарі · ${list.length}`, 'Без регіону й імені. Бачать лише адміністратори.',
    fbState.theme >= 0 ? el('div', { class: 'seg-row' }, el('button', { type: 'button', class: 'btn btn-secondary btn-sm', text: `✕ ${names[fbState.theme]}`, onclick: () => pick(fbState.theme) })) : null,
    list.length ? el('div', { class: 'fb-list' }, list.map((c) => el('div', { class: 'fb-item' }, el('span', { text: c.t }), el('span', { class: 'muted', text: String(c.y) })))) : none())));
}
const partState = { q: '', reg: '', store: '', year: '', pst: '', cur: '', work: '' };

// «Воронка етапів» (Leader Hub 3.0): everyone from the file → passed the selection
// → КТ 1 → КТ 2 → КТ 3 → finished successfully; a click shows the people
const STAGES = [['sel', 'Відбір'], ['kt1', 'КТ 1'], ['kt2', 'КТ 2'], ['kt3', 'КТ 3']];
const OK_FINAL = new Set(['Кадровий резерв', 'ІПР', 'Призначення', 'Сертифікований']);
function renderFunnel(prog) {
  const all = D.funnel.filter((f) => f.prog === prog && (!state.year || String(f.year) === state.year) && (!state.reg || f.reg === state.reg) && (!state.store || f.store === state.store));
  const steps = [{ label: 'Подали заявку', rows: all }]
    .concat(STAGES.map(([k, label]) => ({ label: `Пройшли ${label}`, rows: all.filter((f) => STAGES.slice(0, STAGES.findIndex(([x]) => x === k) + 1).every(([x]) => f.st[x] === 'pass')) })))
    .concat([{ label: 'Завершили успішно', rows: all.filter((f) => OK_FINAL.has(f.status)) }]);
  const top = steps[0].rows.length || 1;
  const stageCell = (v) => (v === 'pass' ? '✅' : v === 'fail' ? '❌' : '—');
  const open = (st) => {
    const box = el('div');
    makeTable(box, [
      T('name', 'Учасник', (f) => f.name), T('reg', 'Регіон', (f) => f.reg || ''), T('store', 'Магазин', (f) => f.store || ''),
      ...STAGES.map(([k, label]) => T(k, label, (f) => stageCell(f.st[k]))),
      T('status', 'Фінальний статус', (f) => f.status || '', { cell: (f) => (f.status ? pill(PSTAT, f.status) : '—') }),
    ], st.rows, { sort: 'name', dir: 1, tall: true });
    openModal(`🔻 ${PROG_FULL[prog]} · ${st.label} · ${st.rows.length}`, null, box);
  };
  const rows = steps.map((st, i) => {
    const n = st.rows.length, prev = i ? steps[i - 1].rows.length : n, lost = prev - n;
    return el('div', { class: 'fn-row', role: 'button', tabindex: 0, onclick: () => open(st), onkeydown: (ev) => { if (ev.key === 'Enter') open(st); } },
      el('div', { class: 'fn-label', text: st.label }),
      el('div', { class: 'fn-track' }, el('div', { class: 'fn-bar' + (i === steps.length - 1 ? ' fn-last' : ''), style: `width:${Math.max(n / top * 100, n ? 3 : 0)}%` }, el('span', { text: String(n) }))),
      el('div', { class: 'fn-pct', text: fmtPct(n / top) }),
      el('div', { class: 'fn-lost', text: i && lost > 0 ? `−${lost}` : '' }));
  });
  return card(prog + '-funnel', '🔻 Воронка етапів', 'Скільки учасників пройшли кожен етап; «−N» — скільки відсіялося на цьому кроці. Натисніть на рядок, щоб побачити людей.', el('div', { class: 'fn' }, rows));
}
// a participant's status now, in the reserve's words
function partCurStatus(x) {
  const o = resStatus(x), p = person(x.pid);
  if (o === 'Не в резерві') return p.work ? 'Працює без призначення' : 'Звільнення';
  if (o === 'Потенційний') return AUTO_POTENTIAL.has(x.status) ? `Потенційний (${x.status})` : 'Потенційний (вручну)';
  return o || '—';
}
function partCurCls(x) {
  const o = resStatus(x);
  return x.cur === 'Працює без призначення' ? 'st-nc' : ((OSTAT[o] || {}).cls || 'st-nc');
}
// where they are now (dismissed — where they started)
function partWhere(x) {
  const p = person(x.pid);
  // dismissed: where they worked when they left (the start place is in the hover)
  return p.work ? { pos: p.cur_pos, reg: p.cur_reg, store: p.cur_store }
    : { pos: p.last_pos || x.pos_in, reg: !p.last_store || p.last_store === x.store ? p.last_reg || x.reg : p.last_reg, store: p.last_store || x.store };
}
const adminNote = (x) => (D.adminNotes || {})[`${x.pid}|${x.prog}|${x.year}`];

// potentials who left the company within a month (by the employee history)
const GONE_DAYS = 31;
const wasPotential = (e) => (e.manual && e.manual.status === 'Потенційний') || (e.last && AUTO_POTENTIAL.has(e.last.status));
// in the reserve before leaving: a graduate with «Кадровий резерв» (or set so by hand)
const wasReserve = (e) => (e.manual ? e.manual.status === 'Кадровий резерв' : !!(e.last && e.last.grad && !AUTO_POTENTIAL.has(e.last.status)));
function dismissedPotentials(prog, kind = 'pot') {
  const was = kind === 'res' ? wasReserve : wasPotential;
  const since = new Date(D.today); since.setDate(since.getDate() - GONE_DAYS);
  const from = since.toISOString().slice(0, 10);
  return [...resEntries().values()].filter((e) => e.prog === prog && e.final === 'Звільнення' && !(e.last && e.last.appointed) && was(e)
    && (person(e.pid).dismissed || '') >= from && (!state.reg || person(e.pid).cur_reg === state.reg))
    .sort((a, b) => (person(b.pid).dismissed || '').localeCompare(person(a.pid).dismissed || ''));
}
// «−N» badge (unseen ones only); null when nothing new
function goneBadge(prog, to, kind) {
  const gone = dismissedPotentials(prog, kind), unseen = gone.filter((e) => !seenGone().has(goneKey(e)));
  return unseen.length ? el('span', { role: 'button', tabindex: 0, class: 'gone-badge', text: `−${unseen.length}`,
    title: `Звільнились за останній місяць: ${unseen.length} — натисніть, щоб переглянути`,
    onclick: (ev) => { ev.stopPropagation(); openGone(gone, to, kind); } }) : null;
}
// «seen» is remembered per viewer in this browser (a convenience, not data)
const goneKey = (e) => `${e.pid}|${e.prog}|${person(e.pid).dismissed}`;
const seenStore = () => `lh-gone-seen:${HOOKS.userKey || 'admin'}`;
function seenGone() {
  try { return new Set(JSON.parse(localStorage.getItem(seenStore()) || '[]')); } catch { return new Set(); }
}
function markGoneSeen(list) {
  try { const s = seenGone(); list.forEach((e) => s.add(goneKey(e))); localStorage.setItem(seenStore(), JSON.stringify([...s].slice(-500))); } catch { /* private mode */ }
}
function openGone(list, to, kind = 'pot') {
  const box = el('div');
  makeTable(box, [
    T('name', 'ПІБ', (e) => person(e.pid).name, { cell: (e) => el('span', { class: 'link', text: person(e.pid).name }) }),
    T('was', 'Ким був', (e) => (kind === 'res' ? (e.manual ? 'Кадровий резерв (вручну)' : 'Кадровий резерв')
      : e.manual && e.manual.status === 'Потенційний' ? 'Потенційний (вручну)' : `Потенційний (${e.last.status})`)),
    T('prog', 'Програма · потік', (e) => (e.last ? `${PROG[e.last.prog]} · ${e.last.year}` : 'поза програмою')),
    T('pos', 'Посада', (e) => person(e.pid).last_pos || ''),
    T('store', 'Магазин', (e) => person(e.pid).last_store || ''),
    T('reg', 'Регіон', (e) => person(e.pid).cur_reg || ''),
    T('d', 'Звільнився', (e) => fmtDate(person(e.pid).dismissed), { sortv: (e) => person(e.pid).dismissed }),
  ], list, { onRow: (e) => openPerson(e.pid), sort: 'd', dir: -1, rowCls: () => 'row-gone' });
  openModal(`🚪 Звільнились ${kind === 'res' ? 'з кадрового резерву' : 'потенційні'} на ${to} · ${list.length}`, `За останній місяць (з ${fmtDate(new Date(new Date(D.today).getTime() - GONE_DAYS * 864e5).toISOString().slice(0, 10))}), за «Історією працівника». Натисніть на рядок, щоб відкрити історію.`, box);
  markGoneSeen(list);
  render(); // the badge disappears for this viewer
}

// «Звільнені кадрові резервісти та потенційні»: who left the company while in
// the reserve or among the potentials — kept for good, with period / kind switches
const goneState = { kind: '', period: '12', to: '' };
function renderGoneBlock() {
  const from = (months) => { const d = new Date(D.today); d.setMonth(d.getMonth() - Number(months)); return d.toISOString().slice(0, 10); };
  // already appointed to the target post before leaving — not a reserve loss
  const all = [...resEntries().values()].filter((e) => e.final === 'Звільнення' && !(e.last && e.last.appointed) && (wasReserve(e) || wasPotential(e)))
    .map((e) => Object.assign(e, { kindNow: wasReserve(e) ? 'res' : 'pot', name: person(e.pid).name }))
    .filter((e) => !state.reg || person(e.pid).cur_reg === state.reg);
  const inScope = all.filter((e) => (!goneState.to || e.prog === goneState.to) && (!goneState.period || (person(e.pid).dismissed || '') >= from(goneState.period)));
  const shown = inScope.filter((e) => !goneState.kind || e.kindNow === goneState.kind);
  const was = (e) => (e.kindNow === 'res' ? (e.manual ? 'Кадровий резерв (вручну)' : 'Кадровий резерв')
    : e.manual && e.manual.status === 'Потенційний' ? 'Потенційний (вручну)' : `Потенційний (${e.last.status})`);
  // months between the end of the stream and leaving
  const after = (e) => { const end = e.last && (END[e.last.prog + e.last.year] || `${e.last.year}-12-31`); const d = person(e.pid).dismissed;
    return end && d ? Math.round((new Date(d) - new Date(end)) / (30.44 * 864e5)) : null; };
  const box = el('div');
  makeTable(box, [
    T('name', 'ПІБ', (e) => e.name, { cell: (e) => el('span', { class: 'link', text: e.name }) }),
    T('was', 'Ким був', was, { cell: (e) => el('span', { class: 'pill ' + (e.kindNow === 'res' ? 'st-kr' : 'st-ipr'), text: was(e) }), sortv: (e) => (e.kindNow === 'res' ? 0 : 1) }),
    T('to', 'На посаду', (e) => GRP_OF_PROG[e.prog] || ''),
    T('prog', 'Програма · потік', (e) => (e.last ? `${PROG[e.last.prog]} · ${e.last.year}` : 'поза програмою')),
    T('pos', 'Посада', (e) => person(e.pid).last_pos || ''),
    T('store', 'Магазин', (e) => person(e.pid).last_store || ''),
    T('reg', 'Регіон', (e) => person(e.pid).cur_reg || ''),
    T('d', 'Звільнився', (e) => fmtDate(person(e.pid).dismissed), { sortv: (e) => person(e.pid).dismissed || '' }),
    T('after', 'Після завершення', (e) => { const m = after(e); return m == null ? '—' : m < 0 ? 'під час навчання' : `${m} міс`; }, { num: true, sortv: (e) => after(e) }),
  ], shown, { onRow: (e) => openPerson(e.pid), sort: 'd', dir: -1, tall: true, cls: 'rs-table' });
  const n = (k) => inScope.filter((e) => !k || e.kindNow === k).length;
  return foldCard('gone', 'goneOpen', `🚪 Звільнені кадрові резервісти та потенційні · ${shown.length}`,
    'Хто звільнився з компанії, будучи в кадровому резерві або серед потенційних, — за «Історією працівника». «Після завершення» — скільки місяців минуло від завершення потоку до звільнення. Натисніть на рядок, щоб відкрити історію.',
    el('div', { class: 'seg-row' },
      seg([['', `Усі · ${n('')}`], ['res', `Кадровий резерв · ${n('res')}`], ['pot', `Потенційні · ${n('pot')}`]], goneState.kind, (v) => { goneState.kind = v; }),
      seg([['', 'Усі посади'], ['LH2', 'Директор'], ['LH1', 'Заступник'], ['TZ', 'Товарознавець']], goneState.to, (v) => { goneState.to = v; }),
      seg([['1', '1 міс'], ['3', '3 міс'], ['12', '12 міс'], ['', 'Увесь час']], goneState.period, (v) => { goneState.period = v; })),
    box);
}

// «Потенційні по регіонах»: region rows (count, or 🚩 when nobody), a click
// opens the region's stores right in the table (0 shown as 0)
const potOpen = new Set();
function potRegionTree(regs, potAll) {
  // «took part in a programme already» switch (was the separate «для участі в
  // програмах розвитку» block)
  const was = (e) => e.rows.length > 0;
  const pot = potAll.filter((e) => !state.potWas || (state.potWas === 'yes') === was(e));
  const nWas = (w) => potAll.filter((e) => was(e) === w).length;
  const COLS = [['r', 'Директор · LH 2.0'], ['d', 'Заступник · LH 1.0'], ['t', 'Товарознавець · LH БЕК']];
  const cell = (row, k, isRegion) => {
    const g = row[k];
    if (!g.length) return isRegion ? el('span', { class: 'flag-red', text: '🚩', tip: () => [el('b', { text: `${row.k}: немає потенційних ${POT_TO[k]}` })] }) : el('span', { class: 'muted', text: '0' });
    return el('span', { class: 'num-tip', text: String(g.length), tip: () => [el('b', { text: `${row.k} · ${POT_TO[k]}: ${g.length}` }), namesList(g.map((e) => person(e.pid).name))] });
  };
  const allCell = (row) => (row.all.length ? el('span', { class: 'num-tip', text: String(row.all.length), tip: () => [el('b', { text: `${row.k} · усього: ${row.all.length}` }), namesList(row.all.map((e) => person(e.pid).name))] }) : el('span', { class: 'muted', text: '0' }));
  const head = el('tr', {}, el('th', { text: 'Регіон' }), COLS.map(([, l]) => el('th', { class: 'num', text: l })), el('th', { class: 'num', text: 'Усього' }));
  const tb = el('tbody');
  const draw = () => {
    tb.replaceChildren();
    regs.forEach((reg) => {
      const g = pot.filter((e) => e.reg === reg), row = Object.assign({ k: reg }, potBuckets(g)), open = potOpen.has(reg);
      const tr = el('tr', { class: 'row-clickable pt-region' + (open ? ' open' : ''), onclick: () => { if (open) potOpen.delete(reg); else potOpen.add(reg); draw(); } },
        el('td', {}, el('span', { class: 'pt-caret', text: open ? '▾' : '▸' }), ' ' + reg), COLS.map(([k]) => el('td', { class: 'num' }, cell(row, k, true))), el('td', { class: 'num' }, allCell(row)));
      tb.append(tr);
      if (open) storeRows(reg, g).forEach((st) => tb.append(el('tr', { class: 'row-clickable pt-store', onclick: () => openPotentialPeople(reg, st.k, st.all, g) },
        el('td', { text: st.k }), COLS.map(([k]) => el('td', { class: 'num' }, cell(st, k, false))), el('td', { class: 'num' }, allCell(st)))));
    });
  };
  draw();
  const tot = potBuckets(pot);
  const foot = el('tfoot', {}, el('tr', {}, el('td', { text: 'Разом' }), COLS.map(([k]) => el('td', { class: 'num', text: String(tot[k].length) })), el('td', { class: 'num', text: String(tot.all.length) })));
  return card('pot-regions', `🗺 Потенційні по регіонах · ${pot.length}`,
    'Потенційні, які працюють зараз, за поточним регіоном: автоматично (статус у програмі «ІПР» чи «Сертифікований») і додані вручну. 🚩 — у регіоні немає HiPo на цю посаду. Натисніть на регіон, щоб побачити магазини; на магазин — щоб побачити людей.',
    el('div', { class: 'seg-row' }, seg([['', `Усі · ${potAll.length}`], ['no', `Ще не брали участі · ${nWas(false)}`], ['yes', `Вже брали участь у проєкті · ${nWas(true)}`]], state.potWas, (v) => { state.potWas = v; })),
    el('div', { class: 'table-scroll' }, el('table', { class: 'data-table pivot pot-tree' }, el('thead', {}, head), tb, foot)));
}

// stores of a region (reference list + wherever potentials work) with their potentials
function storeRows(reg, people) {
  const names = uniqSorted(D.stores.filter(([r]) => r === reg).map(([, st]) => st).concat(people.map((e) => e.store)));
  return names.map((k) => Object.assign({ k }, potBuckets(people.filter((e) => e.store === k))));
}
// potentials split by target post: t — Товарознавець, d — Заступник, r — Директор
const potBuckets = (g) => ({ t: g.filter((e) => e.prog === 'TZ'), d: g.filter((e) => e.prog === 'LH1'), r: g.filter((e) => e.prog === 'LH2'), all: g });
const POT_TO = { t: 'на Товарознавця', d: 'на Заступника', r: 'на Директора', all: 'усього' };
const DEV_PROG = { LH1: 'LH 1.0', LH2: 'LH 2.0', TZ: 'LH БЕК' };
const potTo = (prog) => (prog === 'TZ' ? 'Товарознавця' : prog === 'LH2' ? 'Директора' : 'Заступника');
const progText = (e) => (e.last ? `${PROG[e.prog]} · ${e.last.year}` : `поза програмою · на ${potTo(e.prog)}`);
const potCols = () => [
  T('t', 'На Товарознавця', (r) => r.t.length, { num: true, sortv: (r) => r.t.length, cell: potNum('t') }),
  T('d', 'На Заступника', (r) => r.d.length, { num: true, sortv: (r) => r.d.length, cell: potNum('d') }),
  T('r', 'На Директора', (r) => r.r.length, { num: true, sortv: (r) => r.r.length, cell: potNum('r') }),
  T('all', 'Усього', (r) => r.all.length, { num: true, sortv: (r) => r.all.length, cell: potNum('all') }),
];
// the same split, named after the programmes (block «для участі в програмах розвитку»)
const devCols = () => [
  T('d', 'LH 1.0', (r) => r.d.length, { num: true, sortv: (r) => r.d.length, cell: potNum('d') }),
  T('r', 'LH 2.0', (r) => r.r.length, { num: true, sortv: (r) => r.r.length, cell: potNum('r') }),
  T('t', 'LH БЕК', (r) => r.t.length, { num: true, sortv: (r) => r.t.length, cell: potNum('t') }),
  T('all', 'Усього', (r) => r.all.length, { num: true, sortv: (r) => r.all.length, cell: potNum('all') }),
];
const potNum = (key) => (r) => (r[key].length
  ? el('span', { class: 'num-tip', text: String(r[key].length), tip: () => [el('b', { text: `${r.k} · ${POT_TO[key]}: ${r[key].length}` }), namesList(r[key].map((e) => person(e.pid).name))] })
  : el('span', { class: 'num-tip num-empty', text: '—' }));
function openPotentialStores(reg, people, dev) {
  const rows = storeRows(reg, people);
  const box = el('div');
  if (dev) { // development programmes: only stores with someone, no 🚩
    makeTable(box, [T('k', 'Магазин', (r) => r.k), ...devCols()], rows.filter((r) => r.all.length),
      { cls: 'pivot', sort: 'all', dir: -1, tall: true, onRow: (r) => openPotentialPeople(reg, r.k, r.all, people, dev),
        total: (rs) => ({ k: 'Разом', d: rs.reduce((a, r) => a + r.d.length, 0), r: rs.reduce((a, r) => a + r.r.length, 0), t: rs.reduce((a, r) => a + r.t.length, 0), all: rs.reduce((a, r) => a + r.all.length, 0) }) });
    return openModal(`🎯 ${reg} · ${dev} · по магазинах`, `Потенційних: ${people.length}. Натисніть на магазин, щоб побачити співробітників.`, box);
  }
  makeTable(box, [
    T('k', 'Магазин', (r) => r.k, { cell: (r) => el('span', {}, r.d.length ? null : el('span', { class: 'flag-red', text: '🚩 ', title: 'Немає потенційних на Заступника' }), r.k) }),
    ...potCols(),
  ], rows, { cls: 'pivot', sort: 'd', dir: 1, tall: true, onRow: (r) => openPotentialPeople(reg, r.k, r.all, people) });
  const noD = rows.filter((r) => !r.d.length).length;
  openModal(`🌱 ${reg} · потенційні по магазинах`, `Потенційних: ${people.length}. 🚩 — немає потенційного на Заступника: ${noD} з ${rows.length} магазинів. Натисніть на магазин, щоб побачити людей.`, box);
}
function openPotentialPeople(reg, store, rows, regPeople, dev) {
  const box = el('div');
  makeTable(box, [
    T('name', 'ПІБ', (e) => person(e.pid).name, { cell: (e) => el('span', {}, el('span', { class: 'link', text: person(e.pid).name }), staleMark(e)) }),
    T('tab', 'Таб. №', (e) => tabsOf(person(e.pid))),
    dev ? T('to', 'Програма', (e) => DEV_PROG[e.prog], { sortv: (e) => ({ LH1: 0, LH2: 1, TZ: 2 }[e.prog]) }) : T('to', 'Потенційний на', (e) => potTo(e.prog), { sortv: (e) => ({ TZ: 0, LH1: 1, LH2: 2 }[e.prog]) }),
    T('pos', 'Посада зараз', (e) => person(e.pid).cur_pos || '—'),
    dev ? T('prog', 'Участь у програмах', (e) => (e.rows.length ? e.rows.map((x) => `${PROG[x.prog]} · ${x.year}: ${x.status}`).join('; ') : '—')) : null,
    T('note', 'Коментар', (e) => (e.manual ? e.manual.note : '')),
    T('at', 'Відмічено', (e) => (e.manual ? fmtDate(e.manual.at.slice(0, 10)) + (e.manual.by ? ` · ${e.manual.by}` : '') : '')),
  ].filter(Boolean), rows, { onRow: (e) => openPerson(e.pid), sort: 'to', dir: 1 });
  const back = el('button', { class: 'btn btn-secondary btn-sm', text: '← До магазинів регіону', onclick: () => openPotentialStores(reg, regPeople, dev) });
  openModal(`🏪 ${store} · потенційні ${rows.length}`, rows.length ? `${reg}. Натисніть на людину, щоб відкрити історію.` : `${reg}. HiPo у магазині немає — додайте через «+ Додати HiPo».`, el('div', { class: 'seg-row' }, back), box);
}

// ================= TAB: Статуси резерву =================
// everyone in the programmes (+ people marked «Потенційний» by hand) with the
// computed reserve status and a manual override
const RES_ORDER = ['Кадровий резерв', 'Сертифікований', 'Потенційний', 'Навчається', 'Пониження', 'Не в резерві', 'Призначення Товарознавець', 'Призначення Заступник', 'Призначення Директор', 'Звільнення', 'Немає в історії'];
// people with their reserve status (current place of work), region filter applied
function statusEntries() {
  return [...resEntries().values()].map((e) => {
    const p = person(e.pid), x = e.last;
    return Object.assign(e, { name: p.name, reg: p.work ? p.cur_reg : (x ? x.reg : p.cur_reg), store: p.work ? p.cur_store : (x ? x.store : p.cur_store) });
  }).filter((e) => !state.reg || e.reg === state.reg);
}
const qMatch = (e) => !state.rq || e.name.toLowerCase().includes(state.rq.toLowerCase()) || e.pid === state.rq;
function searchBox() {
  let t;
  const q = el('input', { type: 'search', class: 'search-input', placeholder: 'ПІБ або таб. номер', value: state.rq || '', 'aria-label': 'Пошук',
    oninput: (e) => { clearTimeout(t); t = setTimeout(() => { state.rq = e.target.value.trim(); render(); const n2 = ROOT.querySelector('#rs-q'); if (n2) { n2.focus(); n2.setSelectionRange(n2.value.length, n2.value.length); } }, 300); } });
  q.id = 'rs-q';
  return q;
}
const noteCell = (e) => (e.manual && !e.locked && (!HOOKS.readOnly || (e.manual.status === 'Потенційний' && (!HOOKS.canEditRegion || HOOKS.canEditRegion(person(e.pid).cur_reg || e.reg))))
  ? el('input', { type: 'text', class: 'rs-note', value: e.manual.note || '', placeholder: 'коментар', onclick: (ev) => ev.stopPropagation(),
    onchange: (ev) => HOOKS.setReserveStatus(e, e.manual.status, ev.target.value) })
  : el('span', { class: 'muted', text: e.manual && e.manual.note ? e.manual.note : '' }));

// «Доступний кадровий резерв»: programme graduates who work now and don't hold
// the target post yet — reserve and potentials (ІПР / Сертифікований) by
// default. Manual status — admins only; a comment — anyone (see /api/reserve-note).
const rsState = { prog: 'LH1', reg: '', store: '', year: '', view: 'avail' };
const RS_VIEWS = { avail: 'Кадровий резерв і потенційні', work: 'Усі, хто працює' };
function rsStatusLabel(e) {
  if (e.final !== 'Потенційний') return e.final;
  if (e.last && AUTO_POTENTIAL.has(e.last.status) && !(e.manual && e.manual.status === 'Потенційний')) return `Потенційний (${e.last.status})`;
  return 'Потенційний (вручну)';
}
function commentCell(e) {
  const rn = (D.rnotes || {})[e.key];
  if (HOOKS.viewOnly) return el('span', { text: rn ? rn.note : (e.manual && e.manual.note) || '' });
  return editableNote(rn ? rn.note : (e.manual && e.manual.note) || '', rn, (v) => HOOKS.setReserveNote(e, v));
}
// click-to-edit text cell: Enter / leaving the field saves, Esc cancels, empty removes
function editableNote(text, meta, saveFn) {
  const by = meta ? `${meta.by || ''}${meta.at ? ' · ' + fmtDate(meta.at.slice(0, 10)) : ''}` : '';
  const show = () => el('span', { class: text ? 'rs-comment' : 'rs-comment empty', text: text || '+ додати', title: by || null,
    onclick: (ev) => { ev.stopPropagation(); edit(ev.currentTarget); } });
  const edit = (node) => {
    const inp = el('input', { type: 'text', class: 'rs-note', value: text, placeholder: 'коментар', maxlength: 500, onclick: (ev) => ev.stopPropagation() });
    let done = false;
    const save = () => { if (done) return; done = true; const v = inp.value.trim(); if (v !== text) saveFn(v); else inp.replaceWith(show()); };
    inp.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') save(); if (ev.key === 'Escape') { done = true; inp.replaceWith(show()); } });
    inp.addEventListener('blur', save);
    node.replaceWith(inp); inp.focus();
  };
  return show();
}
function renderStatusTable(all) {
  const admin = !HOOKS.readOnly;
  const inProg = all.filter((e) => e.rows.length && e.prog === rsState.prog);
  // works now and isn't on the target post (dismissal / appointment come from the history)
  const pool = inProg.filter((e) => person(e.pid).work && !e.locked);
  const years = uniqSorted(pool.map((e) => (e.last ? String(e.last.year) : '')).filter(Boolean));
  if (!years.includes(rsState.year)) rsState.year = '';
  const regs = uniqSorted(pool.map((e) => e.reg).filter(Boolean));
  if (!regs.includes(rsState.reg)) rsState.reg = '';
  const stores = uniqSorted(pool.filter((e) => !rsState.reg || e.reg === rsState.reg).map((e) => e.store).filter(Boolean));
  if (!stores.includes(rsState.store)) rsState.store = '';
  const inView = (e) => (rsState.view === 'avail' ? ['Кадровий резерв', 'Потенційний'].includes(e.final) : rsState.view === 'work' || e.final === rsState.view);
  const shown = pool.filter((e) => inView(e) && (!rsState.reg || e.reg === rsState.reg) && (!rsState.store || e.store === rsState.store)
    && (!rsState.year || (e.last && String(e.last.year) === rsState.year)) && qMatch(e));
  const sel = (label, cur, items, set) => el('select', { 'aria-label': label, onchange: (ev) => { set(ev.target.value); render(); } },
    items.map(([v, t]) => el('option', { value: v, text: t, selected: v === cur || null })));
  const tools = el('div', {},
    el('div', { class: 'seg-row' }, seg([['LH2', 'Директор · LH 2.0'], ['LH1', 'Заступник · LH 1.0'], ['TZ', 'Товарознавець · LH БЕК']], rsState.prog, (v) => { rsState.prog = v; rsState.year = ''; })),
    el('div', { class: 'filters-inline rs-tools' },
      ff('ПІБ працівника', searchBox(), 'wide'),
      ff('Регіон', sel('Регіон', rsState.reg, [['', 'Усі регіони'], ...regs.map((r) => [r, r])], (v) => { rsState.reg = v; rsState.store = ''; })),
      ff('Магазин', sel('Магазин', rsState.store, [['', 'Усі магазини'], ...stores.map((r) => [r, r])], (v) => { rsState.store = v; }), 'wide'),
      ff('Рік (потік)', sel('Потік', rsState.year, [['', 'Усі роки'], ...years.map((y) => [y, y])], (v) => { rsState.year = v; })),
      ff('Статус', sel('Статус', rsState.view, [...Object.entries(RS_VIEWS), ...RES_ORDER.filter((k) => pool.some((e) => e.final === k)).map((k) => [k, stLabel(k)])], (v) => { rsState.view = v; }), 'wide')));
  const box = el('div');
  const manualCell = (e) => {
    // «Потенційний» is set on the «HiPo» tab only (buttons there)
    const opts = D.reserveStatuses.filter((k) => k !== 'Потенційний' || (e.manual && e.manual.status === k));
    return el('select', { class: 'lh-status st-sel ' + (e.manual ? (OSTAT[e.manual.status] || {}).cls || '' : 'st-nc'), onclick: (ev) => ev.stopPropagation(),
      onchange: (ev) => HOOKS.setReserveStatus(e, ev.target.value, e.manual ? e.manual.note : '') },
    el('option', { value: '', text: '— авто —' }), opts.map((k) => el('option', { value: k, text: stLabel(k), selected: e.manual && e.manual.status === k || null })));
  };
  // ⭐ exception: demoted, but kept in the reserve by hand
  const star = (e) => e.auto === 'Пониження' && e.final === 'Кадровий резерв';
  makeTable(box, [
    T('name', 'ПІБ', (e) => e.name, { cell: (e) => el('span', {}, star(e) ? el('span', { text: '⭐ ', title: 'Виключення: був понижений, але рахується як кадровий резерв' }) : null, nameCell(e.last || e)) }),
    T('pos', 'Поточна посада', (e) => person(e.pid).cur_pos || '—'),
    T('reg', 'Регіон', (e) => e.reg || ''),
    T('store', 'Магазин', (e) => e.store || ''),
    T('pst', 'Статус навчання', (e) => (e.last ? e.last.status : '—'), { cell: (e) => (e.last ? pill(PSTAT, e.last.status) : '—'), sortv: (e) => (e.last ? PSTAT_ORDER.indexOf(e.last.status) : 99) }),
    T('final', 'Статус поточний', (e) => rsStatusLabel(e), { cell: (e) => el('span', {}, el('span', { class: 'pill ' + ((OSTAT[e.final] || {}).cls || 'st-nc'), text: rsStatusLabel(e), tip: statusTip(OSTAT, e.final) }),
      e.manual && !e.locked ? el('span', { title: `Змінено вручну ${fmtDate(e.manual.at.slice(0, 10))}${e.manual.by ? ' · ' + e.manual.by : ''}`, text: ' ✋' }) : null),
    sortv: (e) => RES_ORDER.indexOf(e.final) }),
    T('year', 'Потік', (e) => (e.last ? e.last.year : ''), { num: true, sortv: (e) => (e.last ? e.last.year : 0) }),
    admin ? T('manual', 'Статус вручну', (e) => (e.manual ? e.manual.status : ''), { cell: manualCell }) : null,
    T('note', 'Коментар', (e) => ((D.rnotes || {})[e.key] || {}).note || (e.manual && e.manual.note) || '', { cell: commentCell }),
  ].filter(Boolean), shown, { onRow: (e) => openPerson(e.pid), sort: 'final', dir: 1, tall: true, cls: 'rs-table' }); // «понад рік» — highlighted on «HiPo» only
  return card('res-status', ['👥 ', el('span', { class: 'has-tip', text: 'Доступний кадровий резерв', tip: metTip('avail') })],
    null,
    el('div', { class: 'rs-hint' },
      el('p', { text: 'Випускники зі статусом навчання «Кадровий резерв» або «ІПР» (LH 2.0 — і «Сертифікований»), які працюють зараз і ще не отримали посаду, до якої готує програма; понижені не включені.' }),
      el('p', { text: 'Регіон, магазин і посада — поточні, з «Історії працівника».' }),
      el('p', { text: `Наведіть на ПІБ, щоб побачити тести й ДЗ, натисніть — щоб відкрити історію. Щоб додати коментар, натисніть на клітинку «Коментар».${admin ? ' Статус вручну змінюють лише адміністратори.' : ''}` }),
      el('p', { text: '⭐ — виключення: співробітник, який був понижений у посаді, але надалі рахується як кадровий резерв.' })),
    tools, box);
}

// «HiPo» tab: who could be brought into a programme (marked by hand)
function renderPotentials(root) {
  const all = statusEntries();
  const potAll = all.filter((e) => e.final === 'Потенційний');
  const pot = potAll.filter((e) => person(e.pid).work);
  const stores = D.stores.filter(([r]) => !state.reg || r === state.reg);
  const regs = uniqSorted(stores.map(([r]) => r).concat(pot.map((e) => e.reg)));
  // per post: potentials + stores with nobody toward it (current place of work)
  const sts = regs.flatMap((k) => storeRows(k, pot.filter((e) => e.reg === k)));
  const b = potBuckets(pot);
  const POSTS = [['r', 'Директора', 'LH 2.0', 'LH2'], ['d', 'Заступника', 'LH 1.0', 'LH1'], ['t', 'Товарознавця', 'LH БЕК', 'TZ']];
  root.append(el('div', { class: 'pot-groups' }, POSTS.map(([k, to, prog, code]) => {
    const none = sts.filter((x) => !x[k].length).length;
    // «−N»: potentials toward this post who left the company in the last month,
    // until this viewer has opened the list
    const potTile = tile(String(b[k].length), `🌱 Потенційні на ${to}`);
    const badge = goneBadge(code, to, 'pot');
    if (badge) potTile.append(badge);
    return el('div', { class: 'pot-group' },
      potTile,
      tile(String(none), `🚩 Магазинів без потенціалу на ${to}`, `з ${sts.length} магазинів${state.reg ? ` · ${state.reg}` : ''}`, none ? 'v-red' : 'v-good'));
  })));

  // list + adding
  // «Учасники LH» — were in a programme; «Під розвиток» — marked by hand, outside the programmes
  // «Кадровий резерв» — the reserve itself; «Усі» — HiPo: the reserve and the potentials together
  const isLH = (e) => e.rows.length > 0;
  const src = state.potSrc || 'all';
  const isHipo = (e) => e.final === 'Потенційний';
  const krAll = all.filter((e) => e.final === 'Кадровий резерв' && person(e.pid).work);
  const SRC = { kr: krAll, lh: potAll.filter(isLH), dev: potAll.filter((e) => !isLH(e)), all: krAll.concat(potAll) };
  const inSrc = SRC[src] || SRC.all;
  const progCols = src !== 'dev'; // programme stream / status: not for people outside the programmes
  const stale = inSrc.filter(potStale);
  if (!stale.length) state.potStale = false;
  const shown = inSrc.filter((e) => qMatch(e) && (!state.potStale || potStale(e)) && (!state.potTo || e.prog === state.potTo));
  const box = el('div');
  // keep: re-mark as «Потенційний» (the year restarts); remove: «Не в резерві»
  // (a mark by hand is simply dropped unless the programme status makes them a potential)
  const keep = (e) => HOOKS.setReserveStatus(e, 'Потенційний', e.manual ? e.manual.note : '');
  const drop = (e) => (e.auto === 'Потенційний' ? HOOKS.setReserveStatus(e, 'Не в резерві', e.manual ? e.manual.note : '') : HOOKS.setReserveStatus(e, '', ''));
  const btn = (text, title, cls, fn) => el('button', { class: 'btn btn-sm ' + cls, text, title, onclick: (ev) => { ev.stopPropagation(); fn(); } });
  const canEdit = (e) => !HOOKS.canEditRegion || HOOKS.canEditRegion(person(e.pid).cur_reg || e.reg);
  // «Статус вручну» — admins only (the regional team works with the potentials only; the server checks it too)
  const admin = !HOOKS.readOnly;
  const manualCell = (e) => {
    const opts = D.reserveStatuses.filter((k) => k !== 'Потенційний' || (e.manual && e.manual.status === k));
    return el('select', { class: 'lh-status st-sel ' + (e.manual ? (OSTAT[e.manual.status] || {}).cls || '' : 'st-nc'), 'aria-label': `Статус вручну: ${e.name}`,
      onclick: (ev) => ev.stopPropagation(), onchange: (ev) => HOOKS.setReserveStatus(e, ev.target.value, e.manual ? e.manual.note : '') },
    el('option', { value: '', text: '— авто —' }), opts.map((k) => el('option', { value: k, text: stLabel(k), selected: e.manual && e.manual.status === k || null })));
  };
  makeTable(box, [
    T('name', 'ПІБ', (e) => e.name, { cell: (e) => el('span', {}, el('span', { class: 'link', text: e.name, tip: e.manual && e.manual.status === 'Потенційний'
      ? () => [el('b', { text: e.name }), el('div', { text: `Відмічено вручну ${fmtDate(e.manual.at.slice(0, 10))}${e.manual.by ? ` · ${e.manual.by}` : ''}` }), e.manual.note ? el('div', { class: 'muted', text: `«${e.manual.note}»` }) : null]
      : null }), staleMark(e)) }),
    HOOKS.readOnly ? null : T('tab', 'Таб. №', (e) => tabsOf(person(e.pid))), // admins only
    src === 'all' ? T('kind', 'Статус', (e) => rsStatusLabel(e), { cell: (e) => el('span', { class: 'pill ' + ((OSTAT[e.final] || {}).cls || 'st-nc'), text: rsStatusLabel(e) }), sortv: (e) => (isHipo(e) ? 1 : 0) }) : null,
    T('to', src === 'kr' || src === 'all' ? 'На посаду' : 'Потенційний на', (e) => potTo(e.prog), { sortv: (e) => ({ LH2: 0, LH1: 1, TZ: 2 }[e.prog]) }),
    T('pos', 'Посада зараз', (e) => (person(e.pid).work ? person(e.pid).cur_pos : 'не працює')),
    T('store', 'Магазин', (e) => e.store || ''),
    T('reg', 'Регіон', (e) => e.reg || ''),
    // the latest programme: stream and status apart (earlier ones on hover)
    progCols ? T('stream', 'Потік', (e) => (e.last ? String(e.last.year) : ''),
      { num: true, sortv: (e) => (e.last ? e.last.year * 10 + tgtRank(e.last.prog) : 0),
        cell: (e) => el('span', { text: e.last ? String(e.last.year) : '', title: e.last ? PROG_FULL[e.last.prog] : null,
          tip: e.rows.length > 1 ? () => [el('b', { text: 'Усі програми' }), ...e.rows.map((x) => el('div', { text: `${PROG[x.prog]} · ${x.year}: ${x.status}` }))] : null }, e.rows.length > 1 ? el('span', { class: 'muted', text: ` +${e.rows.length - 1}` }) : null) }) : null,
    !progCols ? null : T('pst', 'Статус у програмі', (e) => (e.last ? e.last.status : ''), { cell: (e) => (e.last ? pill(PSTAT, e.last.status) : el('span', { class: 'muted', text: '—' })), sortv: (e) => (e.last ? PSTAT_ORDER.indexOf(e.last.status) : 99) }),
    admin ? T('manual', 'Статус вручну', (e) => (e.manual ? stLabel(e.manual.status) : ''), { cell: manualCell }) : null,
    src === 'kr' ? null : T('since', 'У потенційних з', (e) => (potSince(e) ? fmtDate(potSince(e)) : '—'), { sortv: (e) => potSince(e) || '', tip: 'potsince' }),
    // regional team: keep / remove only people working in its own regions
    // only potentials rows: a manual «Кадровий резерв» must not be dropped from here
    src === 'kr' ? null : T('del', '', () => '', { cell: (e) => (!canEdit(e) || !isHipo(e) ? null : potStale(e)
      ? el('span', { class: 'btn-pair' }, btn('✓ Залишити', 'Досі потенційний — рік рахується заново від сьогодні', 'btn-primary', () => keep(e)), btn('✕ Прибрати', 'Більше не потенційний — статус резерву «Не в резерві»', 'btn-secondary', () => drop(e)))
      : e.manual ? btn('✕', 'Прибрати з потенційних', 'btn-secondary', () => drop(e)) : null) }),
  ].filter(Boolean), shown, { onRow: (e) => openPerson(e.pid), sort: 'to', dir: 1, tall: true, cls: 'rs-table' });
  const cnt = (p) => inSrc.filter((e) => !p || e.prog === p).length;
  const HINT = {
    kr: 'Кадровий резерв: випускники зі статусом у програмі «Кадровий резерв», які працюють зараз і ще не на цільовій посаді (з урахуванням ручних змін).',
    lh: 'Учасники Leader Hub зі статусом у програмі «Сертифікований» або «ІПР» потрапляють сюди автоматично і переходять у кадровий резерв, коли статус у програмі стане «Кадровий резерв».',
    dev: 'Співробітники поза програмами Leader Hub, яких відмітили вручну як потенційних.',
    all: 'HiPo — кадровий резерв і потенційні разом: хто працює зараз і може піти на посаду вище.',
  };
  root.append(card('pot-list', `🌱 HiPo · ${SRC.all.length}`, (HINT[src] || HINT.lh)
    + (src === 'kr' ? ' Натисніть на рядок, щоб відкрити історію.' : ' ⚠️ — понад 12 місяців у потенційних (після завершення програми або від відмітки) і досі не призначений на посаду вище: вирішіть «Залишити» чи «Прибрати». HiPo у доступний кадровий резерв не входять. Натисніть на рядок, щоб відкрити історію.'),
    el('div', { class: 'filters-inline' }, ff('ПІБ працівника', searchBox(), 'wide'),
      stale.length ? el('label', { class: 'stale-toggle' }, el('input', { type: 'checkbox', checked: state.potStale || null, onchange: (ev) => { state.potStale = ev.target.checked; render(); } }), `⚠️ Понад рік у потенційних: ${stale.length} — лише ці`) : null,
      HOOKS.viewOnly ? null : el('button', { class: 'btn btn-primary btn-sm', style: 'margin-left:auto', text: '+ Додати потенційного', onclick: () => HOOKS.addPotential('LH1') })),
    el('div', { class: 'seg-row' },
      seg([['all', `Усі · ${SRC.all.length}`], ['kr', `Кадровий резерв · ${SRC.kr.length}`], ['lh', `Учасники LH · ${SRC.lh.length}`], ['dev', `Під розвиток · ${SRC.dev.length}`]], src, (v) => { state.potSrc = v; state.potStale = false; }),
      // the post filter sits at the right edge
      Object.assign(seg([['', `Усі · ${cnt('')}`], ['LH2', `Директор · ${cnt('LH2')}`], ['LH1', `Заступник · ${cnt('LH1')}`], ['TZ', `Товарознавець · ${cnt('TZ')}`]], state.potTo, (v) => { state.potTo = v; }), { style: 'margin-left:auto' })),
    box));

  // by region -> its stores, expanded in place (current place of work)
  root.append(potRegionTree(regs, pot));
  // who left while in the reserve or among the potentials (moved here from «Кадровий резерв»)
  root.append(renderGoneBlock());

}

// ---------- filters UI
function opt(sel, items, allText, cur) {
  sel.replaceChildren(el('option', { value: '', text: allText }), ...items.map((v) => el('option', { value: v, text: v })));
  sel.value = items.includes(cur) ? cur : '';
  return sel.value;
}
function fillFilters() {
  const tabParts = state.tab === 'reserve' ? grads() : D.parts.filter((x) => x.prog === TAB_PROG[state.tab]);
  state.year = opt($('#f-year'), uniqSorted(tabParts.map((x) => String(x.year))), 'Усі роки', state.year);
  const regs = uniqSorted(D.stores.map((s) => s[0]).concat(D.parts.map((x) => x.reg)));
  state.reg = opt($('#f-reg'), regs, 'Усі регіони', state.reg);
  const ss = new Set(D.stores.filter((s) => !state.reg || s[0] === state.reg).map((s) => s[1]));
  D.parts.forEach((x) => { if (x.store && (!state.reg || x.reg === state.reg)) ss.add(x.store); });
  state.store = opt($('#f-store'), uniqSorted([...ss]), 'Усі магазини', state.store);
  state.prog = opt($('#f-prog'), ['LH2', 'LH1', 'TZ'].filter((p) => D.parts.some((x) => x.prog === p)), 'Усі програми', state.prog);
  [...$('#f-prog').options].forEach((o) => { if (o.value) o.textContent = PROG[o.value]; });
  const side = $('#f-reg-side');
  side.replaceChildren(...[...$('#f-reg').options].map((o) => o.cloneNode(true))); side.value = state.reg;
  const own = state.tab === 'reserve' || state.tab === 'pot'; // tabs without the LH filter bar
  ROOT.querySelector('#ff-reg-side').hidden = !own;
  ROOT.querySelector('#lh-filters').hidden = own;
  ROOT.querySelector('#ff-prog').hidden = state.tab !== 'reserve';
  ROOT.querySelector('#ff-work').hidden = state.tab !== 'reserve';
  document.querySelectorAll('#f-work button').forEach((b) => { const on = (b.dataset.v === 'work') === state.workOnly; b.classList.toggle('active', on); b.setAttribute('aria-pressed', String(on)); });
}
let VIEW = null; // another view built on the same pieces (Skills HUB) redraws itself
function render() {
  if (VIEW) { VIEW(); return; }
  fillFilters();
  ROOT.querySelectorAll('.lh-tabs .tab-btn').forEach((b) => { b.classList.toggle('active', b.dataset.tab === state.tab); b.setAttribute('aria-selected', String(b.dataset.tab === state.tab)); });
  const root = $('#view'); root.replaceChildren(); tipBox().hidden = true; tipTarget = null;
  if (state.tab === 'reserve') renderReserve(root);
  else if (state.tab === 'pot') renderPotentials(root);
  else renderProgram(root, TAB_PROG[state.tab]);
}

// ================= «Skills HUB» (FEED +) =================
const SKS = {
  'Завершили успішно': { c: C.green, cls: 'st-kr', d: 'Статус «Пройдено» або «Пройдено успішно» у файлі відділу навчання.' },
  'Не склали': { c: C.yellow, cls: 'st-ipr', d: 'Дійшли до кінця, але не набрали потрібних балів за ДЗ чи тести.' },
  'Не завершили': { c: C.red, cls: 'st-fail', d: 'Почали навчання, але не завершили програму.' },
  'Звільнились під час навчання': { c: '#111', cls: 'st-dis', d: 'Звільнились до кінця потоку. Рахуються як неуспішні.' },
};
const SK_ONE = { 'Завершили успішно': 'Успішно', 'Не склали': 'Не складено', 'Не завершили': 'Не завершено', 'Звільнились під час навчання': 'Звільнення' }; // one person
const SKN = {
  'Працюють на тій самій посаді': { c: C.green, d: 'За «Історією працівника» працюють на тій самій посаді, що й під час навчання.' },
  'Змінили посаду': { c: C.blue, d: 'Працюють, але вже на іншій посаді.' },
  'Не працюють': { c: '#111', d: 'За «Історією працівника» зараз не працюють у магазинах.' },
  'Немає в історії': { c: C.grey, d: 'Не знайдено в «Історії працівника» ні за табельним номером, ні за ПІБ.' },
};
const skNow = (r) => (r.work == null ? 'Немає в історії' : !r.work ? 'Не працюють' : r.curPos === r.pos ? 'Працюють на тій самій посаді' : 'Змінили посаду');
const skTest = (r) => r.t.reduce((a, v) => a + (v || 0), 0) / r.t.length;
const skDz = (r) => Math.round(r.dz.reduce((a, v) => a + (v || 0), 0) * 10) / 10;
const skState = { year: '', reg: '', store: '', seg: '', now: false, q: '', work: '' };
function skStats(rows, feedback, year, reg) {
  const share = (k) => ratio(rows.reduce((a, r) => a + r[k].filter((v) => v > 0).length, 0), rows.reduce((a, r) => a + r[k].length, 0));
  const sc = feedback.scores.filter((o) => (!year || String(o.y) === year) && (reg ? o.reg === reg : !o.other) && o.r != null);
  const ok = rows.filter((r) => r.status === 'Завершили успішно').length;
  return { n: rows.length, ok, succ: ratio(ok, rows.length), t: share('t'), dz: share('dz'), gone: rows.filter((r) => r.status === 'Звільнились під час навчання').length,
    cs: sc.length ? sc.reduce((a, o) => a + o.r, 0) / sc.length : null, csN: sc.length };
}
function renderSkills() {
  const f = skState, S = D.rows;
  ROOT.replaceChildren(); tipBox().hidden = true; tipTarget = null;
  if (!S.length) {
    ROOT.append(el('div', { class: 'empty-state' }, el('h2', { text: 'Skills HUB' }), el('p', { text: 'Даних ще немає. Адміністратор може завантажити файл data.json через «Завантажити дані вручну».' })));
    return;
  }
  const is = (r, skip) => (skip === 'year' || !f.year || String(r.y) === f.year) && (skip === 'reg' || ((!f.reg || r.reg === f.reg) && (!f.store || r.store === f.store))) && (!f.seg || r.seg === f.seg);
  const P = S.filter((r) => is(r));
  const set = (k, v) => { f[k] = v; if (k === 'reg') f.store = ''; resetPageState('sk-people'); render(); };
  const sel = (label, k, all, vals, cls) => ff(label, el('select', { 'aria-label': label, onchange: (e) => set(k, e.target.value) },
    el('option', { value: '', text: all }), vals.map((v) => el('option', { value: v, text: v, selected: v === f[k] || null }))), cls);
  ROOT.append(el('div', { class: 'filters' },
    sel('Рік (потік)', 'year', 'Усі роки', uniqSorted(S.map((r) => String(r.y)))), sel('Регіон', 'reg', 'Усі регіони', uniqSorted(S.map((r) => r.reg))),
    sel('Магазин', 'store', 'Усі магазини', uniqSorted(S.filter((r) => !f.reg || r.reg === f.reg).map((r) => r.store)), 'wide'), sel('Сегмент', 'seg', 'Усі', uniqSorted(S.map((r) => r.seg))),
    el('button', { class: 'btn btn-secondary btn-sm', type: 'button', text: 'Скинути', onclick: () => { Object.assign(f, { year: '', reg: '', store: '', seg: '', q: '', work: '' }); resetPageState('sk-people'); render(); } })));
  // the survey has only the region: no score under a store / segment filter
  const m = skStats(P, D.feedback, f.year, f.reg), noCs = f.store || f.seg;
  ROOT.append(el('div', { class: 'kpi-grid k5' },
    tile(String(m.n), '👥 Учасників', f.reg || noCs ? 'почали навчання' : `у списках потоків ${Object.entries(D.listed).filter(([y]) => !f.year || y === f.year).reduce((a, [, n]) => a + n, 0)}`, null, 'sk_n'),
    tile(fmtPct(m.succ), '🎓 Завершили успішно', `${m.ok} з ${m.n}`, rateCls(m.succ), 'sk_ok'),
    tile(fmtPct(m.t), '📝 Складені тести', 'з 7 модулів', rateCls(m.t), 'sk_t'),
    tile(fmtPct(m.dz), '📒 Виконані ДЗ', 'з 7 модулів', rateCls(m.dz), 'sk_dz'),
    tile(noCs || m.cs == null ? '—' : num2(m.cs), '😊 CSAT навчання', noCs ? 'лише за роком і регіоном' : m.csN ? `з 5 · ${m.csN} відповідей` : 'немає відповідей', null, 'csat')));

  // started → outcome, one bar
  const dict = f.now ? SKN : SKS, stOf = f.now ? skNow : (r) => r.status;
  const segs = Object.keys(dict).map((k) => ({ k, c: dict[k].c, rows: P.filter((r) => stOf(r) === k) })).filter((x) => x.rows.length);
  const step = (v, label, sub) => el('div', { class: 'path-step' }, el('b', { text: v }), el('span', { text: label }), sub ? el('i', { text: sub }) : null);
  const working = P.filter((r) => r.work).length;
  ROOT.append(card('sk-path', '🔻 Результат навчання', f.now ? `Де учасники зараз, за «Історією працівника» на ${fmtDate(D.today)}. Наведіть на частину смуги, щоб побачити ПІБ.` : 'Чим закінчилось навчання для тих, хто його почав. Наведіть на частину смуги, щоб побачити ПІБ.',
    el('div', { class: 'seg-row' }, seg([[false, 'На момент завершення програми'], [true, 'Зараз']], f.now, (v) => f.now = v)),
    el('div', { class: 'path-steps' }, step(String(m.n), 'почали навчання'), el('span', { class: 'path-arr', text: '→' }),
      f.now ? step(String(working), 'працюють', m.n ? `${fmtPct(working / m.n)} учасників` : null) : step(String(m.ok), 'завершили успішно', m.n ? `${fmtPct(m.succ)} учасників` : null)),
    m.n ? el('div', { class: 'path-bar' }, segs.map((x) => el('div', { class: 'path-seg', style: `flex:${x.rows.length} 0 0;background:${x.c};color:${DARK_SEG.has(x.c) ? '#fff' : '#484848'}`,
      tip: () => [el('b', { text: `${x.k}: ${x.rows.length} (${fmtPct(x.rows.length / m.n)})` }), namesList(x.rows.map((r) => r.name))] }, x.rows.length / m.n >= 0.035 ? el('span', { text: String(x.rows.length) }) : null)))
      : el('div', { class: 'empty', text: 'Немає даних за вибраними фільтрами' }),
    el('div', { class: 'legend' }, segs.map((x) => el('span', { tip: statusTip(dict, x.k) }, el('i', { style: `background:${x.c}` }), `${x.k} — ${x.rows.length}`)))));

  const rateCols = [
    T('n', 'Учасників', (r) => r.n, { num: true, sortv: (r) => r.n, tip: 'sk_n' }), T('ok', 'Успішно', (r) => r.ok, { num: true, sortv: (r) => r.ok }),
    T('succ', 'Успішність', (r) => fmtPct(r.succ), { num: true, sortv: (r) => r.succ, cell: (r) => rateCell(r.succ), tip: 'sk_ok' }),
    T('t', 'Тести', (r) => fmtPct(r.t), { num: true, sortv: (r) => r.t, cell: (r) => rateCell(r.t), tip: 'sk_t' }),
    T('dz', 'ДЗ', (r) => fmtPct(r.dz), { num: true, sortv: (r) => r.dz, cell: (r) => rateCell(r.dz), tip: 'sk_dz' }),
    T('gone', 'Звільнились', (r) => r.gone, { num: true, sortv: (r) => r.gone }),
    T('cs', 'CSAT', (r) => (r.cs == null || noCs ? '—' : num2(r.cs)), { num: true, sortv: (r) => r.cs, tip: 'csat' })];
  const yb = el('div'), rb = el('div');
  makeTable(yb, [T('y', 'Потік', (r) => r.y), ...rateCols], uniqSorted(S.map((r) => String(r.y))).map((y) => Object.assign({ y }, skStats(S.filter((r) => String(r.y) === y && is(r, 'year')), D.feedback, y, f.reg))),
    { sort: 'y', dir: 1, rowCls: (r) => (f.year && r.y !== f.year ? 'faded-row' : null) });
  ROOT.append(card('sk-years', '📅 Порівняння потоків', 'Фільтр року тут не діє, решта фільтрів діють.', yb));
  const R = S.filter((r) => is(r, 'reg'));
  // the regional team: other regions are totals only, for comparison
  const O = D.others.filter((o) => (!f.year || String(o.y) === f.year) && (!f.seg || o.seg === f.seg));
  const other = uniqSorted(O.map((o) => o.reg)).map((x) => {
    const g = O.filter((o) => o.reg === x), sum = (k) => g.reduce((a, o) => a + o[k], 0), n = sum('n'), cs = skStats([], D.feedback, f.year, x);
    return { r: x, other: true, n, ok: sum('ok'), succ: ratio(sum('ok'), n), t: ratio(sum('t'), n * D.modules), dz: ratio(sum('dz'), n * D.modules), gone: sum('gone'), cs: cs.cs };
  });
  makeTable(rb, [T('r', 'Регіон', (r) => r.r), ...rateCols], uniqSorted(R.map((r) => r.reg)).map((x) => Object.assign({ r: x }, skStats(R.filter((r) => r.reg === x), D.feedback, f.year, x))).concat(other),
    { sort: 'succ', dir: -1, onRow: (r) => { if (!r.other) set('reg', f.reg === r.r ? '' : r.r); }, rowCls: (r) => (r.other ? 'faded-row' : f.reg ? (f.reg === r.r ? 'selected-row' : 'faded-row') : null) });
  ROOT.append(card('sk-regions', '🏆 Успішність по регіонах', 'Регіон – на момент навчання. Натисніть на регіон, щоб застосувати фільтр; ще раз – щоб зняти.' + (other.length ? ' Блідим – інші регіони, для порівняння.' : ''), rb));

  // people
  const Q = P.filter((r) => !f.q || r.name.toLowerCase().includes(f.q.toLowerCase())), works = Q.filter((r) => r.work).length;
  const list = f.work ? Q.filter((r) => !!r.work === (f.work === 'yes')) : Q;
  let qt;
  const q = el('input', { type: 'search', class: 'search-input', id: 'sk-q', placeholder: 'Пошук за ПІБ', value: f.q, oninput: (ev) => { clearTimeout(qt); qt = setTimeout(() => {
    set('q', ev.target.value.trim()); const n = $('#sk-q'); if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }, 300); } });
  const modTip = (r) => () => [el('b', { text: r.name }), el('div', { class: 'muted', text: `Потік ${r.y} · ${[r.pos, r.store].filter(Boolean).join(' · ')}` }),
    el('table', { class: 'sk-mod' }, el('tr', {}, el('th', { text: 'Модуль' }), r.t.map((_, i) => el('th', { text: String(i + 1) }))),
      el('tr', {}, el('td', { text: 'Тест' }), r.t.map((v) => el('td', { text: v ? `${Math.round(v * 100)}%` : '—' }))), el('tr', {}, el('td', { text: 'ДЗ, балів' }), r.dz.map((v) => el('td', { text: v ? String(v).replace('.', ',') : '—' }))))];
  const pb = el('div');
  ROOT.append(card('sk-people', '👥 Учасники', `Посада й магазин під ПІБ – на ${fmtDate(D.today)}, для звільнених – останні. Наведіть на ПІБ, щоб побачити результати за модулями.`,
    el('div', { class: 'filters-inline part-tools' }, ff('ПІБ працівника', q, 'wide')),
    el('div', { class: 'seg-row' }, seg([['', `Усі · ${Q.length}`], ['yes', `Працюють · ${works}`], ['no', `Не працюють · ${Q.length - works}`]], f.work, (v) => { f.work = v; resetPageState('sk-people'); })), pb));
  makeTable(pb, [
    T('name', 'ПІБ', (r) => r.name, { cell: (r) => el('span', { class: 'link', text: r.name, tip: modTip(r) }) }),
    T('pos', 'Посада', (r) => r.curPos || r.pos), T('store', 'Магазин', (r) => r.curStore || r.store),
    T('reg', 'Регіон', (r) => r.reg), T('y', 'Потік', (r) => r.y, { num: true, sortv: (r) => r.y }),
    T('st', 'Статус', (r) => r.status, { cell: (r) => el('span', { class: 'pill ' + SKS[r.status].cls, text: SK_ONE[r.status], tip: statusTip(SKS, r.status) }), sortv: (r) => Object.keys(SKS).indexOf(r.status) }),
    T('ta', 'Середній тест', (r) => fmtPct(skTest(r)), { num: true, sortv: skTest, cell: (r) => rateCell(skTest(r)), tip: 'sk_ta' }),
    T('da', 'Бали ДЗ', (r) => `${String(skDz(r)).replace('.', ',')} / 70`, { num: true, sortv: skDz, tip: 'sk_da' }),
    T('w', 'Зараз', (r) => (r.work == null ? 'немає в історії' : r.work ? 'працює' : 'не працює'), { sortv: (r) => (r.work ? 0 : 1) }),
  ], list, { sort: 'st', dir: 1, page: 'sk-people' });
  renderFeedback(ROOT, 'SK', f);
}

const SHELL = `
  <div class="lh-head">
    <div class="tabs lh-tabs" role="tablist">
      <div class="lh-switch" role="group" aria-label="Кадровий резерв чи HiPo">
        <button class="tab-btn" role="tab" data-tab="reserve">🎓 Кадровий резерв</button>
        <span class="lh-switch-sep" aria-hidden="true"></span>
        <button class="tab-btn" role="tab" data-tab="pot">🌱 HiPo</button>
      </div>
      <button class="tab-btn" role="tab" data-tab="lhb">📦 Leader Hub БЕК</button>
      <button class="tab-btn" role="tab" data-tab="lh1">🧭 Leader Hub 1.0</button>
      <button class="tab-btn" role="tab" data-tab="lh2">🚀 Leader Hub 2.0</button>
      <button class="tab-btn" role="tab" data-tab="lh3">🏔 Leader Hub 3.0</button>
    </div>
    <div class="lh-side">
      <div class="filter-field" id="ff-reg-side"><label for="f-reg-side">Регіон</label><select id="f-reg-side"></select></div>
      <button class="btn btn-secondary btn-sm lh-gear" id="lh-settings" type="button" title="Налаштування Leader Hub: потоки, дати, учасники" aria-label="Налаштування Leader Hub">⚙️ Налаштування</button>
    </div>
  </div>
  <div class="filters" id="lh-filters">
    <div class="filter-field"><label for="f-reg">Регіон</label><select id="f-reg"></select></div>
    <div class="filter-field wide"><label for="f-store">Магазин</label><select id="f-store"></select></div>
    <div class="filter-field"><label for="f-year">Рік (потік)</label><select id="f-year"></select></div>
    <div class="filter-field" id="ff-prog"><label for="f-prog">Програма</label><select id="f-prog"></select></div>
    <div class="filter-field narrow" id="ff-work"><label>Співробітники</label><div class="tabs small" id="f-work" role="group"><button class="tab-btn" data-v="all">Усі</button><button class="tab-btn active" data-v="work">Працюють</button></div></div>
    <button class="btn btn-secondary btn-sm" id="f-reset">Скинути</button>
  </div>
  <div id="view"></div>`;

// «Кадровий резерв» has only a region filter and always shows people who work
// now; the Leader Hub tabs keep their own filters, restored when coming back.
let lhFilters = null;
const NON_REGION = ['year', 'prog', 'store', 'pos', 'status', 'q', 'workOnly'];
function switchTab(tab) {
  if (tab === state.tab) return;
  const own = (t) => t === 'reserve' || t === 'pot';
  if (own(tab) && own(state.tab)) {
    // region is shared, nothing else to swap
  } else if (own(tab)) {
    lhFilters = Object.fromEntries(NON_REGION.map((k) => [k, state[k]]));
    Object.assign(state, { year: '', prog: '', store: '', pos: '', status: '', q: '', workOnly: true });
  } else if (own(state.tab)) {
    Object.assign(state, lhFilters || { year: '', prog: '', store: '', pos: '', status: '', q: '', workOnly: true });
  } else {
    state.status = ''; state.pos = '';
  }
  state.tab = tab;
  render();
}
function bind() {
  const on = (id, k, reset) => $(id).addEventListener('change', (e) => { state[k] = e.target.value; if (reset) state.store = ''; render(); });
  on('#f-year', 'year'); on('#f-reg', 'reg', true); on('#f-store', 'store'); on('#f-prog', 'prog');
  document.querySelectorAll('#f-work button').forEach((b) => b.addEventListener('click', () => { state.workOnly = b.dataset.v === 'work'; render(); }));
  $('#f-reset').addEventListener('click', () => { Object.assign(partState, { q: '', reg: '', store: '', year: '', pst: '', cur: '' }); Object.assign(state, { year: '', reg: '', store: '', pos: '', prog: '', status: '', q: '', workOnly: true }); render(); });
  if (HOOKS.readOnly) $('#lh-settings').hidden = true; // HR: no stream settings
  else $('#lh-settings').addEventListener('click', () => HOOKS.settings(TAB_PROG[state.tab] || 'LH1'));
  $('#f-reg-side').addEventListener('change', (e) => { state.reg = e.target.value; state.store = ''; render(); });
  ROOT.querySelectorAll('.lh-tabs .tab-btn').forEach((b) => b.addEventListener('click', () => switchTab(b.dataset.tab)));
}

window.LeaderHub = {
  // the pieces for views in other files (kc-managers.js); mount: draw(root) runs on every render()
  kit: { el, T, tile, card, ff, seg, makeTable, rateCell, rateCls, fmtPct, ratio, uniqSorted, MET, C, DARK_SEG, num2, namesList, statusTip, renderFeedback: (root, prog, f, words) => renderFeedback(root, prog, f, words), render: () => render(),
    hideTip() { tipBox().hidden = true; tipTarget = null; },
    mount(rootEl, draw, data) { // data.feedback — for renderFeedback
      if (data) D = data;
      ROOT = rootEl; HOOKS = {}; VIEW = () => draw(rootEl);
      if (!document.getElementById('tip')) document.body.append(el('div', { class: 'tip', id: 'tip', hidden: true, role: 'tooltip' }));
      rootEl.classList.add('lh-root');
      render();
    } },
  // potentials toward a programme who work now — for adding to a new stream
  potentials(prog) {
    if (!D) return [];
    return [...resEntries().values()].filter((e) => e.prog === prog && e.final === 'Потенційний').map((e) => ({ e, p: person(e.pid) }))
      .filter(({ p }) => p.work && p.tab)
      .map(({ e, p }) => ({ tab: p.tab, name: p.name, position: p.cur_pos || '—', store: p.cur_store || '', region: p.cur_reg || '', working: true,
        why: e.manual && e.manual.status === 'Потенційний' ? (e.manual.note || 'відмічено вручну') : `${PROG[e.last.prog]} · ${e.last.year}: ${e.last.status}` }))
      .sort((a, b) => a.name.localeCompare(b.name, 'uk'));
  },
  // data: /api/reserve; hooks: { newStream(prog), addParticipant(prog, year), deleteStream(prog, year), setStatus(part, status), removeParticipant(part, name) }
  mount(rootEl, data, hooks) {
    VIEW = null; D = data; PEOPLE = data.people; ROOT = rootEl; HOOKS = hooks; RES = null;
    END = {};
    START = {};
    (data.streams || []).forEach((s) => { if (s.date_end) END[s.program + s.year] = s.date_end; if (s.date_start) START[s.program + s.year] = s.date_start; });
    if (!document.getElementById('tip')) document.body.append(el('div', { class: 'tip', id: 'tip', hidden: true, role: 'tooltip' }));
    rootEl.classList.add('lh-root');
    rootEl.innerHTML = SHELL;
    bind();
    render();
  },
  // «Skills HUB» (FEED +): data — /api/skills
  skills(rootEl, data) {
    D = data; PEOPLE = {}; RES = null; ROOT = rootEl; HOOKS = {}; VIEW = renderSkills;
    if (!document.getElementById('tip')) document.body.append(el('div', { class: 'tip', id: 'tip', hidden: true, role: 'tooltip' }));
    rootEl.classList.add('lh-root');
    render();
  },
  skillsOverview: (data) => {
    const last = Math.max(...data.rows.map((r) => r.y)), of = (y) => skStats(data.rows.filter((r) => r.y === y), data.feedback, String(y));
    return { y: last, now: of(last), was: data.rows.some((r) => r.y === last - 1) ? of(last - 1) : null };
  },
  // fresh data after an edit: re-render in place, same tab / filters / scroll
  update(data) {
    D = data; PEOPLE = data.people; RES = null;
    END = {};
    START = {};
    (data.streams || []).forEach((s) => { if (s.date_end) END[s.program + s.year] = s.date_end; if (s.date_start) START[s.program + s.year] = s.date_start; });
    const y = window.scrollY;
    const scrolls = [...ROOT.querySelectorAll('.table-scroll')].map((n) => n.scrollTop);
    render();
    ROOT.querySelectorAll('.table-scroll').forEach((n, i) => { if (scrolls[i]) n.scrollTop = scrolls[i]; });
    window.scrollTo(0, y);
  },
  // keep filters / tab when re-mounting after an edit
  setYear(y) { state.year = String(y); },
  // «Огляд» роздрібу: the tab's headline numbers for the whole network, no filters —
  // «Доступно зараз» (кадровий резерв / потенційні) and «Покриття вакансій HiPo»
  overview(data) {
    if (D !== data) {
      D = data; PEOPLE = data.people; RES = null; END = {}; START = {};
      (data.streams || []).forEach((s) => { if (s.date_end) END[s.program + s.year] = s.date_end; if (s.date_start) START[s.program + s.year] = s.date_start; });
    }
    const keep = { year: state.year, reg: state.reg, store: state.store, pos: state.pos, prog: state.prog, q: state.q };
    Object.assign(state, { year: '', reg: '', store: '', pos: '', prog: '', q: '' });
    try {
      const base = reserveBase();
      const from = new Date(D.today); from.setFullYear(from.getFullYear() - VAC_YEARS);
      const since = from.toISOString().slice(0, 10);
      const KINDS = ['Звільнення', 'Пониження', 'Підвищення', 'Перехід поза магазини'];
      const lv = D.leaves.filter((l) => KINDS.includes(l.kind) && l.d >= since && l.d <= D.today);
      return ['Директор', 'Заступник', 'Товарознавець'].map((grp) => {
        const prog = GRP_PROG[grp];
        const res = base.filter((x) => x.prog === prog && x.av === 'КР').length;
        const pot = potRows(prog).length;
        const vac = perYear(lv.filter((l) => l.grp === grp).length);
        return { grp, res, pot, vac, cov: lv.some((l) => l.grp === grp) ? ratio(res + pot, vac) : null };
      });
    } finally { Object.assign(state, keep); }
  },
};
})();
