/* КЦ → FEED DAILY → «Навчання керівників» (/api/kc-managers, kc_managers.py).
   Built on the pieces of reserve.js (LeaderHub.kit). renderKcManagersView() is
   called from refreshAll() in app.js, kcManagersOverview() — from home.js. */
(() => {
'use strict';
const K = LeaderHub.kit;
const { el, T, tile, card, ff, seg, makeTable, rateCell, rateCls, fmtPct, ratio, uniqSorted } = K;
const PASS = 85; // pass mark of the topic tests, %
Object.assign(K.MET, {
  km_n: ['Керівників у програмі', 'Керівники, координатори й супервізори КЦ у списку навчання', 'Рахуємо тих, кому призначено хоча б одну з вибраних тем.'],
  km_m: ['Вивчення матеріалів', 'Середній % вивчення / Призначені теми', 'Не розпочаті матеріали – 0%. Теми, яких немає в програмі людини, не рахуються.'],
  km_t: ['Залученість у тести', 'Складали тест / Призначені теми', 'Тест складено, якщо результат понад 0%.'],
  km_s: ['Середній бал тесту', 'Середній результат тих, хто складав тест', `Без 0% за нескладені тести. Прохідний бал – ${PASS}%.`],
  km_w: ['Відвідування воркшопів', 'Були на воркшопі / Призначені теми', 'Офлайн і онлайн разом.'],
});
const f = { year: '', dept: '', topic: '', name: '', chart: 'm' };
let D = null;

const taken = (r) => r.s > 0;
function stats(rows) {
  const s = rows.filter(taken), sum = (a, k) => a.reduce((x, r) => x + (r[k] || 0), 0), n = rows.length;
  return { n: new Set(rows.map((r) => r.name)).size, cnt: n, m: n ? sum(rows, 'm') / n / 100 : null, taken: s.length, t: ratio(s.length, n),
    s: s.length ? sum(s, 's') / s.length / 100 : null, ws: sum(rows, 'w'), w: ratio(sum(rows, 'w'), n),
    off: ratio(rows.filter((r) => r.f === 'offline').length, n), on: ratio(rows.filter((r) => r.w && r.f !== 'offline').length, n) };
}
// held topics only: a planned one nobody has touched yet is not a zero
function heldRows(data, year) {
  const R = data.rows.filter((r) => String(r.y) === String(year));
  const held = new Set(R.filter((r) => r.m > 0 || r.s > 0 || r.w).map((r) => r.t));
  return R.filter((r) => held.has(r.t));
}
// ⭐ over all the person's topics of the year, whatever the filters
function star(own, total) {
  const why = [], avg = own.reduce((a, r) => a + (r.s || 0), 0) / own.length, ws = own.filter((r) => r.w).length;
  if (own.every((r) => r.m >= 100) && avg >= 80) why.push(`Усі матеріали на 100%, середній тест ${fmtPct(avg / 100)}`);
  if (ws === own.length || (own.length === total && ws >= total - 1)) why.push(`Воркшопи: ${ws} з ${own.length}`);
  return why;
}
const scoreCell = (v) => el('span', { class: 'cell ' + (v == null ? 'c-none' : v * 100 >= PASS ? 'c-good' : v >= 0.7 ? 'c-yellow' : 'c-red'), text: fmtPct(v) });
const scoreCls = (v) => (v == null ? '' : v * 100 >= PASS ? 'v-good' : v >= 0.7 ? 'v-yellow' : 'v-red');

function draw(root) {
  destroyChart('kcManagers');
  root.replaceChildren(); K.hideTip();
  if (!D.rows.length) {
    root.append(el('div', { class: 'empty-state' }, el('h2', { text: 'Навчання керівників' }), el('p', { text: 'Даних ще немає. Їх можна завантажити через «Завантажити дані вручну» (файл kc-managers.html).' })));
    return;
  }
  const years = uniqSorted(D.rows.map((r) => String(r.y)));
  if (!years.includes(f.year)) f.year = years[years.length - 1];
  const Y = heldRows(D, f.year), topics = D.topics.filter((t) => String(t.y) === f.year && Y.some((r) => r.t === t.t));
  const title = (t) => `Тема ${t.t}. ${t.title}`;
  const is = (r, skip) => (skip === 'dept' || !f.dept || r.dept === f.dept) && (skip === 'topic' || !f.topic || String(r.t) === f.topic) && (!f.name || r.name === f.name);
  const P = Y.filter((r) => is(r)), m = stats(P);
  const set = (k, v) => { f[k] = v; if (k === 'year') f.topic = f.name = ''; if (k === 'dept') f.name = ''; resetPageState('km-people'); K.render(); };
  const sel = (label, k, all, opts, cls) => ff(label, el('select', { 'aria-label': label, onchange: (e) => set(k, e.target.value) },
    all ? el('option', { value: '', text: all }) : null, opts.map(([v, l]) => el('option', { value: v, text: l, selected: v === f[k] || null }))), cls);
  const same = (a) => a.map((v) => [v, v]);
  root.append(el('div', { class: 'filters' },
    sel('Рік', 'year', '', same(years)), sel('Відділ', 'dept', 'Усі відділи', same(uniqSorted(Y.map((r) => r.dept)))),
    sel('Тема', 'topic', 'Усі теми', topics.map((t) => [String(t.t), title(t)]), 'wide'),
    sel('Співробітник', 'name', 'Усі співробітники', same(uniqSorted(Y.filter((r) => !f.dept || r.dept === f.dept).map((r) => r.name))), 'wide'),
    el('button', { class: 'btn btn-secondary btn-sm', type: 'button', text: 'Скинути', onclick: () => { Object.assign(f, { dept: '', topic: '', name: '' }); resetPageState('km-people'); K.render(); } })));
  root.append(el('div', { class: 'kpi-grid k5' },
    tile(String(m.n), '👔 Керівників у програмі', f.topic ? 'призначено тему' : `проведено тем: ${topics.length}`, null, 'km_n'),
    tile(fmtPct(m.m), '📚 Вивчення матеріалів', 'середнє за призначеними темами', rateCls(m.m), 'km_m'),
    tile(fmtPct(m.t), '📝 Залученість у тести', `складено ${m.taken} з ${m.cnt}`, rateCls(m.t), 'km_t'),
    tile(fmtPct(m.s), '🎯 Середній бал тесту', `прохідний ${PASS}%`, scoreCls(m.s), 'km_s'),
    tile(fmtPct(m.w), '🤝 Відвідування воркшопів', `відвідано ${m.ws} з ${m.cnt}`, rateCls(m.w), 'km_w')));

  const byTopic = topics.map((t) => Object.assign({ topic: t }, stats(Y.filter((r) => r.t === t.t && is(r, 'topic')))));
  const canvas = el('canvas');
  root.append(card('km-chart', '📈 Динаміка за темами', 'Фільтр теми тут не діє, решта фільтрів діють.',
    el('div', { class: 'seg-row' }, seg([['m', 'Матеріали'], ['t', 'Тести'], ['w', 'Воркшопи']], f.chart, (v) => { f.chart = v; })),
    el('div', { class: 'km-chart' }, canvas)));
  drawChart(canvas, byTopic);

  const cols = [
    T('m', 'Матеріали', (r) => fmtPct(r.m), { num: true, sortv: (r) => r.m, cell: (r) => rateCell(r.m), tip: 'km_m' }),
    T('t', 'Тести', (r) => fmtPct(r.t), { num: true, sortv: (r) => r.t, cell: (r) => rateCell(r.t), tip: 'km_t' }),
    T('s', 'Бал тесту', (r) => fmtPct(r.s), { num: true, sortv: (r) => r.s, cell: (r) => scoreCell(r.s), tip: 'km_s' }),
    T('w', 'Воркшопи', (r) => fmtPct(r.w), { num: true, sortv: (r) => r.w, cell: (r) => rateCell(r.w), tip: 'km_w' })];
  const mark = (k, v) => (r) => (f[k] ? (f[k] === v(r) ? 'selected-row' : 'faded-row') : null);
  const toggle = (k, v) => (r) => set(k, f[k] === v(r) ? '' : v(r));
  const tb = el('div'), db = el('div'), pb = el('div');
  const tid = (r) => String(r.topic.t), did = (r) => r.d;
  makeTable(tb, [T('topic', 'Тема', (r) => title(r.topic), { wrap: true, sortv: (r) => r.topic.t }), T('when', 'Коли', (r) => r.topic.when || '', { sortv: (r) => r.topic.t }),
    T('n', 'Призначено', (r) => r.n, { num: true, sortv: (r) => r.n }), ...cols], byTopic, { sort: 'topic', dir: 1, onRow: toggle('topic', tid), rowCls: mark('topic', tid) });
  root.append(card('km-topics', '🗂 За темами', 'Натисніть на тему, щоб застосувати фільтр; ще раз – щоб зняти.', tb));
  const R = Y.filter((r) => is(r, 'dept'));
  makeTable(db, [T('d', 'Відділ', did, { wrap: true }), T('n', 'Керівників', (r) => r.n, { num: true, sortv: (r) => r.n, tip: 'km_n' }), ...cols],
    uniqSorted(R.map((r) => r.dept)).map((d) => Object.assign({ d }, stats(R.filter((r) => r.dept === d)))), { sort: 'm', dir: -1, onRow: toggle('dept', did), rowCls: mark('dept', did) });
  root.append(card('km-depts', '🏢 За відділами', 'Натисніть на відділ, щоб застосувати фільтр; ще раз – щоб зняти.', db));

  const people = uniqSorted(P.map((r) => r.name)).map((name) => {
    const own = Y.filter((r) => r.name === name);
    return Object.assign({ name, own, star: star(own, topics.length), part: own.length < topics.length }, own[0] && { pos: own[0].pos, unit: own[0].unit, late: own[0].late }, stats(P.filter((r) => r.name === name)));
  });
  const p0 = (v) => (v > 0 ? `${String(Math.round(v * 10) / 10).replace('.', ',')}%` : '—');
  const tip = (r) => () => [el('b', { text: r.name }), el('div', { class: 'muted', text: [r.pos, r.unit].filter(Boolean).join(' · ') }),
    r.star.length ? el('div', { text: `⭐ ${r.star.join('. ')}` }) : null, r.part ? el('div', { text: `Не всі теми: ${r.late || `${r.own.length} з ${topics.length}`}` }) : null,
    el('table', { class: 'sk-mod' }, el('tr', {}, ['Тема', 'Матеріали', 'Тест', 'Воркшоп'].map((h) => el('th', { text: h }))),
      topics.map((t) => { const x = r.own.find((o) => o.t === t.t); return el('tr', {}, el('td', { text: `${t.t}. ${t.title}` }),
        x ? [el('td', { text: p0(x.m) }), el('td', { text: p0(x.s) }), el('td', { text: !x.w ? '—' : x.f === 'offline' ? 'офлайн' : 'онлайн' })] : el('td', { colspan: 3, class: 'muted', text: 'не в програмі' })); }))];
  makeTable(pb, [
    T('name', 'ПІБ', (r) => r.name, { cell: (r) => el('span', {}, el('span', { class: 'link', text: r.name, tip: tip(r) }), r.star.length ? ' ⭐' : '', r.part ? el('span', { class: 'km-part', text: 'не всі теми', tip: tip(r) }) : null) }),
    T('pos', 'Посада', (r) => r.pos), T('store', 'Відділ', (r) => r.unit),
    cols[0], T('t', 'Пройдені тести', (r) => `${r.taken} з ${r.cnt}`, { num: true, sortv: (r) => r.t, tip: 'km_t' }), cols[2],
    T('w', 'Воркшопи', (r) => `${r.ws} з ${r.cnt}`, { num: true, sortv: (r) => r.w, tip: 'km_w' }),
  ], people, { sort: 'name', dir: 1, page: 'km-people' });
  root.append(card('km-people', '👥 Співробітники', '⭐ – усі матеріали на 100% і середній тест від 80%, або відвідано всі воркшопи (для тих, хто проходив усі теми, – щонайменше всі, крім одного). Наведіть на ПІБ, щоб побачити результати за темами.', pb));
}

function drawChart(canvas, rows) {
  const p = (k) => rows.map((r) => (r[k] == null ? null : Math.round(r[k] * 1000) / 10));
  const ds = (label, k, color, o) => Object.assign({ label, data: p(k), backgroundColor: color, borderRadius: 6, maxBarThickness: 46 }, o);
  const sets = f.chart === 'm' ? [ds('Вивчення матеріалів, %', 'm', '#2abd13')]
    : f.chart === 't' ? [ds('Залученість у тести, %', 't', '#2abd13'), ds('Середній бал тесту, %', 's', '#5f6666')]
      : [ds('Офлайн, %', 'off', '#2abd13', { stack: 'w' }), ds('Онлайн, %', 'on', '#a5dc9a', { stack: 'w' })];
  state.charts.kcManagers = new Chart(canvas, {
    type: 'bar', data: { labels: rows.map((r) => `Тема ${r.topic.t}`), datasets: sets },
    options: {
      responsive: true, maintainAspectRatio: false, animation: false, interaction: { mode: 'index', intersect: false },
      scales: { x: { stacked: f.chart === 'w', grid: { display: false } }, y: { stacked: f.chart === 'w', min: 0, max: 100, ticks: { callback: (v) => `${v}%` } } },
      plugins: { legend: { position: 'bottom', labels: { boxWidth: 12, font: { size: 11 } } }, tooltip: { callbacks: {
        title: (i) => `Тема ${rows[i[0].dataIndex].topic.t}. ${rows[i[0].dataIndex].topic.title}`,
        footer: (i) => { const r = rows[i[0].dataIndex]; return f.chart === 'w' ? `Разом: ${fmtPct(r.w)} (${r.ws} з ${r.cnt})` : f.chart === 't' ? `Складено ${r.taken} з ${r.cnt}` : `Призначено: ${r.cnt}`; } } } },
    },
  });
}

window.renderKcManagersView = async function renderKcManagersView() {
  const area = document.getElementById('content-area');
  if (!state.kcManagers) {
    area.innerHTML = '<div class="card"><span class="spinner"></span> Завантаження…</div>';
    state.kcManagers = await api('/api/kc-managers');
    if (!isKc() || state.tab !== 'overall' || state.kcDaily !== 'leaders') return; // the user moved on
  }
  D = state.kcManagers;
  area.innerHTML = `<div class="last-updated-note">${D.uploadedAt ? `Дані відділу навчання: ${fmtUploadedAt(D.uploadedAt)}` : ''}</div><div id="km-root"></div>`;
  K.mount(document.getElementById('km-root'), draw);
};
window.kcManagersOverview = (data) => {
  if (!data.rows.length) return null;
  const y = Math.max(...data.rows.map((r) => r.y));
  return Object.assign({ y, topics: new Set(heldRows(data, y).map((r) => r.t)).size }, stats(heldRows(data, y)));
};
// `const DATA = {…}` of the training team's page: cut out as text and parsed as
// JSON (the page's code is never run); only the needed fields go to the server
window.parseKcManagersFile = async function parseKcManagersFile(file) {
  const bad = new Error(`«${file.name}» – не файл навчання керівників КЦ (kc-managers.html)`);
  const s = await file.text(), at = s.search(/const\s+DATA\s*=\s*\{/);
  if (at < 0) throw bad;
  const from = s.indexOf('{', at); let depth = 0, str = false, to = -1;
  for (let i = from; i < s.length && to < 0; i++) {
    const c = s[i];
    if (str) { if (c === '\\') i++; else if (c === '"') str = false; } else if (c === '"') str = true;
    else if (c === '{') depth++; else if (c === '}' && !--depth) to = i + 1;
  }
  let d; try { d = JSON.parse(s.slice(from, to)); } catch { throw bad; }
  const pick = (a, keys) => (Array.isArray(a) ? a : []).map((x) => Object.fromEntries(keys.map((k) => [k, x[k]])));
  return { topics: pick(d.topics, ['y', 't', 'title', 'when']), people: pick(d.people, ['n', 'tab', 'dept', 'unit', 'pos', 'late']), rows: pick(d.rows, ['y', 't', 'n', 'm', 's', 'w', 'f']) };
};
})();
