/* «Стартове навчання» КЦ — newcomers: Feed «Наставництво Контакт-Центр»
   collected by the sync, the customer's training groups 2022–…, BI
   «Ефективність стажерів КЦ» and adaptation statuses set by hand. Fed by
   /api/kc-start (kc_start.dataset); rendered by renderKcStartView(), called
   from refreshAll() in app.js when the КЦ unit's «Стартове навчання» tab is open. */
(() => {
'use strict';
const esc = (s) => escapeHtml(s == null ? '' : String(s));
const fmtD = (s) => (!s ? '' : s.length === 7 ? `${s.slice(5, 7)}.${s.slice(0, 4)}` : `${s.slice(8, 10)}.${s.slice(5, 7)}.${s.slice(0, 4)}`);
const num1 = (v) => (Math.round(v * 10) / 10).toFixed(1).replace('.', ',');
const fmtPct = (v) => (v == null || Number.isNaN(v) ? '—' : `${num1(v)}%`);
const avg = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);
const cmp = (a, b) => (a == null ? 1 : b == null ? -1 : typeof a === 'number' && typeof b === 'number' ? a - b
  : String(a).localeCompare(String(b), 'uk', { numeric: true }));
const cls = (v) => (v == null ? 'c-none' : v >= 80 ? 'c-good' : v >= 60 ? 'c-yellow' : 'c-red');
const cell = (v) => (v == null ? '<span class="muted">—</span>' : `<span class="pill cell ${cls(v)}">${fmtPct(v)}</span>`);
const chip = (text, c) => `<span class="pill cell ${c}">${esc(text)}</span>`;

// the customer's rules
const BI_DEPTS = ['Групи продажу', 'СПП']; // their adaptation status comes from BI
const HIST_DEPT = { 'Група продажу': 'Групи продажу', Чат: 'Чат і соц. медіа', Оранж: 'Оранж (складні замовлення)', Скарги: 'Відділ підтримки', СПП: 'СПП' };
const DEPTS = ['Групи продажу', 'Оранж (складні замовлення)', 'Відділ підтримки', 'Чат і соц. медіа', 'Безготівкові оплати', 'СПП'];

let D = null;
const ui = { year: null, dept: '', tr: 'all', sort: {} };

function canEdit() { return state.role === 'admin' || ['kc', 'kc_lead'].includes(state.role); }

function monthsSince(iso) { return iso ? (new Date(D.today) - new Date(iso)) / (86400000 * 30.4) : 0; }
function stage(t) {
  const m = monthsSince(t.start);
  if (m < 1) return ['Навчання', 1];
  if (m < 2) return ['1-й місяць роботи', 2];
  if (m < 3) return ['2-й місяць роботи', 3];
  return ['Адаптацію завершено', 4];
}
function bestFs(t) { const x = (t.fs || []).filter((r) => r.score > 0); return x.length ? x.reduce((a, b) => (b.score > a.score ? b : a)) : null; }
const isGone = (t) => !t.active || (t.st && t.st.status === 'Звільнений під час стажування');

function tile(value, label, sub, colored) {
  const v = typeof value === 'number' ? fmtPct(value) : esc(value ?? '—');
  return `<div class="kpi-tile"><div class="kpi-value ${colored && typeof value === 'number' ? `kcs-${cls(colored === 'rev' ? 100 - value : value)}` : ''}">${v}</div><div class="kpi-label">${esc(label)}</div>${sub ? `<div class="kpi-sub">${esc(sub)}</div>` : ''}</div>`;
}
function card(title, note, body, extra) {
  return `<div class="card"><div class="kcs-card-head"><h3>${esc(title)}</h3>${extra || ''}</div>${note ? `<p class="small-note">${esc(note)}</p>` : ''}${body}</div>`;
}
function stackBar(parts) {
  const total = parts.reduce((s, p) => s + (p.n || 0), 0);
  if (!total) return '<p class="muted">Немає даних</p>';
  return `<div class="kcs-stack">${parts.map((p) => (p.n ? `<i style="width:${(p.n / total) * 100}%;background:${p.c}" title="${esc(p.label)}: ${p.n}"></i>` : '')).join('')}</div>
    <div class="kcs-legend">${parts.map((p) => `<span><b style="background:${p.c}"></b>${esc(p.label)} <strong>${p.n || 0}</strong> <span class="muted">${fmtPct(((p.n || 0) / total) * 100)}</span></span>`).join('')}</div>`;
}
// cols: [{key, label, val(row), html(row)}]; sortable by a header click
function table(id, cols, rows, def, limit) {
  const s = ui.sort[id] || def;
  const col = cols.find((c) => c.key === s.key) || cols[0];
  const sorted = rows.slice().sort((a, b) => cmp(col.val(a), col.val(b)) * s.dir);
  const shown = limit && !ui.sort[`${id}:all`] ? sorted.slice(0, limit) : sorted;
  return `<div class="table-scroll"><table class="data-table"><thead><tr>${cols.map((c) => `<th class="sortable" data-sort="${id}|${c.key}">${esc(c.label)}${c.key === col.key ? (s.dir > 0 ? ' ▲' : ' ▼') : '<span class="arr idle"> ⇅</span>'}</th>`).join('')}</tr></thead>
    <tbody>${shown.map((r) => `<tr>${cols.map((c) => `<td>${c.html ? c.html(r) : esc(c.val(r) ?? '—')}</td>`).join('')}</tr>`).join('') || `<tr><td colspan="${cols.length}" class="muted">Немає даних</td></tr>`}</tbody></table></div>
    ${shown.length < sorted.length ? `<button class="btn btn-secondary btn-sm" data-showall="${id}">Показати всі ${sorted.length}</button>` : ''}`;
}

/* ---------- groups (history) ---------- */
function histStats(list) {
  const pass = D.pass;
  const done = list.filter((h) => h.st === 'Завершив'); const drop = list.filter((h) => h.st === 'Відтік');
  const sc = list.filter((h) => h.score != null).map((h) => h.score);
  const ment = list.filter((h) => h.mentor === 'Так' || h.mentor === 'Ні');
  const noTest = (h) => h.src && h.score == null; // СПП (BI / Feed) has no final test: out of the success rate
  const succ = done.filter((h) => h.score != null && h.score >= pass).length;
  const dT = done.filter((h) => !noTest(h)).length; const drT = drop.filter((h) => !noTest(h)).length;
  const closed = done.length + drop.length;
  return {
    n: list.length, sets: new Set(list.map((h) => h.set_date)).size, done: done.length, drop: drop.length, succ,
    low: dT - succ, spp: done.length - dT, succR: dT + drT ? (succ / (dT + drT)) * 100 : null,
    compl: closed ? (done.length / closed) * 100 : null,
    score: avg(sc), pass: sc.length ? (sc.filter((x) => x >= pass).length / sc.length) * 100 : null, tested: sc.length,
    mentor: ment.length ? (ment.filter((h) => h.mentor === 'Так').length / ment.length) * 100 : null,
    studying: list.filter((h) => h.st === 'Навчається').length, dropL: drop,
  };
}
const groupBy = (list, f) => list.reduce((g, x) => { const k = f(x) || '—'; (g[k] = g[k] || []).push(x); return g; }, {});
const histOf = (ignoreYear) => D.groups.filter((h) => (ignoreYear || ui.year === 'all' || h.y === ui.year) && (!ui.dept || HIST_DEPT[h.dir] === ui.dept));
const progress = (v) => (v == null ? '<span class="muted">—</span>' : `<span class="kcs-bar"><i style="width:${Math.min(100, v)}%"></i></span> ${fmtPct(v)}`);

function renderHist() {
  const L = histOf(); const s = histStats(L); const pass = D.pass;
  const tiles = `<div class="kpi-grid kcs-5">
    ${tile(String(s.n), 'Розпочали навчання', `${s.sets} наборів · середня група ${s.sets ? num1(s.n / s.sets) : '—'}`)}
    ${tile(s.succR, '% Успішно завершили', `успішно (тест ≥ ${pass}%) ${s.succ} · нижче ${pass}% або без тесту ${s.low} · звільнені ${s.drop}${s.studying ? ` · навчаються ${s.studying}` : ''}${s.spp ? ` · СПП без тесту ${s.spp}` : ''}`, true)}
    ${tile(s.score, 'Середній бал тесту', `${s.tested} стажерів з результатом`, true)}
    ${tile(s.pass, 'Pass rate', `бал не нижче ${pass}%`, true)}
    ${tile(s.mentor, 'З наставником', 'частка із закріпленим наставником (з 2024 р.)', true)}
  </div>`;
  const all = histOf(true);
  const years = [...new Set(D.groups.map((h) => h.y))].sort();
  const yTable = table('histY', [
    { key: 'y', label: 'Рік', val: (r) => r.y, html: (r) => `<b>${r.y}</b>` },
    { key: 'sets', label: 'Наборів', val: (r) => r.sets },
    { key: 'n', label: 'Розпочали', val: (r) => r.n },
    { key: 'done', label: 'Завершили', val: (r) => r.done },
    { key: 'drop', label: 'Відтік', val: (r) => r.drop },
    { key: 'compl', label: 'Completion rate', val: (r) => r.compl, html: (r) => progress(r.compl) },
    { key: 'succ', label: 'Успішно', val: (r) => r.succR, html: (r) => `${r.succ} <span class="muted">· ${fmtPct(r.succR)}</span>` },
    { key: 'low', label: `Нижче ${pass}%`, val: (r) => r.low },
    { key: 'score', label: 'Сер. бал', val: (r) => r.score, html: (r) => cell(r.score) },
    { key: 'pass', label: 'Pass rate', val: (r) => r.pass, html: (r) => cell(r.pass) },
    { key: 'm', label: 'З наставником', val: (r) => r.mentor, html: (r) => (r.mentor == null ? '<span class="muted">н/д</span>' : fmtPct(r.mentor)) },
  ], years.map((y) => ({ y, ...histStats(all.filter((h) => h.y === y)) })), { key: 'y', dir: 1 });
  const dTable = table('histD', [
    { key: 'd', label: 'Напрям', val: (r) => r[0] },
    { key: 'n', label: 'Розпочали', val: (r) => r[1].length },
    { key: 'c', label: 'Completion rate', val: (r) => histStats(r[1]).compl, html: (r) => progress(histStats(r[1]).compl) },
    { key: 's', label: 'Сер. бал', val: (r) => histStats(r[1]).score, html: (r) => cell(histStats(r[1]).score) },
    { key: 'p', label: 'Pass rate', val: (r) => histStats(r[1]).pass, html: (r) => cell(histStats(r[1]).pass) },
  ], Object.entries(groupBy(L, (h) => h.dir)), { key: 'n', dir: -1 });
  const rTable = table('histR', [
    { key: 'r', label: 'Причина відтоку', val: (r) => r[0] },
    { key: 'n', label: 'Осіб', val: (r) => r[1].length },
    { key: 'i', label: 'Ініціатор', val: (r) => r[1].filter((h) => h.init === 'Компанія').length, html: (r) => `стажер ${r[1].filter((h) => h.init === 'Стажер').length} · компанія ${r[1].filter((h) => h.init === 'Компанія').length}` },
  ], Object.entries(groupBy(s.dropL, (h) => h.reason || 'Причина не вказана')), { key: 'n', dir: -1 });
  const fTable = table('histF', [
    { key: 'f', label: 'Формат роботи', val: (r) => r[0] },
    { key: 'n', label: 'Розпочали', val: (r) => r[1].length },
    { key: 'c', label: 'Completion rate', val: (r) => histStats(r[1]).compl, html: (r) => progress(histStats(r[1]).compl) },
    { key: 's', label: 'Сер. бал', val: (r) => histStats(r[1]).score, html: (r) => cell(histStats(r[1]).score) },
  ], Object.entries(groupBy(L.filter((h) => h.fmt), (h) => h.fmt)), { key: 'n', dir: -1 });
  const result = (h) => (h.st === 'Відтік' ? chip('Звільнений', 'c-red') : h.st === 'Навчається' ? chip('Навчається', 'c-yellow')
    : h.score != null && h.score >= pass ? chip('Успішно', 'c-good') : h.src ? chip('Завершив', 'c-none') : chip(`Нижче ${pass}% / без тесту`, 'c-yellow'));
  const pTable = table('histP', [
    { key: 'n', label: 'Стажер', val: (h) => h.name, html: (h) => `${esc(h.name)}<div class="small-note">${esc(h.dir)}${h.grp ? ` · ${esc(h.grp)}` : ''}</div>` },
    { key: 'set', label: 'Набір', val: (h) => h.set_date, html: (h) => fmtD(h.set_date) || '—' },
    { key: 'm', label: 'Наставник', val: (h) => h.mentor },
    { key: 'sc', label: 'Бал тесту', val: (h) => h.score, html: (h) => cell(h.score) },
    { key: 'st', label: 'Результат', val: (h) => (h.st === 'Відтік' ? 2 : h.st === 'Навчається' ? 3 : h.score != null && h.score >= pass ? 0 : 1), html: result },
    { key: 'r', label: 'Причина відтоку', val: (h) => h.reason_d || h.reason, html: (h) => `<span class="small-note">${esc(h.reason_d || h.reason || '')}${h.init ? ` <span class="muted">· ініціатор: ${esc(h.init.toLowerCase())}</span>` : ''}</span>` },
    { key: 'f', label: 'Формат', val: (h) => h.fmt || null },
  ], L, { key: 'set', dir: 1 }, 30);
  const yr = ui.year;
  return card(`👥 Групи навчання · ${yr === 'all' ? `${years[0]}–${years[years.length - 1]}` : yr}`,
    yr !== 'all' && Number(yr) < 2025 ? `Історичні дані: успішність визначено за підсумковим тестом (≥ ${pass}%).` : '', tiles)
    + (yr === 'all' ? card('📅 Наскрізна статистика по роках', '', yTable) : '')
    + `<div class="grid-2">${card('🧭 За напрямами', '', dTable)}${card('🚪 Причини відтоку під час навчання', '', rTable)}</div>`
    + card('💻 Онлайн і офлайн', '', fTable)
    + (yr !== 'all' && yr !== '2026' ? card(`🌱 Стажери ${yr}`, 'Облік груп навчання: набір, наставник, бал підсумкового тесту, результат і причина відтоку.', pTable) : '');
}

/* ---------- 2026: Feed ---------- */
function manualStats(list) {
  let ok = 0; let fail = 0; let pending = 0;
  list.forEach((t) => {
    const s = t.st;
    if (!s || !s.status || BI_DEPTS.includes(t.dept)) return;
    if ((s.status === 'Успішно' || s.status === 'Неуспішно') && !(s.mgr && s.hr)) { pending++; return; }
    if (s.status === 'Успішно') ok++;
    if (s.status === 'Неуспішно') fail++;
  });
  return { ok, fail, pending };
}

function renderFeed() {
  const list = D.trainees.filter((t) => !ui.dept || t.dept === ui.dept);
  const active = list.filter((t) => t.active);
  const gone = list.filter((t) => !t.active);
  const tests = list.map(bestFs).filter(Boolean);
  const bi = D.bi || {};
  const man = manualStats(list);
  const bs = bi.success || 0; const bf = bi.fail || 0;
  const succ = bs + bf + man.ok + man.fail ? ((bs + man.ok) / (bs + bf + man.ok + man.fail)) * 100 : null;
  const cs = D.csat;
  const csat = cs.n ? ((cs.dist[3] + cs.dist[4]) / cs.n) * 100 : null;
  const first = list.map((t) => t.start).filter(Boolean).sort()[0];
  const tiles = `<div class="kpi-grid kcs-3">
    ${tile(String(list.length), 'Стажерів у стартових програмах', `${first ? `призначено з ${fmtD(first)} · ` : ''}зараз в адаптації ${active.filter((t) => stage(t)[1] < 4).length}, завершили ${active.filter((t) => stage(t)[1] === 4).length}`)}
    ${tile(list.length ? (gone.length / list.length) * 100 : null, 'Звільнені під час стажування', `${gone.length} осіб без посади у Feed`, 'rev')}
    ${tile(avg(tests.map((r) => r.score)), 'Підсумковий тест (FS)', `середній бал · ${tests.length} складених тестів`, true)}
    ${tile(csat, 'CSAT навчання (новачків)', `оцінки 4–5 · ${cs.n} відповідей`, true)}
    ${tile(succ, '% Успішність новачків', `BI ${bs} з ${bs + bf}${man.ok + man.fail ? ` + ручні ${man.ok} з ${man.ok + man.fail}` : ''}${man.pending ? ` · чекають погодження ${man.pending}` : ''}`, true)}
    ${tile(bi.fired, '% Плинність новачків', 'BI «Ефективність стажерів КЦ», за весь період', 'rev')}
  </div>`;
  const biEdit = canEdit() ? '<button class="btn btn-secondary btn-sm" id="kcs-bi-edit">✏️ Внести BI</button>' : '';
  const biCard = card('📊 BI «Ефективність стажерів КЦ»: групи продажу і СПП',
    D.bi ? `Статус адаптації ${bi.trainees ?? '—'} стажерів за весь період${bi.asOf ? ` (станом на ${fmtD(bi.asOf)})` : ''}. Успішність = успіх / (успіх + не успіх); хто не завершив стажування, не враховується. Цифри вносяться вручну зі звіту BI у Feed.` : 'Цифри ще не внесено: вони вносяться вручну зі звіту BI у Feed («КЦ звіти»).',
    stackBar([{ label: 'Успіх', n: bi.success, c: 'var(--color-green, #2abd13)' }, { label: 'Не успіх', n: bi.fail, c: 'var(--color-red, #e5342a)' }, { label: 'Не завершив стажування', n: bi.notFinished, c: '#dadada' }]), biEdit);
  const csatCard = card('😊 CSAT новачків: «Оціни від 1 до 5, наскільки навчальний матеріал був зручним, зрозумілим, доступним»',
    `Форма Feed «${cs.form}», ${cs.n} відповідей. CSAT = частка оцінок 4–5. Нові відповіді підтягуються з Feed при оновленні${cs.since ? ` (після ${fmtD(cs.since)})` : ''}.`,
    stackBar([5, 4, 3, 2, 1].map((s, i) => ({ label: String(s), n: cs.dist[s - 1], c: ['#2abd13', '#8fdc80', '#f0b400', '#fc5e0f', '#e5342a'][i] }))));
  const byProg = {};
  list.forEach((t) => { const b = (byProg[t.prog || '—'] = byProg[t.prog || '—'] || { n: 0, a: 0, tests: [] }); b.n++; if (t.active) b.a++; const f = bestFs(t); if (f) b.tests.push(f.score); });
  const progTable = table('prog', [
    { key: 'p', label: 'Програма', val: (r) => r[0] },
    { key: 'n', label: 'Стажерів', val: (r) => r[1].n },
    { key: 'a', label: 'Активних', val: (r) => r[1].a },
    { key: 't', label: 'Склали підсумковий тест', val: (r) => r[1].tests.length },
    { key: 's', label: 'Сер. бал тесту', val: (r) => avg(r[1].tests), html: (r) => progress(avg(r[1].tests)) },
  ], Object.entries(byProg), { key: 'n', dir: -1 });

  const edit = canEdit();
  const statusCell = (t) => {
    if (BI_DEPTS.includes(t.dept)) return '<span class="muted">BI · автоматично</span>';
    const s = t.st || {};
    if (!edit) return esc(s.status || '—');
    const warn = (s.status === 'Успішно' || s.status === 'Неуспішно') && !(s.mgr && s.hr) ? '<div class="error-text small-note">потрібні обидва погодження</div>' : '';
    return `<select class="kcs-in" data-key="${esc(t.key)}" data-f="status"><option value=""></option>${D.statuses.map((v) => `<option ${v === s.status ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select>${warn}`;
  };
  const inp = (t, f, ph) => {
    const s = t.st || {};
    const fallback = f === 'why' && isGone(t) ? t.hist_reason : '';
    if (BI_DEPTS.includes(t.dept) && !(f === 'why' && isGone(t))) return '<span class="muted">—</span>';
    if (!edit) return esc(s[f] || fallback || '');
    return `<input class="kcs-in" data-key="${esc(t.key)}" data-f="${f}" value="${esc(s[f] || fallback || '')}" placeholder="${esc(ph)}">`;
  };
  const trList = list.filter((t) => ui.tr === 'all' || (ui.tr === 'gone' ? isGone(t) : !isGone(t)));
  const trSw = `<div class="kcs-seg">${[['all', 'Усі', list.length], ['active', 'Активні', list.filter((t) => !isGone(t)).length], ['gone', 'Звільнені', list.filter(isGone).length]]
    .map(([k, l, n]) => `<button class="position-chip ${ui.tr === k ? 'active' : ''}" data-tr="${k}">${l} ${n}</button>`).join('')}</div>`;
  const trTable = table('trainees', [
    { key: 'n', label: 'ПІБ', val: (t) => t.name, html: (t) => `<div class="kcs-name">${esc(t.name)}</div><div class="small-note">${t.active ? esc([t.pos, t.dept].filter(Boolean).join(' · ')) : '<span class="error-text">звільнений · немає посади у Feed</span>'}</div><div class="small-note muted">${esc(t.prog || '')}</div>` },
    { key: 'start', label: 'Старт', val: (t) => t.start, html: (t) => fmtD(t.start) || '—' },
    { key: 'stage', label: 'Етап адаптації', val: (t) => (isGone(t) ? 99 : stage(t)[1]), html: (t) => (isGone(t) ? '<span class="muted">звільнений</span>' : esc(stage(t)[0])) },
    { key: 'steps', label: 'Програма', val: (t) => (t.steps_cnt ? t.steps_done / t.steps_cnt : null), html: (t) => (t.steps_cnt ? `${t.steps_done} з ${t.steps_cnt}` : '<span class="muted">—</span>') },
    { key: 'fs', label: 'Підсумковий тест', val: (t) => (bestFs(t) || {}).score ?? null, html: (t) => { const f = bestFs(t); return f ? `${cell(f.score)}${f.date ? `<div class="small-note muted">${fmtD(f.date)}</div>` : ''}` : '<span class="muted">—</span>'; } },
    { key: 'st', label: 'Статус адаптації', val: (t) => (BI_DEPTS.includes(t.dept) ? 'я' : (t.st || {}).status || null), html: statusCell },
    { key: 'why', label: 'Чого не вистачило / причина звільнення', val: (t) => (t.st || {}).why || null, html: (t) => inp(t, 'why', isGone(t) ? 'причина звільнення' : 'показники 2-го міс.') },
    { key: 'mgr', label: 'Погодив керівник', val: (t) => (t.st || {}).mgr || null, html: (t) => inp(t, 'mgr', 'ПІБ') },
    { key: 'hr', label: 'Погодив HR', val: (t) => (t.st || {}).hr || null, html: (t) => inp(t, 'hr', 'ПІБ') },
  ], trList, { key: 'start', dir: -1 }, 40);
  return tiles + `<div class="grid-2">${biCard}${csatCard}</div>`
    + card('📚 Стажери за програмами', 'Програми навчання Feed: КЦ. Фахівець із зв\'язків зі споживачами, чат, СПП (і скорочені).', progTable)
    + card('🌱 Стажери: статуси адаптації', 'Для груп продажу і СПП статус рахує BI. Для безготівки, чату й соц. медіа, відділу підтримки та Оранжу статус вноситься вручну: критерій — виконання показників 2-го місяця роботи у відділі; «Успішно» / «Неуспішно» враховується лише з погодженням керівника і HR. Для звільнених у полі «Чого не вистачило» вкажіть причину звільнення. Звільнені й ті, хто ще стажується, в успішність не входять.', trTable, trSw);
}

/* ---------- page ---------- */
function render(area) {
  const years = [...new Set(D.groups.map((h) => h.y).concat(D.trainees.length ? ['2026'] : []))].sort();
  if (!ui.year || (ui.year !== 'all' && !years.includes(ui.year))) ui.year = years[years.length - 1] || 'all';
  const up = D.uploads.kc_start_import;
  const ysw = [['all', 'Усі роки'], ...years.map((y) => [y, y])]
    .map(([k, l]) => `<button class="position-chip ${ui.year === k ? 'active' : ''}" data-year="${k}">${l}</button>`).join('');
  const feedYear = ui.year === String(new Date(D.today).getFullYear()) || ui.year === '2026';
  area.innerHTML = `
  <div class="last-updated-note">Стажери з Feed: ${D.feedAt ? esc(fmtUploadedAt(D.feedAt)) : 'ще не оновлювались'} · дані відділу навчання КЦ: ${up ? esc(fmtUploadedAt(up.uploadedAt)) : 'не завантажено'}</div>
  <div class="kc-start lh-root">
    <div class="filters">
      <div class="filter-field"><label>Рік</label><div class="kcs-seg">${ysw}</div></div>
      <div class="filter-field"><label>Відділ</label><select id="kcs-dept"><option value="">Усі відділи</option>${DEPTS.map((d) => `<option ${d === ui.dept ? 'selected' : ''}>${esc(d)}</option>`).join('')}</select></div>
      ${canEdit() && isKcTeam() ? '<div class="filter-field" style="justify-content:flex-end; margin-left:auto;"><label class="btn btn-secondary btn-sm" style="cursor:pointer; text-transform:none; letter-spacing:normal; font-size:13px;" title="HTML-файл дашборду відділу навчання КЦ: групи навчання, стажери, відповіді CSAT, BI">⬆️ Дашборд відділу навчання КЦ<input type="file" id="kcs-file" accept=".html,.htm" hidden></label></div>' : ''}
    </div>
    ${feedYear ? renderFeed() : ''}
    ${renderHist()}
    ${ui.year === 'all' ? '<p class="small-note">Дані Feed (програми, тести FS, BI, CSAT новачків, ручні статуси адаптації) — у фільтрі «2026».</p>' : ''}
  </div>`;
  bind(area);
}

async function reload(area) { D = await api('/api/kc-start'); render(area); }

function bind(area) {
  area.querySelectorAll('[data-year]').forEach((b) => { b.onclick = () => { ui.year = b.dataset.year; render(area); }; });
  area.querySelectorAll('[data-tr]').forEach((b) => { b.onclick = () => { ui.tr = b.dataset.tr; render(area); }; });
  area.querySelector('#kcs-dept').onchange = (e) => { ui.dept = e.target.value; render(area); };
  area.querySelectorAll('[data-sort]').forEach((th) => {
    th.onclick = () => {
      const [id, key] = th.dataset.sort.split('|');
      const cur = ui.sort[id];
      ui.sort[id] = { key, dir: cur && cur.key === key ? -cur.dir : -1 };
      render(area);
    };
  });
  area.querySelectorAll('[data-showall]').forEach((b) => { b.onclick = () => { ui.sort[`${b.dataset.showall}:all`] = true; render(area); }; });
  area.querySelectorAll('.kcs-in').forEach((el) => {
    el.onchange = async () => {
      const t = D.trainees.find((x) => x.key === el.dataset.key);
      const st = { ...(t.st || {}) };
      st[el.dataset.f] = el.value;
      try {
        await api('/api/kc-start-status', { method: 'PUT', body: JSON.stringify({ key: t.key, status: st.status || '', why: st.why || '', mgr: st.mgr || '', hr: st.hr || '' }) });
        showToast('Збережено');
        await reload(area);
      } catch (e) { showToast(e.message, true); }
    };
  });
  const bi = area.querySelector('#kcs-bi-edit');
  if (bi) bi.onclick = () => openBi(area);
  const file = area.querySelector('#kcs-file');
  if (file) file.onchange = () => importHtml(file, area);
}

function openBi(area) {
  const b = D.bi || {};
  const f = [['trainees', 'Стажерів усього'], ['success', 'Успіх'], ['fail', 'Не успіх'], ['notFinished', 'Не завершили стажування'], ['completed', '% завершили'], ['fired', '% плинність']];
  const root = document.getElementById('modal-root');
  root.innerHTML = `<div class="modal-backdrop" id="kcs-backdrop"><div class="modal" style="max-width:520px"><button class="modal-close" id="kcs-close">✕</button>
    <h2>BI «Ефективність стажерів КЦ»</h2><p class="modal-subtitle">Цифри зі звіту BI у Feed («КЦ звіти»), за весь період.</p>
    <div class="filters">${f.map(([k, l]) => `<div class="filter-field"><label>${l}</label><input type="number" min="0" step="any" id="kcs-bi-${k}" value="${b[k] ?? ''}"></div>`).join('')}
    <div class="filter-field"><label>Станом на</label><input type="date" id="kcs-bi-asOf" value="${esc(b.asOf || D.today)}"></div></div>
    <div class="modal-actions"><button class="btn btn-primary" id="kcs-bi-save">Зберегти</button></div></div></div>`;
  const close = () => { root.innerHTML = ''; };
  root.querySelector('#kcs-close').onclick = close;
  root.querySelector('#kcs-backdrop').onclick = (e) => { if (e.target.id === 'kcs-backdrop') close(); };
  root.querySelector('#kcs-bi-save').onclick = async () => {
    const body = { asOf: root.querySelector('#kcs-bi-asOf').value };
    f.forEach(([k]) => { body[k] = root.querySelector(`#kcs-bi-${k}`).value; });
    try { await api('/api/kc-start-bi', { method: 'PUT', body: JSON.stringify(body) }); close(); showToast('BI збережено'); await reload(area); } catch (e) { showToast(e.message, true); }
  };
}

// the КЦ training team's dashboard file → the server (also from «Завантажити дані вручну»)
window.kcStartUpload = async function kcStartUpload(f) {
  const text = await f.text();
  const i = text.indexOf('window.DATA');
  const j = i < 0 ? -1 : text.indexOf('</script>', i);
  if (j < 0) throw new Error(`«${f.name}»: не знайдено даних дашборду (window.DATA)`);
  const json = text.slice(text.indexOf('=', i) + 1, j).trim().replace(/;\s*$/, '');
  const data = JSON.parse(json);
  const resp = await api('/api/upload-kc-start', { method: 'POST', body: JSON.stringify({ trainees: data.trainees, hist: data.hist, enps: data.enps, bi: data.bi, updated: data.updated }) });
  return { ...resp, text: `Завантажено: груп навчання ${resp.groups} (${resp.years.join(', ')}), стажерів ${resp.trainees}, відповідей CSAT ${resp.csat}.` };
};

async function importHtml(input, area) {
  const f = input.files[0];
  if (!f) return;
  try {
    const resp = await window.kcStartUpload(f);
    showToast(resp.text);
    await reload(area);
  } catch (e) { showToast(e.message, true); } finally { input.value = ''; }
}

window.renderKcStartView = async function renderKcStartView() {
  const area = document.getElementById('content-area');
  if (!D) area.innerHTML = '<div class="card"><span class="spinner"></span> Завантаження…</div>';
  D = await api('/api/kc-start');
  if (!D.trainees.length && !D.groups.length) {
    area.innerHTML = `<div class="empty-state"><h2>Ще немає даних стартового навчання</h2>
      <p>Стажери підтягуються з Feed («Наставництво Контакт-Центр») під час «Оновити з Feed». Групи навчання 2022–2026, відповіді CSAT і BI — з HTML-файлу дашборду відділу навчання КЦ.</p>
      ${canEdit() && isKcTeam() ? '<label class="btn btn-primary" style="cursor:pointer">⬆️ Завантажити дашборд відділу навчання КЦ<input type="file" id="kcs-file" accept=".html,.htm" hidden></label>' : ''}</div>`;
    const file = area.querySelector('#kcs-file');
    if (file) file.onchange = () => importHtml(file, area);
    return;
  }
  render(area);
};
// «Огляд» КЦ: the same figures as the 2026 Feed block above, whole КЦ
window.kcStartOverview = async function kcStartOverview() {
  D = await api('/api/kc-start');
  const list = D.trainees;
  const active = list.filter((t) => t.active);
  const tests = list.map(bestFs).filter(Boolean);
  const bi = D.bi || {};
  const man = manualStats(list);
  const bs = bi.success || 0; const bf = bi.fail || 0;
  const cs = D.csat || { n: 0, dist: [0, 0, 0, 0, 0] };
  return {
    total: list.length,
    now: active.filter((t) => stage(t)[1] < 4).length,
    finished: active.filter((t) => stage(t)[1] === 4).length,
    gone: list.length - active.length,
    fs: avg(tests.map((r) => r.score)), fsN: tests.length,
    csat: cs.n ? ((cs.dist[3] + cs.dist[4]) / cs.n) * 100 : null, csatN: cs.n,
    succ: bs + bf + man.ok + man.fail ? ((bs + man.ok) / (bs + bf + man.ok + man.fail)) * 100 : null,
    succN: bs + bf + man.ok + man.fail,
    fired: bi.fired ?? null,
  };
};
})();
