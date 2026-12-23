/* COMFY START → «Стажуються зараз» (retail; /api/trainees-now, trainees_now.py):
   everyone in an internship right now, incl. those without a mentor.
   Order of the page (agreed 2026-12-23): who needs help → these people → where
   the problem is → details folded.
   renderTraineesNow(box) is called from renderTraineesView() in app.js. */
(() => {
const DASH = '<span class="muted">—</span>';
const S = () => state.trNow || (state.trNow = { region: '', store: '', position: '', show: 'attn', by: 'region', search: '', open: new Set(), more: new Set() });
const NO_MENTOR_DAYS = 7, BEHIND_BY = 30, DAYS_LEFT = 14; // proposed and agreed 2026-12-23
const share = (n, of) => (of ? (n * 100) / of : null);
const isBack = (r) => !['prod', 'zam', 'zam_it', 'dir'].includes(r.type);
const posMatch = (r, p) => !p || (p === '#back' ? isBack(r) : r.position === p);
const daysLeft = (r) => (r.evalEnd ? Math.round((new Date(r.evalEnd) - new Date(new Date().toISOString().slice(0, 10))) / 864e5) : null);
const dayWord = (n) => (n % 10 === 1 && n % 100 !== 11 ? 'день' : [2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100) ? 'дні' : 'днів');

// why a trainee needs attention; one person may have several
const WHY = {
  nomentor: { title: `Понад ${NO_MENTOR_DAYS} днів без наставника`, col: 'Без наставника', test: (r) => !r.mentor && r.days > NO_MENTOR_DAYS, tag: (r) => `${r.days} ${dayWord(r.days)} без наставника`,
    hint: ['У Feed не призначено наставника, а від призначення ППС минуло понад 7 днів.'] },
  behind: { title: 'Сильно відстають від графіка ППС', col: 'Відстають', test: (r) => r.progress != null && r.need - r.progress >= BEHIND_BY, tag: (r) => `ППС ${fmtPct(r.progress)}, мало бути ${fmtPct(r.need)}`,
    hint: [`Прогрес ППС на ${BEHIND_BY} пунктів і більше нижчий, ніж мав бути на сьогодні.`, '<b>Графік:</b> програма проходиться рівномірно за 60 днів, тобто на 30-й день – 50%.'] },
  norm: { title: `Не виконують норму, до кінця до ${DAYS_LEFT} днів`, col: 'Норма', test: (r) => r.ok === 0 && !r.over && daysLeft(r) <= DAYS_LEFT, tag: (r) => { const n = daysLeft(r); return n > 0 ? `норма не виконана, лишилось ${n} ${dayWord(n)}` : 'норма не виконана, останній день'; },
    hint: ['Період оцінки закінчується за 14 днів або раніше, а показники посади поки нижчі за норму.', 'Чого саме бракує, видно після натискання на людину.'] },
  nopps: { title: 'Не призначено ППС', col: 'Без ППС', test: (r) => r.progress == null, tag: () => 'немає програми ППС', hint: ['Людина є серед стажерів, але програму навчання у Feed їй не призначено.'] },
};
const KEYS = Object.keys(WHY);
const whyOf = (r) => KEYS.filter((k) => WHY[k].test(r));

function stats(L) {
  const prog = L.map((r) => r.progress).filter((v) => v != null), judged = L.filter((r) => r.ok != null);
  const no = L.filter((r) => !r.mentor).length, behind = L.filter((r) => r.behind).length, ok = judged.filter((r) => r.ok).length;
  return {
    n: L.length, no, noR: share(no, L.length), prog: meanOf(prog), behind, behindR: share(behind, prog.length), progN: prog.length,
    judged: judged.length, ok, okR: share(ok, judged.length), days: meanOf(L.map((r) => r.days).filter((v) => v != null)),
    fin: L.filter((r) => r.finished).length,
  };
}
const nOf = (n, of, pct) => (of ? `${fmtNum(n)} <span class="muted">з ${fmtNum(of)} · ${fmtPct(pct)}</span>` : DASH);
const progCell = (v) => (v == null ? DASH : fmtPct(v));

// the same filters a week earlier (or the oldest day saved) — for «без наставника»
function before(D, f) {
  if (f.store) return null; // the days are kept by region and position
  const last = (D.syncedAt || '').slice(0, 10), days = [...new Set(D.days.map((d) => d.day))].filter((d) => d < last);
  if (!days.length) return null;
  const weekAgo = new Date(new Date(last) - 7 * 864e5).toISOString().slice(0, 10);
  const day = days.filter((d) => d <= weekAgo).pop() || days[0];
  const types = Object.fromEntries(D.rows.map((r) => [r.position, r]));
  const L = D.days.filter((d) => d.day === day && (!f.region || d.region === f.region) && (!f.position || (types[d.position] ? posMatch(types[d.position], f.position) : d.position === f.position)));
  return { day, no: L.reduce((s, d) => s + d.noMentor, 0) };
}

const evalText = (r) => {
  const why = r.reasons.map((x) => escapeHtml(x.replace(/(\d)\.(\d+%)/g, '$1,$2'))).join('; ');
  if (r.ok === 1) return 'виконує норму';
  if (r.ok === 0) return `нижче норми: ${why}`;
  if (why) return why;
  return r.evalStart && r.evalStart > new Date().toISOString().slice(0, 10) ? `оцінка почнеться ${fmtFeedDate(r.evalStart)}` : 'ще немає';
};
function detailsHtml(r, names) {
  const facts = [
    ['Період оцінки', r.evalStart ? `${fmtFeedDate(r.evalStart)} – ${fmtFeedDate(r.evalEnd)}` : '—'], ['Показники', evalText(r)],
    ['Оцінка ППС', r.mark ? fmtPct(r.mark) : '—'], ['Підсумковий іспит', r.exam ? fmtPct(r.exam) : 'не складено'],
  ];
  const table = !r.marks.length ? '<p class="muted">Програму ППС у Feed не призначено.</p>'
    : `<table class="data-table"><thead><tr><th>Категорія ППС</th><th>Статус</th><th>Пройдено тем</th><th>Дата завершення</th><th>Оцінка</th></tr></thead><tbody>${r.marks.map(([id, all, passed, mark, at]) => {
      const [cls, label] = passed >= all ? ['good', 'Пройдено'] : passed ? ['yellow', 'В процесі'] : ['none', 'Не розпочато'];
      return `<tr><td>${escapeHtml(names[id] || `Категорія ${id}`)}</td><td><span class="badge status-${cls}">${label}</span></td><td>${passed} з ${all}</td><td>${fmtFeedDate(at) || DASH}</td><td>${mark ? badgeHtml(mark) : DASH}</td></tr>`;
    }).join('')}</tbody></table>`;
  return `<div class="st-facts">${facts.map(([l, v]) => `<span>${l}: <b>${v}</b></span>`).join('')}</div>${table}`;
}

// «Огляд»: the same counts as on this page without filters
window.traineesNowSummary = (L) => {
  const today = new Date().toISOString().slice(0, 10), over = L.filter((r) => r.over).length;
  const learn = L.filter((r) => !r.over && r.evalStart && r.evalStart > today).length;
  return { n: L.length, learn, over, evaluated: L.length - learn - over, attn: L.filter((r) => whyOf(r).length).length, noMentorLong: L.filter(WHY.nomentor.test).length, noMentor: L.filter((r) => !r.mentor).length, noMentorDays: NO_MENTOR_DAYS };
};
// «Огляд»: open the page on these people
window.traineesNowShow = (show) => Object.assign(S(), { region: '', store: '', position: '', search: '', show });

window.renderTraineesNow = function renderTraineesNow(box, D) {
  const f = S(), all = D.rows, names = D.categories;
  const L = all.filter((r) => (!f.region || r.region === f.region) && (!f.store || r.store === f.store) && posMatch(r, f.position));
  const st = stats(L), attn = L.filter((r) => whyOf(r).length), un = L.filter((r) => !r.mentor), wi = L.filter((r) => r.mentor);
  const uniq = (xs) => [...new Set(xs.filter(Boolean))].sort((a, b) => a.localeCompare(b, 'uk'));
  const sel = (id, label, opts, value, allLabel) => `<div class="filter-field"><label for="${id}">${label}</label><select id="${id}"><option value="">${allLabel}</option>${opts.map(([v, l]) => `<option value="${escapeHtml(v)}" ${v === value ? 'selected' : ''}>${escapeHtml(l)}</option>`).join('')}</select></div>`;
  const was = before(D, f), today = new Date().toISOString().slice(0, 10);
  const over = L.filter((r) => r.over).length, learn = L.filter((r) => !r.over && r.evalStart && r.evalStart > today).length;
  const facts = [
    ['Прогрес ППС', fmtPct(st.prog)], ['Без наставника всього', `${fmtNum(st.no)}${was ? ` (${fmtFeedDate(was.day)} було ${fmtNum(was.no)})` : ''}`],
    ['Виконують норму', st.judged ? `${fmtNum(st.ok)} з ${fmtNum(st.judged)}, кого вже оцінюють` : 'ще немає показників'],
    ['Етап', `навчаються ${fmtNum(learn)} · оцінюються ${fmtNum(L.length - learn - over)} · період завершився ${fmtNum(over)}`],
  ];
  const verb = attn.length % 10 === 1 && attn.length % 100 !== 11 ? 'потребує' : 'потребують';
  box.innerHTML = `
    <div class="last-updated-note">Дані з Feed «Наставництво → Поточні стажери», оновлено: ${fmtUploadedAt(D.syncedAt)}</div>
    <div class="filters">
      ${sel('tn-region', 'Регіон', uniq(all.map((r) => r.region)).map((v) => [v, v]), f.region, 'Усі регіони')}
      ${sel('tn-store', 'Магазин', uniq(all.filter((r) => !f.region || r.region === f.region).map((r) => r.store)).map((v) => [v, v]), f.store, 'Усі магазини')}
      ${sel('tn-position', 'Посада', [['#back', 'Бек-посади (усі)'], ...uniq(all.map((r) => r.position)).map((v) => [v, v])], f.position, 'Усі посади')}
      <button class="btn btn-secondary btn-sm filter-reset" id="tn-reset">Скинути</button>
    </div>
    <div class="card st-head">
      <p class="st-lead">${!L.length ? 'Немає стажерів для обраних фільтрів' : attn.length ? `<strong>${fmtNum(attn.length)}</strong> із ${fmtNum(L.length)} стажерів ${verb} уваги` : L.length === 1 ? 'Усе гаразд: єдиний стажер не потребує уваги' : `Усе гаразд: ніхто з ${fmtNum(L.length)} стажерів не потребує уваги`}</p>
      ${attn.length ? `<p class="muted st-sub">Натисніть на причину, щоб побачити людей. Одна людина може мати кілька причин.</p>
      <div class="st-why">${KEYS.map((k) => { const n = L.filter(WHY[k].test).length; return `<button type="button" class="st-tile" data-why="${k}" aria-pressed="${f.show === k}" ${n ? '' : 'disabled'} title="${escapeHtml(WHY[k].hint.join(' ').replace(/<[^>]+>/g, ''))}"><b class="${n && k !== 'nopps' ? 'hot' : ''}">${fmtNum(n)}</b><span>${escapeHtml(WHY[k].title)}</span></button>`; }).join('')}</div>` : ''}
      ${L.length ? `<div class="st-facts">${facts.map(([l, v]) => `<span>${l}: <b>${v}</b></span>`).join('')}</div>` : ''}
    </div>
    <div class="card" id="tn-people">
      <div class="table-toolbar"><h3 class="mt-0" id="tn-list-title"></h3><div class="filters-inline" style="margin:0;">
        <div class="filter-field"><label for="tn-show">Показати</label><select id="tn-show">${[...(attn.length ? [['attn', 'Потребують уваги']] : []), ...KEYS.filter((k) => L.some(WHY[k].test)).map((k) => [k, WHY[k].title]), ['all', 'Усіх стажерів']].map(([v, l]) => `<option value="${v}" ${v === f.show ? 'selected' : ''}>${escapeHtml(l)}</option>`).join('')}</select></div>
        <div class="filter-field wide"><label for="tn-search">ПІБ або наставник</label><input type="text" class="search-input" id="tn-search" placeholder="Пошук за ПІБ або наставником…" value="${escapeHtml(f.search)}"></div>
      </div></div>
      <div class="table-scroll"><table class="data-table" id="tn-list"></table></div><div id="tn-list-pages"></div>
    </div>
    <div class="card">
      <div class="table-toolbar"><h3 class="mt-0">📍 Де проблема</h3><div class="position-switch st-by">${[['region', 'Регіони'], ['store', 'Магазини'], ['position', 'Посади']].map(([k, l]) => `<button type="button" class="position-chip ${f.by === k ? 'active' : ''}" data-by="${k}">${l}</button>`).join('')}</div></div>
      <div class="table-scroll"><table class="data-table" id="tn-places"></table></div><div id="tn-places-pages"></div>
    </div>
    <details class="card st-more" data-more="mentor" ${f.more.has('mentor') ? 'open' : ''}><summary>Чи впливає наставник: порівняння</summary><div id="tn-compare"></div></details>
    <details class="card st-more" data-more="cats" ${f.more.has('cats') ? 'open' : ''}><summary>На яких категоріях ППС зупинились</summary>
      <div class="table-scroll"><table class="data-table" id="tn-cats"></table></div><div id="tn-cats-pages"></div>
      <div class="table-note">Для кожного, хто ще не завершив програму, – перша непройдена категорія.</div></details>`;

  const $ = (id) => document.getElementById(id);
  const redraw = () => {
    ['tn-places', 'tn-cats', 'tn-list'].forEach(resetPageState);
    const y = window.scrollY; renderTraineesNow(box, D); window.scrollTo(0, y);
  };
  const paged = (id, rows, html, after) => {
    const draw = () => {
      $(id).innerHTML = html(pageSlice(id, rows));
      const p = $(`${id}-pages`); p.innerHTML = paginationBarHtml(id, rows.length); wirePagination(p, id, draw);
      if (after) after(draw);
    };
    draw();
  };
  $('tn-region').onchange = (e) => { f.region = e.target.value; f.store = ''; redraw(); };
  $('tn-store').onchange = (e) => { f.store = e.target.value; redraw(); };
  $('tn-position').onchange = (e) => { f.position = e.target.value; redraw(); };
  $('tn-reset').onclick = () => { Object.assign(f, { region: '', store: '', position: '', show: 'attn', search: '' }); redraw(); };
  box.querySelectorAll('[data-more]').forEach((d) => { d.ontoggle = () => { if (d.open) f.more.add(d.dataset.more); else f.more.delete(d.dataset.more); }; });

  // people
  const mentors = {}; // who already leads trainees in the store, whatever the filters
  all.forEach((r) => { if (r.mentor) { const m = (mentors[r.store] = mentors[r.store] || {}); m[r.mentor] = (m[r.mentor] || 0) + 1; } });
  const mentorCell = (r) => {
    if (r.mentor) return escapeHtml(r.mentor);
    const m = Object.entries(mentors[r.store] || {}).sort((a, b) => a[1] - b[1]);
    return `<strong>немає</strong><div class="p-sub">${m.length ? `у магазині вже ведуть стажерів: ${m.slice(0, 3).map(([n, c]) => `${escapeHtml(n)} (${c})`).join(', ')}${m.length > 3 ? ` і ще ${m.length - 3}` : ''}` : 'у магазині ніхто не веде стажерів'}</div>`;
  };
  // nobody under the chosen reason: show who there is, never an empty table
  const shownKind = () => (f.show !== 'all' && f.show !== 'attn' && L.some(WHY[f.show].test) ? f.show : f.show !== 'all' && attn.length ? 'attn' : 'all');
  const list = () => {
    const kind = shownKind();
    $('tn-show').value = kind;
    const q = f.search.trim().toLowerCase();
    const base = kind === 'all' ? L : kind === 'attn' ? attn : L.filter(WHY[kind].test);
    const rows = base.filter((r) => !q || r.name.toLowerCase().includes(q) || (r.mentor || '').toLowerCase().includes(q))
      .sort((a, b) => whyOf(b).length - whyOf(a).length || (b.days ?? -1) - (a.days ?? -1) || a.name.localeCompare(b.name, 'uk'));
    $('tn-list-title').textContent = `🙋 ${kind === 'all' ? 'Усі стажери' : kind === 'attn' ? 'Кому допомогти' : WHY[kind].title} · ${rows.length}`;
    box.querySelectorAll('[data-why]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.why === kind)));
    paged('tn-list', rows, (shown) => `<thead><tr><th>ПІБ</th><th>Регіон</th><th>Що не так</th><th>Прогрес ППС</th><th>Наставник</th></tr></thead><tbody>${shown.map((r) => {
      const open = f.open.has(r.id), why = whyOf(r);
      return `<tr class="open-row" data-id="${r.id}"><td><button type="button" class="sp-btn" aria-expanded="${open}"><span class="sp-arr" aria-hidden="true">▸</span>${personCellHtml(r)}</button></td><td>${escapeHtml(r.region)}</td><td><div class="st-tags">${why.map((k) => `<span class="badge status-red">${escapeHtml(WHY[k].tag(r))}</span>`).join('') || '<span class="muted">усе гаразд</span>'}</div></td><td>${progCell(r.progress)}</td><td class="st-mentor">${mentorCell(r)}</td></tr>${open ? `<tr class="sub-row"><td colspan="5">${detailsHtml(r, names)}</td></tr>` : ''}`;
    }).join('') || '<tr><td colspan="5" class="muted">Немає стажерів для обраних фільтрів</td></tr>'}</tbody>`, (draw) => {
      $('tn-list').querySelectorAll('[data-id]').forEach((tr) => { tr.onclick = () => {
        const id = Number(tr.dataset.id); if (!f.open.delete(id)) f.open.add(id);
        draw(); $('tn-list').querySelector(`[data-id="${id}"] .sp-btn`).focus({ preventScroll: true });
      }; });
    });
  };
  const show = (v) => { f.show = v; resetPageState('tn-list'); list(); };
  list();
  $('tn-show').onchange = (e) => show(e.target.value);
  box.querySelectorAll('[data-why]').forEach((b) => { b.onclick = () => show(f.show === b.dataset.why ? 'attn' : b.dataset.why); });
  $('tn-search').addEventListener('input', debounce((e) => { f.search = e.target.value; resetPageState('tn-list'); list(); }, 250));

  // where: each cut ignores its own filter, so the picked row stays among the others; a click = that filter
  const picked = f[f.by === 'position' && f.position === '#back' ? 'none' : f.by] || '';
  const src = all.filter((r) => (f.by === 'region' || ((!f.region || r.region === f.region) && (f.by === 'store' || !f.store || r.store === f.store))) && (f.by === 'position' || posMatch(r, f.position)));
  const g = {}; src.forEach((r) => { (g[r[f.by]] = g[r[f.by]] || []).push(r); });
  const places = Object.entries(g).map(([k, rs]) => ({ k, n: rs.length, attn: rs.filter((r) => whyOf(r).length).length, why: KEYS.map((x) => rs.filter(WHY[x].test).length) }))
    .sort((a, b) => b.attn - a.attn || b.attn / b.n - a.attn / a.n || a.k.localeCompare(b.k, 'uk'));
  if (picked) getPageState('tn-places').page = Math.max(0, Math.floor(places.findIndex((x) => x.k === picked) / PAGE_SIZE));
  paged('tn-places', places, (rows) => `<thead><tr><th>${{ region: 'Регіон', store: 'Магазин', position: 'Посада' }[f.by]}</th><th>Стажерів</th><th>Потребують уваги</th>${KEYS.map((k) => `<th>${WHY[k].col}</th>`).join('')}</tr></thead><tbody>${rows.map((x) => `<tr class="clickable-row${picked ? (x.k === picked ? ' selected-row' : ' faded-row') : ''}" data-k="${escapeHtml(x.k)}"><td>${x.k === picked ? '▶ ' : ''}${escapeHtml(x.k)}</td><td>${x.n}</td><td><strong>${x.attn}</strong> <span class="muted">· ${fmtPct(share(x.attn, x.n))}</span></td>${x.why.map((n) => `<td>${n || DASH}</td>`).join('')}</tr>`).join('') || '<tr><td colspan="7" class="muted">Немає стажерів для обраних фільтрів</td></tr>'}</tbody>`,
    () => $('tn-places').querySelectorAll('[data-k]').forEach((tr) => { tr.onclick = () => { const v = tr.dataset.k; f[f.by] = f[f.by] === v ? '' : v; if (f.by === 'region') f.store = ''; redraw(); }; }));
  box.querySelectorAll('[data-by]').forEach((b) => { b.onclick = () => { f.by = b.dataset.by; redraw(); }; });

  // folded: mentor or not
  const sNo = stats(un), sWith = stats(wi);
  const cmp = [
    ['Стажерів', fmtNum(sNo.n), fmtNum(sWith.n)],
    ['Днів від призначення ППС, у середньому', fmtDays(sNo.days), fmtDays(sWith.days)],
    ['Прогрес програми ППС', progCell(sNo.prog), progCell(sWith.prog)],
    ['Відстають від графіка (на скільки завгодно)', nOf(sNo.behind, sNo.progN, sNo.behindR), nOf(sWith.behind, sWith.progN, sWith.behindR)],
    ['Завершили програму ППС', nOf(sNo.fin, sNo.n, share(sNo.fin, sNo.n)), nOf(sWith.fin, sWith.n, share(sWith.fin, sWith.n))],
    ['Виконують норму', nOf(sNo.ok, sNo.judged, sNo.okR), nOf(sWith.ok, sWith.judged, sWith.okR)],
  ];
  const byPos = uniq(un.map((r) => r.position)).map((p) => ({ p, a: stats(un.filter((r) => r.position === p)), b: stats(wi.filter((r) => r.position === p)) })).sort((x, y) => y.a.n - x.a.n);
  $('tn-compare').innerHTML = !un.length ? '<p class="muted">У всіх стажерів є наставник</p>' : `<div class="grid-2 st-pair">
    <div class="table-scroll"><table class="data-table"><thead><tr><th></th><th>Без наставника</th><th>З наставником</th></tr></thead><tbody>${cmp.map(([l, a, b]) => `<tr><td>${l}</td><td>${a}</td><td>${b}</td></tr>`).join('')}</tbody></table></div>
    <div class="table-scroll"><table class="data-table"><thead><tr><th>Прогрес ППС за посадами</th><th>Без наставника</th><th>З наставником</th></tr></thead><tbody>${byPos.map((x) => `<tr><td>${escapeHtml(x.p)}</td><td>${progCell(x.a.prog)} <span class="muted">· ${x.a.n} ос.</span></td><td>${progCell(x.b.prog)} <span class="muted">· ${x.b.n} ос.</span></td></tr>`).join('')}</tbody></table></div></div>
    <div class="table-note">Програми посад різні, тому точніше порівнювати в межах однієї посади.</div>`;

  const cats = {};
  L.forEach((r) => {
    const at = r.marks.find(([, n, passed]) => passed < n);
    if (!at) return;
    const c = (cats[at[0]] = cats[at[0]] || { name: names[at[0]] || `Категорія ${at[0]}`, pos: new Set(), n: 0, started: 0, behind: 0 });
    c.pos.add(r.position); c.n++; if (at[2]) c.started++; if (r.behind) c.behind++;
  });
  paged('tn-cats', Object.values(cats).sort((a, b) => b.behind - a.behind || b.n - a.n), (rows) => `<thead><tr><th>Категорія</th><th>Посада</th><th>Зупинились</th><th>З них розпочали</th><th>З них відстають</th></tr></thead><tbody>${rows.map((c) => `<tr><td>${escapeHtml(c.name)}</td><td>${escapeHtml([...c.pos].join(', '))}</td><td>${c.n}</td><td>${c.started}</td><td>${c.behind}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">Усі пройшли програму</td></tr>'}</tbody>`);
};
})();
