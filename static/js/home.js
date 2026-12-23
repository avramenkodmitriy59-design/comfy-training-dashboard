/* «Огляд» — the headline figures of every level (COMFY START, FEED DAILY / + / UP)
   on one page, no filters. КЦ: the whole КЦ; роздріб: the network (the
   regional team — its regions, as on its tabs; blocks follow the levels the
   role can open). No calculations of its own: the numbers come from the same
   endpoints (and the same functions) as the tabs — kcStartOverview()
   (kc-start.js), kcReserveOverview() (kc-reserve.js), /api/periods,
   /api/summary, /api/engagement and /api/kc-trainings. Rendered by renderKcHomeView(),
   called from refreshAll() in app.js. Роздріб: renderRetailHome() below. */
(() => {
'use strict';
const esc = (s) => escapeHtml(s == null ? '' : String(s));
const num1 = (v) => (Math.round(v * 10) / 10).toFixed(1).replace('.', ',');
const pct = (v) => (v == null || Number.isNaN(v) ? '—' : `${num1(v)}%`);
const nf = (v) => Number(v || 0).toLocaleString('uk-UA');
// `colored`: true – the 80 / 60 scale, 'rev' – less is better («звільнені», «зона ризику»)
const cls = (v) => (v == null ? 'c-none' : v >= 80 ? 'c-good' : v >= 60 ? 'c-yellow' : 'c-red');
const QRE = /^(\d) квартал (\d{4})/;
const qKey = (p) => { const m = QRE.exec(p.label || ''); return m ? Number(m[2]) * 10 + Number(m[1]) : 0; };

// o.lessShare — a number of people coloured by their share, % (less is better)
// o.hint — how it is counted (hover on the title); o.delta — against the period
// before: { d: difference, unit, per: its name, good: 1 more is better / -1 less }
function tile(value, label, sub, colored, o = {}) { return { value, label, sub, colored, ...o }; }
const diff = (now, before, per, good = 1) => (now == null || before == null || !per ? null : { d: now - before, unit: 'п.п.', per, good });
function deltaHtml(x) {
  if (!x) return '<div class="ov-d">&nbsp;</div>';
  const v = Math.round(x.d * 10) / 10;
  if (!v) return '<div class="ov-d">без змін</div>';
  return `<div class="ov-d ${v * x.good > 0 ? 'up' : 'down'}">${v > 0 ? '▲' : '▼'} ${num1(Math.abs(v))} ${x.unit}</div>`;
}
function kpisHtml(tiles) {
  // even rows: up to 4 tiles in a row
  const cols = tiles.length <= 4 ? tiles.length : tiles.length <= 6 ? 3 : 4;
  const anyDelta = tiles.some((x) => x.delta);
  const html = tiles.map((x, i) => {
    const v = typeof x.value === 'number' ? pct(x.value) : esc(x.value ?? '—');
    const hint = [...(x.hint || []), x.delta ? `Зміна – до періоду «${esc(x.delta.per)}».` : ''].filter(Boolean);
    const num = x.open ? `<button type="button" class="ov-num" aria-label="${esc(`${x.label}: ${x.value ?? '—'}. Відкрити`)}">${v}</button>` : v;
    return `<div class="ov-kpi${x.open ? ' ov-link' : ''}"${x.open ? ` data-open="${x.open}"` : ''}><div class="ov-v ${x.alarm ? 'kcs-c-red' : x.lessShare != null ? `kcs-${cls(100 - x.lessShare)}` : x.colored && typeof x.value === 'number' ? `kcs-${cls(x.colored === 'rev' ? 100 - x.value : x.value)}` : ''}">${num}</div>
      <div class="ov-l">${hint.length ? hintTitle(esc(x.label), hint, i % cols >= cols / 2) : esc(x.label)}</div>${x.sub ? `<div class="ov-s">${esc(x.sub)}</div>` : ''}${anyDelta ? deltaHtml(x.delta) : ''}</div>`;
  }).join('');
  return `<div class="ov-kpis" style="--cols:${cols}">${html}</div>`;
}
function block(level, go, tiles, note, extra) {
  return `<div class="card ov-row"><div class="ov-side"><h3>${esc(LEVEL_NAME[level])}</h3><p>${esc(LEVEL_DESC[level])}</p>
      <button type="button" class="ov-go" data-go="${go}">Відкрити розділ →</button></div>
    <div class="ov-main">${tiles.length ? kpisHtml(tiles) : ''}${extra || ''}${note ? `<p class="small-note">${esc(note)}</p>` : ''}</div></div>`;
}
const failed = (level) => block(level, level, [], 'Не вдалося завантажити дані цього блоку.');
const periods = (streamType, streamKey) => api(`/api/periods?${qs({ streamType, streamKey })}`).then((d) => d.periods || []);
const prevQuarter = (ps, cur) => (cur ? ps.filter((p) => qKey(p) && qKey(p) < qKey(cur)).sort((a, b) => qKey(a) - qKey(b)).slice(-1)[0] || null : null);
const latestQuarter = (ps) => ps.filter(qKey).sort((a, b) => qKey(a) - qKey(b)).slice(-1)[0] || null;

async function daily() {
  const [marks, lessons, att] = await Promise.all([periods('kc_marks', 'all'), periods('kc_overall', 'overall'), periods('kc_attestation', 'kc')]);
  const m = latestQuarter(marks); const l = latestQuarter(lessons);
  const mt = m && m.totals; const lt = l && l.totals;
  // attestation: the last finished quarter (as the «Атестація» part opens)
  const aq = att.filter((p) => p.kind === 'quarter');
  const done = aq.filter((p) => !p.current);
  const last = (done.length ? done : aq).slice(-1)[0] || null;
  const s = last ? await api(`/api/summary?${qs({ streamType: 'kc_attestation', streamKey: 'kc', periodId: last.id })}`) : null;
  const t = s && s.totals;
  const d = (s && s.distribution) || { lt40: 0, from40to69: 0 };
  const risk = t ? d.lt40 + d.from40to69 - t.notStarted : 0;
  const mp = prevQuarter(marks, m); const lp = prevQuarter(lessons, l);
  const ap = done.length > 1 ? done[done.length - 2] : null;
  const lvl = (x) => (x && x.count ? x.progressSum / x.count : null);
  const mk = (x) => (x && x.scoreCount ? x.scoreSum / x.scoreCount : null);
  const cp = (x) => (x && x.assigned ? (x.completed / x.assigned) * 100 : null);
  if (!state.kcManagers) state.kcManagers = await api('/api/kc-managers'); // shared with «Навчання керівників»
  const km = kcManagersOverview(state.kcManagers);
  const kmL = km ? `${km.y} рік · проведено тем: ${km.topics}` : '';
  const lastL = last ? `${last.label}${last.current ? ' (триває)' : ' · останній завершений'}` : '';
  return block('daily', 'daily', [
    tile(mt && mt.count ? mt.progressSum / mt.count : null, 'Середній бал: усі призначення', mt ? `${m.label} · ${nf(mt.count)} осіб` : 'немає даних', true,
      { hint: ['Заняття й товарні теми разом, середнє по людях.'], delta: diff(lvl(mt), mp && lvl(mp.totals), mp && mp.label) }),
    tile(mk(lt), 'Середній бал за заняттями', lt ? `${l.label} · лише пройдені заняття` : 'немає даних', true,
      { hint: ['Як люди складають тести: середнє по людях, лише за пройденими заняттями.', 'Непройдені оцінку не знижують, їх видно в % пройдених занять.'], delta: diff(mk(lt), lp && mk(lp.totals), lp && lp.label) }),
    tile(lt && lt.assigned ? (lt.completed / lt.assigned) * 100 : null, '% пройдених занять', lt ? `пройдено ${nf(lt.completed)} з ${nf(lt.assigned)}` : 'немає даних', true,
      { hint: ['Пройдені заняття / призначені.'], delta: diff(cp(lt), lp && cp(lp.totals), lp && lp.label) }),
    tile(t && t.count ? t.progressSum / t.count : null, 'Атестація: рівень знань', last ? `${lastL} · ${nf(t && t.count)} осіб` : 'немає даних', true,
      { hint: ['Без відповідей = 0%.', 'Чат і групи продажу – усі призначення; СПП і аутсорсинг – позначені «Для АТТ».', 'Керівники й фахівці соц. медіа не атестуються.'], delta: diff(lvl(t), ap && lvl(ap.totals), ap && ap.label) }),
    tile(t ? `${nf(risk)} · ${pct(t.count ? (risk / t.count) * 100 : null)}` : '—', 'Атестація: зона ризику (< 70%)', last ? `осіб · ${last.label}` : '', false, { lessShare: t && t.count ? (risk / t.count) * 100 : null }),
    tile(t ? nf(t.notStarted) : '—', 'Атестація: без відповідей', last ? `не відповіли на жодне питання · ${last.label}` : ''),
    ...(km ? [
      tile(nf(km.n), 'Керівники: у програмі навчання', kmL),
      tile(km.m * 100, 'Керівники: вивчення матеріалів', kmL, true, { hint: ['Середній % вивчення матеріалів за призначеними темами.'] }),
      tile(km.s == null ? null : km.s * 100, 'Керівники: середній бал тесту', `складено ${km.taken} з ${km.cnt} · прохідний 85%`, true, { hint: ['Середній результат тих, хто складав тест.'] }),
      tile(km.w * 100, 'Керівники: відвідування воркшопів', `відвідано ${km.ws} з ${km.cnt}`, true, { hint: ['Офлайн і онлайн разом / призначені теми.'] }),
    ] : []),
  ]);
}

async function plus() {
  const trn = await api('/api/kc-trainings');
  const year = String(new Date().getFullYear());
  const L = (trn.items || []).filter((t) => (t.date || '').startsWith(year) || !t.date);
  const n = (v) => (/^\d+$/.test(String(v || '')) ? Number(v) : 0);
  const inv = L.reduce((s, t) => s + n(t.invited), 0);
  const att = L.reduce((s, t) => s + n(t.attended), 0);
  const withKpi = L.filter((t) => ['Так', 'Частково', 'Ні'].includes(t.kpiDone));
  const yes = withKpi.filter((t) => t.kpiDone === 'Так').length;
  const rat = L.map((t) => Number(String(t.rating || '').replace(',', '.'))).filter((x) => x > 0);
  const avgR = rat.length ? rat.reduce((s, x) => s + x, 0) / rat.length : null;
  return block('plus', 'plus', [
    tile(String(L.length), `Тренінгів у ${year}`, 'з журналу тренінгів'),
    tile(inv ? (att / inv) * 100 : null, '% Явки', inv ? `прийшли ${nf(att)} із запрошених ${nf(inv)}` : 'явку ще не внесено', true),
    tile(withKpi.length ? (yes / withKpi.length) * 100 : null, '% Досягнення цілей', withKpi.length ? `ціль досягнута в ${yes} з ${withKpi.length}` : 'ще не оцінено', true),
    tile(avgR == null ? '—' : num1(avgR).replace(/,0$/, ''), 'Оцінка учасників', rat.length ? `середня з ${rat.length} тренінгів, шкала 1–5` : 'ще не внесено'),
  ], 'Проєкти КЦ з\'являться, коли відділ навчання визначить їх зміст.');
}

async function start() {
  const k = await kcStartOverview();
  return block('start', 'start', [
    tile(String(k.now), 'Стажерів зараз', `у перших 3 місяцях · усього ${k.total}, завершили ${k.finished}, звільнилися ${k.gone}`),
    tile(k.fs, '% Рівень знань новачків', `підсумковий тест FS · ${k.fsN} тестів`, true),
    tile(k.csat, 'CSAT навчання новачків', `оцінки 4–5 · ${k.csatN} відповідей`, true),
    tile(k.succ, '% Успішність новачків', `BI + погоджені ручні статуси · ${k.succN} осіб`, true),
    tile(k.fired, '% Плинність новачків', 'BI, за весь період', 'rev'),
  ]);
}

async function reserve() {
  const r = await kcReserveOverview();
  return block('up', 'up', [
    tile(String(r.kr), 'Кадровий резерв', 'готові до призначення, обидві посади'),
    tile(String(r.pot), 'Потенційні', 'працюють у КЦ, обидві посади'),
    ...r.posts.map((p) => tile(p.cov, `Покриття вакансій HiPo: ${p.label.toLowerCase()}`, `HiPo ${p.hipo} · потреба ${num1(p.need).replace(/,0$/, '')} на рік`, true)),
    tile(r.lhSucc, `Leader Hub КЦ${r.lhYear ? ` ${r.lhYear}` : ''}: успішність`, r.lhYear ? `завершили успішно ${r.lhGrads} з ${r.lhInvited} запрошених` : 'ще немає даних', true),
  ]);
}

/* ---------- роздріб ---------- */
const sum = (streamType, streamKey, periodId) => api(`/api/summary?${qs({ streamType, streamKey, periodId: periodId || '' })}`);
const sAvg = (t) => (t && t.scoreCount ? t.scoreSum / t.scoreCount : null);

// COMFY START, retail (agreed 2026-12-23): who is in now | results of the quarter;
// a tile opens the section on the people / the quarter it counts
async function rStart() {
  const tr = state.trainees || (state.trainees = { period: '', region: '', store: '', position: '', status: '', search: '' });
  if (!tr.data || !tr.now) { // shared with the tab
    const [data, now] = await Promise.all([tr.data || api('/api/trainees'), tr.now || api('/api/trainees-now')]);
    tr.data = data; tr.now = now;
  }
  const rows = tr.data.trainees.filter((r) => r.status !== 'nodata');
  const per = defaultTraineePeriod(rows);
  const perL = (traineePeriodOptions(rows).find((o) => o.value === per) || {}).label || '';
  const st = traineeStats(per ? rows.filter((r) => traineeInPeriod(r, per)) : []);
  // the quarter before (if its trainees are loaded)
  const [py, pq] = per && /-Q/.test(per) ? per.split('-Q').map(Number) : [0, 0];
  const before = py ? (pq > 1 ? `${py}-Q${pq - 1}` : `${py - 1}-Q4`) : '';
  const B = before ? rows.filter((r) => traineeInPeriod(r, before)) : [];
  const bs = B.length ? traineeStats(B) : null;
  const bl = bs ? `${before.split('-Q')[1]} квартал ${before.slice(0, 4)}` : '';
  const D = (now, was, good) => (bs ? diff(now, was, bl, good) : null);
  const head = (t) => `<p class="ov-group">${esc(t)}</p>`;
  const now = traineesNowSummary(tr.now.rows);
  const nowHtml = now.n ? head('Стажуються зараз') + kpisHtml([
    tile(nf(now.n), 'Стажерів зараз', `навчаються ${nf(now.learn)} · оцінюються ${nf(now.evaluated)} · період завершився ${nf(now.over)}`, false, { open: 'now:all' }),
    tile(nf(now.attn), 'Потребують уваги', `${pct((now.attn / now.n) * 100)} стажерів`, false, { open: 'now:attn', alarm: now.attn > 0,
      hint: ['Довго без наставника, сильно відстають від графіка ППС, не виконують норму наприкінці періоду або не мають програми ППС.'] }),
    tile(nf(now.noMentorLong), `Без наставника понад ${now.noMentorDays} днів`, `усього без наставника ${nf(now.noMentor)}`, false, { open: now.noMentorLong ? 'now:nomentor' : 'now:attn', alarm: now.noMentorLong > 0 }),
  ]) : '';
  const resHtml = st.n ? head(`Результати стажування · ${perL}`) + kpisHtml([
    tile(st.all.pct, 'Успішність стажування', `${nf(st.all.ok)} з ${nf(st.all.judged)}${st.pending ? ` · ще стажуються ${nf(st.pending)}` : ''}`, true,
      { open: `results:${per}`, hint: ['Успішні / усі, хто завершив або звільнився під час стажування.', 'Продавці – обидві норми на годину; бек-посади – критерії посади у Feed.'], delta: D(st.all.pct, bs && bs.all.pct) }),
    tile(st.goneR, 'Звільнені під час стажування', `${nf(st.gone)} з ${nf(st.n)}`, 'rev', { open: `results:${per}`, hint: ['Частка стажерів кварталу, які звільнилися до завершення стажування.'], delta: D(st.goneR, bs && bs.goneR, -1) }),
    tile(st.test, 'Підсумковий тест ППС', `середній бал · тестів: ${nf(st.tests)}`, true, { open: `results:${per}`, hint: ['Середній бал серед тих, хто склав підсумковий тест.'], delta: D(st.test, bs && bs.test) }),
  ]) : '';
  return block('start', 'start', [], '', nowHtml + resHtml || '<div class="ov-empty">Ще немає даних</div>');
}
function openStart(where) { // 'now:<whom>' | 'results:<period>'
  const [view, what] = where.split(':'), tr = state.trainees;
  tr.view = view;
  if (view === 'now') traineesNowShow(what);
  else Object.assign(tr, { period: what, region: '', store: '', position: '', status: '', search: '' });
  openPart('trainees');
}

async function rDaily() {
  const posKeys = [...new Set(state.streams.filter((x) => x.streamType === 'attestation').map((x) => x.streamKey))];
  const ORDER = ['Директор', 'Товарознавець', 'Продавець', 'Касир', 'Комірник', 'Сервіс менеджер'];
  posKeys.sort((a, b) => (ORDER.indexOf(a) + 1 || 99) - (ORDER.indexOf(b) + 1 || 99));
  const [ov, att, ...byPos] = await Promise.all([sum('overall', 'overall'), sum('attestation', ATTESTATION_ALL), ...posKeys.map((k) => sum('attestation', k))]);
  const eng = await api(`/api/engagement?${qs({ periodId: ov.periodId || '' })}`).catch(() => null);
  const e = (eng && eng.groups && eng.groups.all) || {};
  const [ovPs, attPs] = await Promise.all([periods('overall', 'overall'), periods('attestation', ATTESTATION_ALL)]);
  const ovP = ovPs.find((p) => p.id === ov.periodId); const attP = attPs.find((p) => p.id === att.periodId);
  const ovL = (ovP || {}).label || ''; const attL = (attP || {}).label || '';
  // the quarter before
  const ovB = prevQuarter(ovPs, ovP); const attB = prevQuarter(attPs, attP);
  const [ovS, attS, engB] = await Promise.all([
    ovB ? sum('overall', 'overall', ovB.id) : null, attB ? sum('attestation', ATTESTATION_ALL, attB.id) : null,
    ovB ? api(`/api/engagement?${qs({ periodId: ovB.id })}`).catch(() => null) : null]);
  const eb = (engB && engB.groups && engB.groups.all) || {};
  const attPeople = (x) => (x.count || 0) + (x.noAssignment || 0) + (x.scoreOnly || 0);
  const attCov = (x) => (x && attPeople(x) ? ((x.scoreCount || 0) / attPeople(x)) * 100 : null);
  const t = ov.totals || {}; const a = att.totals || {};
  const aPeople = (a.count || 0) + (a.noAssignment || 0) + (a.scoreOnly || 0);
  const posRow = posKeys.length ? `<div class="kch-pos"><span class="muted">Атестація за посадами${attL ? ` · ${esc(attL)}` : ''}:</span> ${posKeys.map((k, i) => {
    const v = sAvg(byPos[i].totals);
    return `<span class="kch-pos-item">${esc(k)} <span class="pill cell ${cls(v)}">${pct(v)}</span></span>`;
  }).join('')}</div>` : '';
  return block('daily', 'daily', [
    tile(e.n ? e.sum / e.n : null, 'Залученість до навчання', e.n ? `${ovL} · охоплення ${pct((e.covered / e.people) * 100)}` : 'немає даних', true,
      { hint: ['Середній прогрес по людях: пройдені заняття / пройдені та прострочені.', 'Люди без призначень – лише в охопленні.', 'Поки квартал триває, цифра ще змінюється.'], delta: diff(e.n ? e.sum / e.n : null, eb.n ? eb.sum / eb.n : null, ovB && ovB.label) }),
    tile(sAvg(t), 'Все навчання: середня оцінка', `${nf(t.scoreCount)} з оцінкою`, true, { hint: ['Як люди складають тести: середнє по людях, лише за пройденими темами.', 'Непройдені теми оцінку не знижують, їх видно в залученості.'], delta: diff(sAvg(t), ovS && sAvg(ovS.totals), ovB && ovB.label) }),
    tile(nf(t.notStarted), 'Все навчання: ще не розпочали', t.count ? `${pct((t.notStarted / t.count) * 100)} від тих, кому призначено` : '', false, { lessShare: t.count ? (t.notStarted / t.count) * 100 : null }),
    tile(sAvg(a), 'Атестація: середня оцінка', `${attL} · усі посади`, true, { hint: ['Як люди складають тести: середнє по людях, лише за пройденими темами.', 'Хто не пройшов, той не враховується.', 'Продавець – оцінка АТТ, без оцінки не враховується.'], delta: diff(sAvg(a), attS && sAvg(attS.totals), attB && attB.label) }),
    tile(aPeople ? ((a.scoreCount || 0) / aPeople) * 100 : null, 'Атестація: залученість', `мають оцінку ${nf(a.scoreCount)} з ${nf(aPeople)}`, true, { hint: ['Скільки працівників мають оцінку атестації.'], delta: diff(attCov(a), attS && attCov(attS.totals || {}), attB && attB.label) }),
    tile(nf(a.notStarted), 'Атестація: ще не розпочали', attL, false, { lessShare: a.count ? (a.notStarted / a.count) * 100 : null }),
  ], '', posRow);
}

// «Skills HUB»: the latest stream (the data is shared with the tab)
async function skillsTiles() {
  if (!state.skills) state.skills = await api('/api/skills');
  if (!state.skills.rows.length) return [];
  const sk = window.LeaderHub.skillsOverview(state.skills);
  const skL = `потік ${sk.y}`, wasL = `потік ${sk.y - 1}`;
  const p100 = (v) => (v == null ? null : v * 100);
  return [
    tile(nf(sk.now.n), 'Skills HUB: учасників', skL, false, { hint: ['Хто склав хоча б один тест або здав хоча б одне домашнє завдання.'] }),
    tile(p100(sk.now.succ), 'Skills HUB: завершили успішно', `${skL} · ${sk.now.ok} з ${sk.now.n}`, true, { hint: ['Успішні за статусом відділу навчання / усі учасники потоку.'], delta: sk.was && diff(p100(sk.now.succ), p100(sk.was.succ), wasL) }),
    tile(sk.now.cs == null ? '—' : sk.now.cs.toFixed(2).replace('.', ','), 'Skills HUB: CSAT навчання', `${skL} · ${sk.now.csN} відповідей, шкала 1–5`),
  ];
}

async function rPlus() {
  if (!state.aepAvailable) return block('plus', 'plus', await skillsTiles());
  const s = await sum('aep', 'aep');
  const t = s.totals || {};
  const ps = await periods('aep', 'aep');
  const cur = ps.find((p) => p.id === s.periodId); const label = (cur || {}).label || '';
  const pb = prevQuarter(ps, cur);
  const tb = pb ? (await sum('aep', 'aep', pb.id)).totals || {} : {};
  // the same as the AEP part of «Проєкти» (renderKPIs)
  const topics = Object.values(s.byPosition || {});
  const held = topics.reduce((n, b) => n + (b.sessions || []).filter((se) => se.held).length, 0);
  const perSession = held > 0 ? t.completed / held : null;
  const projected = perSession !== null ? perSession * t.count : null;
  const plannedHeld = topics.reduce((n, b) => {
    const h = (b.sessions || []).filter((se) => se.held).length;
    return n + (b.count ? b.assigned * (h / b.count) : 0);
  }, 0);
  return block('plus', 'plus', [
    tile(t.assigned ? (t.completed / t.assigned) * 100 : null, 'AEP: загальна залученість', `${label} · прийшли ${nf(t.completed)} з ${nf(t.assigned)} запланованих`, true,
      { hint: ['Прийшли на сесії / заплановані учасники.'], delta: diff(t.assigned ? (t.completed / t.assigned) * 100 : null, tb.assigned ? (tb.completed / tb.assigned) * 100 : null, pb && pb.label) }),
    tile(projected !== null && plannedHeld > 0 ? (projected / plannedHeld) * 100 : null, 'AEP: прогнозована залученість', 'за проведеними сесіями', true),
    tile(`${nf(held)} з ${nf(t.count)}`, 'AEP: проведено сесій', `${label} · із запланованих`),
    ...await skillsTiles(),
  ], '');
}

async function rUp() {
  const rs = state.reserve || (state.reserve = { data: null });
  if (!rs.data) rs.data = await api('/api/reserve'); // shared with «Кадровий резерв»
  const posts = window.LeaderHub.overview(rs.data);
  return block('up', 'up', posts.flatMap((p) => [
    tile(`${p.res} · ${p.pot}`, `${p.grp}: резерв · потенційні`, 'кадровий резерв · потенційні, працюють зараз'),
    tile(p.cov == null ? null : p.cov * 100, `${p.grp}: покриття вакансій HiPo`, `HiPo ${p.res + p.pot} · вакансій ${Math.round(p.vac)} на рік`, true, { hint: ['(Кадровий резерв + потенційні) / вакансії на рік, середнє за 2 роки.'] }),
  ]));
}

// «Детальніше →»: the level's first part
const GO = isKcNow => (isKcNow ? { start: ['trainees'], daily: ['overall', 'all'], plus: ['trn'], up: ['reserve'] }
  : { start: ['trainees'], daily: ['overall'], plus: ['project'], up: ['reserve'] });
function go(where) {
  const [tab, sub] = GO(isKc())[where] || [];
  if (tab === 'project') state.selectedProjectKind = state.aepAvailable ? 'aep' : 'skills';
  if (tab) openPart(tab, sub);
}

window.renderHomeView = async function renderHomeView() {
  const area = document.getElementById('content-area');
  area.innerHTML = '<div class="card"><span class="spinner"></span> Завантаження…</div>';
  if (isEmptyUnit()) {
    area.innerHTML = `<div class="ov-list">${['start', 'daily', 'plus', 'up'].map((lv) => block(lv, lv, [], '', '<div class="ov-empty">Дані ще не підключені</div>')).join('')}</div>`;
    area.querySelectorAll('[data-go]').forEach((b) => b.addEventListener('click', () => openPart(levelParts(b.dataset.go)[0].tab)));
    return;
  }
  const kc = isKc(); const unit = state.unit;
  const all = kc
    ? [[start, 'start'], [daily, 'daily'], [plus, 'plus'], [reserve, 'up']]
    : [[rStart, 'start'], [rDaily, 'daily'], [rPlus, 'plus'], [rUp, 'up']];
  // only the levels the role can open (the server gives the regional team its own regions)
  const parts = all.filter(([, lv]) => levelParts(lv).length);
  const html = await Promise.all(parts.map(([f, lv]) => f().catch((e) => { console.error(lv, e); return failed(lv); })));
  if (state.tab !== 'home' || state.unit !== unit) return; // the user moved on while it loaded
  area.innerHTML = `<div class="kc-start kc-home ov-list">${html.join('')}</div>`;
  area.querySelectorAll('[data-go]').forEach((b) => b.addEventListener('click', () => go(b.dataset.go)));
  area.querySelectorAll('[data-open]').forEach((b) => b.addEventListener('click', () => openStart(b.dataset.open)));
};
})();
