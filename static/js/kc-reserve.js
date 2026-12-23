/* «Кадровий резерв» КЦ — the stores' reserve logic with відділи / групи
   instead of regions / stores; two target posts: «Старша зміна» (Leader Hub
   КЦ) and «Керівник групи». Subtabs: 🎓 Кадровий резерв / 🚀 Leader Hub КЦ /
   🌱 HiPo. Fed by /api/kc-reserve (kc_reserve.kc_dataset: the programme file +
   «Історія працівника (компанія)» + відділ / група from Feed). Rendered by
   renderKcReserveView(), called from refreshAll() in app.js. */
(() => {
'use strict';
const esc = (s) => escapeHtml(s == null ? '' : String(s));
const fmtD = (s) => (s ? `${s.slice(8, 10)}.${s.slice(5, 7)}.${s.slice(0, 4)}` : '');
const num1 = (v) => (Math.round(v * 10) / 10).toFixed(1).replace('.', ',').replace(/,0$/, '');
const pctv = (a, b) => (b ? (a / b) * 100 : null);
const fmtPct = (v) => (v == null || Number.isNaN(v) ? '—' : `${(Math.round(v * 10) / 10).toFixed(1).replace('.', ',')}%`);
const cmp = (a, b) => String(a ?? '').localeCompare(String(b ?? ''), 'uk', { numeric: true });
const dayMs = 86400000;
const ago = (today, days) => new Date(new Date(today).getTime() - days * dayMs).toISOString().slice(0, 10);
const days = (a, b) => Math.round((new Date(b) - new Date(a)) / dayMs);
const cls = (v) => (v == null ? 'c-none' : v >= 80 ? 'c-good' : v >= 60 ? 'c-yellow' : 'c-red');

const ST_CLS = { 'Кадровий резерв': 'c-good', 'ІПР': 'c-yellow', 'Призначення': 'c-good', 'Відмова': 'c-red', 'Звільнення': 'c-red' };
const pill = (text, c) => `<span class="pill cell ${c || 'c-none'}">${esc(text)}</span>`;
const GRADS = ['Кадровий резерв', 'ІПР', 'Призначення'];

let D = null;
const ui = { sub: 'reserve', year: null, dept: '', posIn: '', now: false, q: '', work: '', post: 'senior', hpPost: '', hpKind: '', hpDept: '', hpQ: '', donPost: 'senior' };

const canAdmin = () => !!(D && D.canAdmin);
const canPot = () => canAdmin() || state.role === 'hr_kc';
const T = (k) => D.targets.find((t) => t.key === k);
const targetOf = (rank) => (D.targets.find((t) => t.rank === (rank || 0) + 1) || {}).key || null;
const deptOf = (p) => (p && p.dept) || '—';

function tile(value, label, sub, c) {
  return `<div class="kpi-tile"><div class="kpi-value ${c || ''}">${esc(value)}</div><div class="kpi-label">${esc(label)}</div>${sub ? `<div class="kpi-sub">${sub}</div>` : ''}</div>`;
}
function card(title, note, body, extra) {
  return `<div class="card"><div class="kcs-card-head"><h3>${esc(title)}</h3>${extra || ''}</div>${note ? `<p class="small-note">${note}</p>` : ''}${body}</div>`;
}
const seg = (key, cur, items) => `<div class="kcs-seg">${items.map(([k, l]) => `<button class="position-chip ${cur === k ? 'active' : ''}" data-ui="${key}" data-v="${esc(k)}">${esc(l)}</button>`).join('')}</div>`;
const personLink = (pid, name) => `<a href="#" data-person="${esc(pid)}">${esc(name)}</a>`;

/* ---------- HiPo: кадровий резерв + потенційні ---------- */
function latestParts() {
  const latest = {};
  D.parts.forEach((p) => { if (!latest[p.pid] || latest[p.pid].year <= p.year) latest[p.pid] = p; });
  return latest;
}
// every person with a reserve status (working or not) -> [{pid, person, target, kind, how, part, since, note}]
function reserveAll() {
  const latest = latestParts();
  const out = [];
  new Set([...Object.keys(latest), ...Object.keys(D.manual)]).forEach((pid) => {
    const person = D.people[pid];
    if (!person || !person.found) return;
    const part = latest[pid];
    const m = D.manual[pid];
    let kind = null; let how = 'auto'; let since = null;
    if (part && part.status === 'Кадровий резерв') kind = 'КР';
    else if (part && part.status === 'ІПР') kind = 'П';
    if (part && kind) { const s = D.streams[part.year] || {}; since = s.end || s.start || null; }
    if (m) {
      // the programme status «Кадровий резерв» beats a hand-set «Потенційний» (as in the stores)
      if (!(m.status === 'Потенційний' && kind === 'КР')) {
        how = 'manual';
        kind = m.status === 'Кадровий резерв' ? 'КР' : m.status === 'Потенційний' ? 'П' : null;
        since = (m.at || '').slice(0, 10) || since;
      }
    }
    if (!kind) return;
    // a person counts toward the post one level above where they are now
    const target = person.inKc ? targetOf(person.rank) : (part ? 'senior' : null);
    out.push({ pid, person, target, kind, how, part, since, manual: m, note: (D.notes[pid] || {}).note || '' });
  });
  return out;
}
const hipo = () => reserveAll().filter((h) => h.person.work && h.person.inKc && h.target);
const gone = () => reserveAll().filter((h) => !h.person.work || !h.person.inKc);
const isLong = (h) => h.kind === 'П' && h.since && days(h.since, D.today) > 365;

function need(tk) { // vacancies per year: the last 2 years / 2
  const since = ago(D.today, D.needDays);
  return D.vac.filter((v) => v.t === tk && v.d >= since && v.d <= D.today).length / (D.needDays / 365);
}

/* ===================== 🎓 Кадровий резерв ===================== */
function renderOverview() {
  const hp = hipo();
  const since12 = ago(D.today, 365);
  const cols = D.targets.map((t) => {
    const n = need(t.key);
    const h = hp.filter((x) => x.target === t.key);
    const kr = h.filter((x) => x.kind === 'КР').length;
    const aps = D.aps.filter((a) => a.t === t.key && a.d >= since12 && a.d <= D.today);
    const inner = aps.filter((a) => a.cat !== 'ЗП').length;
    const cov = n ? (h.length / n) * 100 : null;
    return `<div class="card kcr-post"><h3>🎯 ${esc(t.label)}${t.prog ? ' <span class="muted">· Leader Hub КЦ</span>' : ' <span class="muted">· без програми, лише потенційні</span>'}</h3>
      <div class="kcr-need"><div><div class="kcr-num">${num1(n)}</div><div class="kpi-label">Потреба на рік</div><div class="small-note">вакансій (середнє за 2 роки)</div></div>
        <div><div class="kcr-num">${h.length}</div><div class="kpi-label">Доступно HiPo</div><div class="small-note">кадровий резерв ${kr} · потенційні ${h.length - kr}</div></div>
        <div><div class="kcr-num kcs-${cls(cov)}">${fmtPct(cov)}</div><div class="kpi-label">Покриття вакансій HiPo</div><div class="small-note">HiPo / потреба на рік</div></div>
        <div><div class="kcr-num">${fmtPct(pctv(inner, aps.length))}</div><div class="kpi-label">Внутрішні призначення</div><div class="small-note">${inner} з ${aps.length} за 12 міс</div></div></div></div>`;
  }).join('');

  // резерв по відділах (поточний відділ із Feed)
  const tp = T(ui.post);
  const depts = [...new Set([...D.groups.map((g) => g.dept), ...hp.map((h) => deptOf(h.person))])].sort(cmp);
  const onPost = (dept) => ((D.postsByDept || {})[dept] || {})[tp.rank] || 0;
  const dRows = depts.map((d) => { const h = hp.filter((x) => x.target === ui.post && deptOf(x.person) === d); return { d, kr: h.filter((x) => x.kind === 'КР').length, p: h.filter((x) => x.kind === 'П').length, post: onPost(d) }; })
    .filter((r) => r.kr + r.p + r.post > 0 || D.groups.some((g) => g.dept === r.d));
  const dTable = `<div class="table-scroll"><table class="data-table"><thead><tr><th>Відділ</th><th>Кадровий резерв</th><th>Потенційні</th><th>${esc(tp.label)} зараз</th></tr></thead><tbody>
    ${dRows.map((r) => `<tr><td>${esc(r.d)}${!r.kr && !r.p ? ' <span title="У відділі немає HiPo на цю посаду">🚩</span>' : ''}</td><td><b>${r.kr}</b></td><td>${r.p}</td><td class="muted">${r.post || '—'}</td></tr>`).join('')}
    </tbody></table></div>`;

  // покриття груп резервом
  const withHp = new Set(hp.map((h) => `${h.person.dept}|${h.person.group || h.person.dept}`));
  const gRows = D.groups.filter((g) => g.n >= 3);
  const covered = gRows.filter((g) => withHp.has(`${g.dept}|${g.group}`));
  const gTable = `<div class="table-scroll" style="max-height:340px"><table class="data-table"><thead><tr><th>Група</th><th>Відділ</th><th>Людей</th><th>HiPo</th></tr></thead><tbody>
    ${gRows.map((g) => { const n = hp.filter((h) => h.person.dept === g.dept && (h.person.group || h.person.dept) === g.group).length; return `<tr><td>${esc(g.group)}</td><td class="muted">${esc(g.dept)}</td><td>${g.n}</td><td>${n || '<span title="Немає HiPo">🚩</span>'}</td></tr>`; }).join('')}
    </tbody></table></div>`;

  // внутрішні призначення по роках
  const years = [...new Set(D.aps.filter((a) => a.d >= D.appointmentsSince && a.d <= D.today).map((a) => a.d.slice(0, 4)))].sort().reverse();
  const apRows = years.flatMap((y) => D.targets.map((t) => {
    const A = D.aps.filter((a) => a.t === t.key && a.d.startsWith(y) && a.d <= D.today);
    const c = (k) => A.filter((a) => a.cat === k).length;
    return A.length ? `<tr><td><b>${y}</b></td><td>${esc(t.label)}</td><td>${A.length}</td><td>${fmtPct(pctv(c('ВП') + c('LH'), A.length))}</td><td>${fmtPct(pctv(c('ЗП'), A.length))}</td><td>${t.prog ? fmtPct(pctv(c('LH'), A.length)) : '<span class="muted">—</span>'}</td></tr>` : '';
  })).join('');
  const apTable = `<div class="table-scroll"><table class="data-table"><thead><tr><th>Рік</th><th>Посада</th><th>Призначень</th><th>Внутрішні</th><th>Зовнішні</th><th>З Leader Hub</th></tr></thead><tbody>${apRows || '<tr><td colspan="6" class="muted">Немає призначень</td></tr>'}</tbody></table></div>`;

  // донори: з яких посад приходять (внутрішні призначення за 2 роки)
  const donSince = ago(D.today, D.needDays);
  const don = {};
  D.aps.filter((a) => a.t === ui.donPost && a.cat !== 'ЗП' && a.d >= donSince && a.d <= D.today).forEach((a) => {
    const k = a.frm || '—';
    const person = D.people[a.pid];
    const r = don[k] || (don[k] = { n: 0, depts: {} });
    r.n++;
    const d = deptOf(person);
    r.depts[d] = (r.depts[d] || 0) + 1;
  });
  const donRows = Object.entries(don).sort((a, b) => b[1].n - a[1].n);
  const donTable = `<div class="table-scroll"><table class="data-table"><thead><tr><th>Посада до призначення</th><th>Призначень</th><th>Відділ зараз</th></tr></thead><tbody>
    ${donRows.map(([k, r], i) => `<tr><td>${i < 3 ? '⭐ ' : ''}${esc(k)}</td><td><b>${r.n}</b></td><td class="small-note">${Object.entries(r.depts).sort((a, b) => b[1] - a[1]).map(([d, n]) => `${esc(d)} ${n}`).join(' · ')}</td></tr>`).join('') || '<tr><td colspan="3" class="muted">Немає внутрішніх призначень</td></tr>'}
    </tbody></table></div>`;

  // призначення і вакансії за 12 міс (обрана посада)
  const aps12 = D.aps.filter((a) => a.t === ui.post && a.d >= since12 && a.d <= D.today).sort((a, b) => cmp(b.d, a.d));
  const vac12 = D.vac.filter((v) => v.t === ui.post && v.d >= since12 && v.d <= D.today).sort((a, b) => cmp(b.d, a.d));
  const catPill = (a) => (a.cat === 'ЗП' ? pill('Зовнішнє', 'c-orange') : a.cat === 'LH' ? pill('Leader Hub КЦ', 'c-good') : pill('Внутрішнє', 'c-yellow'));

  const g = gone();
  return `<div class="grid-2">${cols}</div>
    ${seg('post', ui.post, D.targets.map((t) => [t.key, t.label]))}
    <div class="grid-2">
      ${card(`🏢 Резерв по відділах · ${tp.label}`, 'HiPo, які працюють зараз, за поточним відділом із Feed; «зараз» — скільки людей на цій посаді у відділі (Feed). 🚩 — у відділі немає HiPo на цю посаду.', dTable)}
      ${card(`🧩 Покриття груп резервом · ${fmtPct(pctv(covered.length, gRows.length))}`, `Групи КЦ (від 3 людей), де працює хоча б одна людина з HiPo: ${covered.length} з ${gRows.length}.`, gTable)}
    </div>
    <div class="grid-2">
      ${card(`🔄 Призначення · ${tp.label} · 12 міс`, '', `<div class="table-scroll" style="max-height:340px"><table class="data-table"><thead><tr><th>Дата</th><th>ПІБ</th><th>З посади</th><th>Тип</th></tr></thead><tbody>
        ${aps12.map((a) => `<tr><td>${fmtD(a.d)}</td><td>${personLink(a.pid, a.n)}</td><td>${esc(a.frm || '—')}</td><td>${catPill(a)}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">Немає</td></tr>'}</tbody></table></div>`)}
      ${card(`📉 Вакансії · ${tp.label} · 12 міс`, 'Вакансія — звільнення, підвищення, пониження або перехід з КЦ.', `<div class="table-scroll" style="max-height:340px"><table class="data-table"><thead><tr><th>Дата</th><th>Хто пішов з посади</th><th>Посада</th><th>Причина</th></tr></thead><tbody>
        ${vac12.map((v) => `<tr><td>${fmtD(v.d)}</td><td>${personLink(v.pid, v.n)}</td><td>${esc(v.pos)}</td><td>${esc(v.kind)}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">Немає</td></tr>'}</tbody></table></div>`)}
    </div>
    <div class="grid-2">
      ${card('📅 Внутрішні призначення по роках', 'Внутрішні — свої співробітники (разом із випускниками Leader Hub КЦ); зовнішні — новий прийом.', apTable)}
      ${card('⭐ Донори', 'З яких посад приходять на цільову посаду (внутрішні призначення за 2 роки). ⭐ — топ-3.', donTable, seg('donPost', ui.donPost, D.targets.map((t) => [t.key, t.label])))}
    </div>
    ${card(`🚪 Звільнені резервісти · ${g.length}`, 'Мали статус кадрового резерву чи потенційного, але вже не працюють у КЦ (за «Історією працівника (компанія)»).',
      `<div class="table-scroll"><table class="data-table"><thead><tr><th>ПІБ</th><th>Статус</th><th>Звідки</th><th>Остання посада</th><th>Дата</th></tr></thead><tbody>
      ${g.map((h) => `<tr><td>${personLink(h.pid, h.person.name)}</td><td>${h.kind === 'КР' ? 'Кадровий резерв' : 'Потенційний'}</td><td>${h.how === 'manual' ? 'вручну' : `LH КЦ ${h.part.year}`}</td><td>${esc(h.person.pos)}${h.person.inKc ? '' : ` <span class="muted">· ${esc(h.person.place || '')}</span>`}</td><td>${h.person.dismissed ? `звільнений ${fmtD(h.person.dismissed)}` : 'перейшов з КЦ'}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">Немає</td></tr>'}
      </tbody></table></div>`)}`;
}

/* ===================== 🚀 Leader Hub КЦ ===================== */
const isInvited = (p) => /запрошуємо до/i.test(p.selection);
function lhStats(parts) {
  const invited = parts.filter(isInvited);
  const grads = parts.filter((p) => GRADS.includes(p.status));
  const appointed = grads.filter((p) => p.appointed);
  const works = invited.filter((p) => (D.people[p.pid] || {}).work);
  // швидкість виходу: дні від старту до першого підвищення на старшу зміну (≤ 12 міс)
  const speeds = [];
  grads.forEach((p) => {
    const s = (D.streams[p.year] || {}).start;
    const pr = D.people[p.pid];
    if (!s || !pr) return;
    const e = (pr.ev || []).find((x) => x.mv === 'up' && x.rank >= 2 && x.d >= s);
    if (e && days(s, e.d) <= 365) speeds.push(days(s, e.d));
  });
  speeds.sort((a, b) => a - b);
  const median = speeds.length ? speeds[Math.floor((speeds.length - 1) / 2)] : null;
  return { invited, grads, appointed, works, median, speeds };
}
// how the programme ended (the file's status) and where the person is now
const LH_END = {
  'Призначені': { c: '#3b5bdb', cls: 'st-app', d: 'Призначені на цільову посаду ще під час програми (статус у файлі).' },
  'Кадровий резерв': { c: 'var(--color-green)', cls: 'st-kr', d: 'Завершили програму, готові до посади старшої зміни.' },
  'ІПР': { c: 'var(--color-yellow)', cls: 'st-ipr', d: 'Завершили програму з індивідуальним планом розвитку.' },
  'Не склали': { c: 'var(--color-red)', cls: 'st-fail', d: 'У файлі «Не сертифікований» або «Не пройшов навчання».' },
  'Відмова': { c: '#dadada', cls: 'st-ref', d: 'Відмовились від навчання.' },
  'Звільнились': { c: '#111', cls: 'st-dis', d: 'Звільнились під час навчання.' },
  'Навчаються': { c: '#8a8d95', cls: 'st-nc', d: 'Статусу у файлі ще немає.' },
};
const LH_NOW = {
  'Призначені': { c: '#3b5bdb', cls: 'st-app', d: 'Після старту потоку стали старшою зміною чи вище і працюють у КЦ.' },
  'Кадровий резерв': { c: 'var(--color-green)', cls: 'st-kr', d: 'Працюють у КЦ, у кадровому резерві, призначення ще не було.' },
  'Потенційні': { c: 'var(--color-yellow)', cls: 'st-ipr', d: 'Працюють у КЦ, ІПР або додані вручну.' },
  'Працюють без призначення': { c: '#8a8d95', cls: 'st-nc', d: 'Працюють у КЦ, але не в резерві.' },
  'Декрет чи мобілізація': { c: '#6f8fb3', cls: 'st-mob', d: 'Працівники компанії, зараз у декреті або мобілізовані.' },
  'Перейшли з КЦ': { c: '#9c36b5', cls: 'st-dir', d: 'Працюють у компанії, але не в Контакт-центрі.' },
  'Звільнились': { c: '#111', cls: 'st-dis', d: 'Не працюють за «Історією працівника (компанія)».' },
  'Немає в історії': { c: '#dadada', cls: 'st-ref', d: 'Не знайдено в «Історії працівника (компанія)».' },
};
const endOf = (p) => {
  const s = p.statusFile != null ? p.statusFile : p.status;
  return { 'Призначення': 'Призначені', 'Кадровий резерв': 'Кадровий резерв', 'ІПР': 'ІПР', 'Відмова': 'Відмова', 'Звільнення': 'Звільнились' }[s]
    || (/^не /i.test(s) ? 'Не склали' : 'Навчаються');
};
function nowOf(p) {
  const pr = D.people[p.pid] || {}, m = D.manual[p.pid];
  if (!pr.found) return 'Немає в історії';
  if (!pr.work) return 'Звільнились';
  if (/декрет|мобіліз/i.test(pr.place || '')) return 'Декрет чи мобілізація';
  if (!pr.inKc) return 'Перейшли з КЦ';
  if (p.appointed) return 'Призначені';
  if (m) return { 'Кадровий резерв': 'Кадровий резерв', 'Потенційний': 'Потенційні' }[m.status] || 'Працюють без призначення';
  return p.status === 'Кадровий резерв' ? 'Кадровий резерв' : p.status === 'ІПР' ? 'Потенційні' : 'Працюють без призначення';
}
// one person's pill
const LH_ONE = { 'Призначені': 'Призначення', 'Звільнились': 'Звільнення', 'Не склали': 'Не складено', 'Навчаються': 'Навчається', 'Потенційні': 'Потенційний', 'Працюють без призначення': 'Без призначення', 'Перейшли з КЦ': 'Поза КЦ', 'Декрет чи мобілізація': 'Декрет / мобілізація' };
const partDept = (p) => p.deptStart || (D.people[p.pid] || {}).dept || (/^група продажу/i.test(p.direction) ? 'Групи продажу' : p.direction) || '—';

function drawLh(root, area) {
  const K = LeaderHub.kit, { el, T: C, seg: sw, ff } = K, r1 = (v) => (v == null ? null : v / 100);
  Object.assign(K.MET, {
    kl_ok: ['Успішність програми', 'Завершили успішно / Почали навчання', 'Успішно – кадровий резерв, ІПР або призначення.'],
    kl_conv: ['Конверсія в посаду', 'Призначені / Завершили успішно', 'Призначення – підвищення до старшої зміни чи вище після старту потоку, за «Історією працівника (компанія)».'],
    kl_ret: ['Утримання', 'Працюють зараз / Почали навчання', 'За «Історією працівника (компанія)».'],
    kl_sp: ['Швидкість виходу на посаду', 'Медіана днів від старту потоку до призначення', 'Лише призначення протягом 12 місяців від старту.'],
    kl_left: ['Вибули з програми', 'Відмовились або звільнились під час навчання', 'Хто не склав програму, сюди не входить.'],
    kl_cs: ['CSAT навчання', 'Середня оцінка «Наскільки сподобалось навчання», 1–5', 'Анкета анонімна, є лише за роком і напрямом, тому фільтри відділу й посади на неї не діють.'],
    kl_t: ['Тест', 'Підсумковий результат тестів програми, %', 'За 2026 рік у файлі немає.'],
    kl_dz: ['Домашні завдання', 'Набрані бали / Максимум', 'За 2026 рік у файлі немає.'],
  });
  root.replaceChildren(); K.hideTip();
  // the КЦ team has no «Завантажити дані вручну», so its file goes from here
  const upload = isKcTeam() ? el('label', { class: 'btn btn-secondary btn-sm', style: 'cursor:pointer' }, '⬆️ Файл LeaderHub КЦ', el('input', { type: 'file', id: 'kc-lh-file', accept: '.xlsx,.xls', hidden: true })) : null;
  const years = [...new Set(D.parts.map((p) => p.year))].sort((a, b) => a - b);
  if (!years.length) {
    root.append(el('div', { class: 'empty-state' }, el('h2', { text: 'Ще немає даних Leader Hub КЦ' }), el('p', { text: 'Файл учасників (відповіді форми з колонками «Статус» і «Статус навчання») завантажується через «Завантажити дані вручну».' }), upload));
    return;
  }
  if (ui.year && !years.includes(ui.year)) ui.year = null;
  const set = (k, v) => { ui[k] = v; resetPageState('kl-people'); resetPageState('kl-left'); K.render(); };
  const invited = D.parts.filter(isInvited);
  const is = (p, skip) => (skip === 'year' || !ui.year || p.year === ui.year) && (skip === 'dept' || !ui.dept || partDept(p) === ui.dept) && (!ui.posIn || p.posForm === ui.posIn);
  const P = invited.filter((p) => is(p)), st = lhStats(P), n = P.length;
  const sel = (label, k, all, vals, cls) => ff(label, el('select', { 'aria-label': label, onchange: (e) => set(k, e.target.value) },
    el('option', { value: '', text: all }), vals.map((v) => el('option', { value: v, text: v, selected: v === ui[k] || null }))), cls);
  const stream = ui.year ? D.streams[ui.year] || {} : null, ad = canAdmin();
  const date = (label, id, v) => ff(label, el('input', { type: 'date', id, value: v || '', disabled: ad ? null : true }));
  root.append(el('div', { class: 'filters' },
    ff('Потік', el('select', { 'aria-label': 'Потік', onchange: (e) => set('year', Number(e.target.value) || null) }, el('option', { value: '', text: 'Усі потоки' }), years.map((y) => el('option', { value: y, text: String(y), selected: y === ui.year || null })))),
    sel('Відділ', 'dept', 'Усі відділи', K.uniqSorted(invited.map(partDept))), sel('Посада на старті', 'posIn', 'Усі посади', K.uniqSorted(invited.map((p) => p.posForm)), 'wide'),
    stream ? date('Старт', 'kc-start', stream.start) : null, stream ? date('Завершення', 'kc-end', stream.end) : null,
    el('button', { class: 'btn btn-secondary btn-sm', type: 'button', text: 'Скинути', onclick: () => { Object.assign(ui, { year: null, dept: '', posIn: '', q: '', work: '' }); set('now', ui.now); } }), upload));

  // applications: a list by department for the past streams; the current one — its own file
  const appsOf = (y, dept) => {
    const own = D.parts.filter((p) => p.year === y && !p.deptStart);
    if (own.length) return own.filter((p) => !dept || partDept(p) === dept).length;
    const A = D.feedback.apps.filter((a) => a.y === y);
    return A.length ? A.filter((a) => !dept || (a.reg || 'Не вказано') === dept).reduce((s, a) => s + a.n, 0) : null;
  };
  const appsSum = (ys, dept) => { const v = ys.map((y) => appsOf(y, dept)); return v.some((x) => x == null) ? null : v.reduce((a, b) => a + b, 0); };
  const csat = (y) => { const s = D.feedback.scores.filter((o) => o.r != null && (!y || o.y === y)); return { n: s.length, avg: s.length ? s.reduce((a, o) => a + o.r, 0) / s.length : null }; };
  const curYears = ui.year ? [ui.year] : years, narrowed = ui.dept || ui.posIn;
  const row = (L, ys, dept) => { const s = lhStats(L); return { n: L.length, apps: ui.posIn ? null : appsSum(ys, dept), ok: s.grads.length, succ: r1(pctv(s.grads.length, L.length)), app: s.appointed.length,
    conv: r1(pctv(s.appointed.length, s.grads.length)), ret: r1(pctv(s.works.length, L.length)), med: s.median }; };
  const m = row(P, curYears, ui.dept), cs = csat(ui.year), left = P.filter((p) => ['Відмова', 'Звільнення'].includes(p.status));
  const cell = (v) => K.rateCell(v), t = K.tile;
  root.append(el('div', { class: 'kpi-grid k6' },
    t(K.fmtPct(m.succ), '🎓 Успішність програми', `${m.ok} з ${n}`, K.rateCls(m.succ), 'kl_ok'),
    t(K.fmtPct(m.conv), '🚀 Конверсія в посаду', `${m.app} з ${m.ok}`, K.rateCls(m.conv), 'kl_conv'),
    t(K.fmtPct(m.ret), '🤝 Утримання', `працюють ${st.works.length} з ${n}`, K.rateCls(m.ret), 'kl_ret'),
    t(m.med == null ? '—' : `${m.med} дн.`, '⏱ Швидкість виходу', st.speeds.length ? `медіана · призначених: ${st.speeds.length}` : 'ще немає призначень', null, 'kl_sp'),
    t(String(left.length), '🚪 Вибули з програми', n ? `${K.fmtPct(left.length / n)} учасників` : '', null, 'kl_left'),
    t(narrowed || cs.avg == null ? '—' : K.num2(cs.avg), '😊 CSAT навчання', narrowed ? 'лише за потоком' : cs.n ? `з 5 · ${cs.n} відповідей` : 'немає відповідей', null, 'kl_cs')));

  // application → started → outcome, one bar
  const dict = ui.now ? LH_NOW : LH_END, stOf = ui.now ? nowOf : endOf, nameOf = (p) => p.name;
  const segs = Object.keys(dict).map((k) => ({ k, c: dict[k].c, rows: P.filter((p) => stOf(p) === k) })).filter((x) => x.rows.length);
  const out = m.apps == null ? 0 : Math.max(0, m.apps - n), all = n + out;
  const step = (v, label, sub) => el('div', { class: 'path-step' }, el('b', { text: v == null ? '—' : String(v) }), el('span', { text: label }), sub ? el('i', { text: sub }) : null);
  const arr = () => el('span', { class: 'path-arr', text: '→' });
  root.append(K.card('kl-path', '🔻 Результат навчання', `${ui.now ? `Де учасники зараз, за «Історією працівника (компанія)» на ${fmtD(D.today)}.` : 'Чим закінчилось навчання.'} Наведіть на частину смуги, щоб побачити ПІБ.`,
    el('div', { class: 'seg-row' }, sw([[false, 'На момент завершення програми'], [true, 'Зараз']], ui.now, (v) => { ui.now = v; })),
    el('div', { class: 'path-steps' }, step(m.apps, 'подали заявку'), arr(), step(n, 'почали навчання', m.apps ? `${K.fmtPct(Math.min(1, n / m.apps))} від заявок` : null), arr(),
      ui.now ? step(st.works.length, 'працюють', n ? `${K.fmtPct(m.ret)} учасників` : null) : step(m.ok, 'завершили успішно', n ? `${K.fmtPct(m.succ)} учасників` : null)),
    n ? el('div', { class: 'path-bar' },
      out ? el('div', { class: 'path-seg path-out', style: `flex:${out} 0 0`, tip: () => [el('b', { text: `Не потрапили до програми: ${out}` })] }, el('span', { text: String(out) })) : null,
      segs.map((x) => el('div', { class: 'path-seg', style: `flex:${x.rows.length} 0 0;background:${x.c};color:${K.DARK_SEG.has(x.c) || x.c === 'var(--color-red)' ? '#fff' : '#484848'}`,
        tip: () => [el('b', { text: `${x.k}: ${x.rows.length} (${K.fmtPct(x.rows.length / n)})` }), K.namesList(x.rows.map(nameOf))] }, x.rows.length / all >= 0.035 ? el('span', { text: String(x.rows.length) }) : null)))
      : el('div', { class: 'empty', text: 'Немає даних за вибраними фільтрами' }),
    el('div', { class: 'legend' }, out ? el('span', {}, el('i', { class: 'path-out' }), `Не потрапили до програми — ${out}`) : null,
      segs.map((x) => el('span', { tip: K.statusTip(dict, x.k) }, el('i', { style: `background:${x.c}` }), `${x.k} — ${x.rows.length}`)))));

  const num = (key, label, f, text, extra) => C(key, label, text || ((r) => (f(r) == null ? '—' : f(r))), Object.assign({ num: true, sortv: f }, extra));
  const pctCol = (key, label, tip) => C(key, label, (r) => K.fmtPct(r[key]), { num: true, sortv: (r) => r[key], cell: (r) => cell(r[key]), tip });
  const base = [num('apps', 'Заявок', (r) => r.apps), num('n', 'Почали', (r) => r.n), num('ok', 'Успішно', (r) => r.ok), pctCol('succ', 'Успішність', 'kl_ok')];
  const yb = el('div'), db = el('div'), pb = el('div'), lb = el('div');
  K.makeTable(yb, [C('y', 'Потік', (r) => r.y, { sortv: (r) => r.y }), ...base, pctCol('conv', 'Конверсія', 'kl_conv'), pctCol('ret', 'Утримання', 'kl_ret'),
    num('med', 'Швидкість', (r) => r.med, (r) => (r.med == null ? '—' : `${r.med} дн.`), { tip: 'kl_sp' }), num('cs', 'CSAT', (r) => r.cs, (r) => (r.cs == null || narrowed ? '—' : K.num2(r.cs)), { tip: 'kl_cs' })],
  years.map((y) => Object.assign({ y, cs: csat(y).avg }, row(invited.filter((p) => p.year === y && is(p, 'year')), [y], ui.dept))), { sort: 'y', dir: 1, rowCls: (r) => (ui.year && r.y !== ui.year ? 'faded-row' : null) });
  root.append(K.card('kl-years', '📅 Порівняння потоків', 'Фільтр потоку тут не діє, решта фільтрів діють.', yb));

  const dp = invited.filter((p) => is(p, 'dept')), noDept = !ui.posIn ? appsSum(curYears, 'Не вказано') : 0;
  K.makeTable(db, [C('d', 'Відділ', (r) => r.d, { wrap: true }), ...base, num('app', 'Призначені', (r) => r.app, null, { tip: 'kl_conv' }), pctCol('ret', 'Утримання', 'kl_ret')],
    K.uniqSorted(dp.map(partDept)).map((d) => Object.assign({ d }, row(dp.filter((p) => partDept(p) === d), curYears, d))),
    { sort: 'n', dir: -1, onRow: (r) => set('dept', ui.dept === r.d ? '' : r.d), rowCls: (r) => (ui.dept ? (ui.dept === r.d ? 'selected-row' : 'faded-row') : null) });
  root.append(K.card('kl-depts', '🏢 За відділами', `Відділ – на дату старту потоку, за 2026 рік – поточний. Натисніть на відділ, щоб застосувати фільтр; ще раз – щоб зняти.${noDept ? ` Заявок без відділу у файлі: ${noDept}.` : ''}`, db));

  // people
  const Q = P.filter((p) => !ui.q || p.name.toLowerCase().includes(ui.q.toLowerCase())), W = (p) => !!(D.people[p.pid] || {}).work, works = Q.filter(W).length;
  const list = ui.work ? Q.filter((p) => W(p) === (ui.work === 'yes')) : Q;
  let qt;
  const q = el('input', { type: 'search', class: 'search-input', id: 'kl-q', placeholder: 'Пошук за ПІБ', value: ui.q, oninput: (e) => { clearTimeout(qt); qt = setTimeout(() => {
    set('q', e.target.value.trim()); const x = root.querySelector('#kl-q'); if (x) { x.focus(); x.setSelectionRange(x.value.length, x.value.length); } }, 300); } });
  const tip = (p) => () => [el('b', { text: p.name }), el('div', { class: 'muted', text: `Потік ${p.year} · на старті: ${[p.posForm, partDept(p)].filter(Boolean).join(' · ')}` }),
    p.manager ? el('div', { text: `Керівник: ${p.manager}` }) : null, p.category ? el('div', { text: `Категорія: ${p.category}${p.quality == null ? '' : ` · якість ${Math.round(p.quality)}%`}` }) : null, el('div', { class: 'muted', text: 'Натисніть, щоб побачити історію посад' })];
  const nameCol = C('name', 'ПІБ', nameOf, { cell: (p) => el('span', { class: 'link', text: p.name, tip: tip(p), onclick: () => { K.hideTip(); openPerson(p.pid); } }) });
  const now = (p) => D.people[p.pid] || {};
  const stCol = C('st', 'Статус', endOf, { cell: (p) => el('span', { class: `pill ${LH_END[endOf(p)].cls}`, text: LH_ONE[endOf(p)] || endOf(p), tip: K.statusTip(LH_END, endOf(p)) }), sortv: (p) => Object.keys(LH_END).indexOf(endOf(p)) });
  const note = C('note', 'Коментар', (p) => p.comment2 || p.comment || '', { wrap: true });
  const yCol = C('y', 'Потік', (p) => p.year, { num: true, sortv: (p) => p.year });
  K.makeTable(pb, [nameCol, C('pos', 'Посада', (p) => now(p).pos || p.posForm), C('store', 'Відділ', (p) => (now(p).work ? now(p).dept || now(p).place : null) || partDept(p)), yCol, stCol,
    C('nw', 'Зараз', nowOf, { cell: (p) => el('span', { class: `pill ${LH_NOW[nowOf(p)].cls}`, text: LH_ONE[nowOf(p)] || nowOf(p), tip: K.statusTip(LH_NOW, nowOf(p)) }), sortv: (p) => Object.keys(LH_NOW).indexOf(nowOf(p)) }),
    C('t', 'Тест', (p) => K.fmtPct(r1(p.test)), { num: true, sortv: (p) => p.test, tip: 'kl_t' }), C('dz', 'ДЗ', (p) => K.fmtPct(r1(p.homework)), { num: true, sortv: (p) => p.homework, tip: 'kl_dz' }), note],
  list, { sort: 'st', dir: 1, page: 'kl-people' });
  root.append(K.card('kl-people', '👥 Учасники', `Посада й відділ під ПІБ – на ${fmtD(D.today)}, для звільнених – остання посада. Натисніть на ПІБ, щоб побачити історію посад.`,
    el('div', { class: 'filters-inline part-tools' }, ff('ПІБ працівника', q, 'wide')),
    el('div', { class: 'seg-row' }, sw([['', `Усі · ${Q.length}`], ['yes', `Працюють · ${works}`], ['no', `Звільнені · ${Q.length - works}`]], ui.work, (v) => { ui.work = v; resetPageState('kl-people'); })), pb));
  K.makeTable(lb, [nameCol, yCol, C('d', 'Відділ', partDept), stCol, C('why', 'Причина', note.text, { wrap: true })], left, { sort: 'y', dir: -1, page: 'kl-left' });
  root.append(K.card('kl-left', `🚪 Вибули з програми · ${left.length}`, 'Відмовились або звільнились під час навчання; причина – з файлу.', lb));
  K.renderFeedback(root, 'KC', { year: ui.year ? String(ui.year) : '', reg: '', store: narrowed },
    { by: 'за напрямами', near: 'напрямом', off: 'Фільтри відділу й посади тут не діють.', offCsat: 'Фільтри відділу й посади тут не діють.' });
}

/* ===================== 🌱 HiPo ===================== */
function hipoStatus(h) {
  if (h.kind === 'КР') return pill('Кадровий резерв', 'c-good');
  return pill(h.how === 'auto' ? 'Потенційний (ІПР)' : 'Потенційний (вручну)', 'c-yellow');
}
function renderHipo() {
  const all = hipo();
  const depts = [...new Set(all.map((h) => deptOf(h.person)))].sort(cmp);
  const q = ui.hpQ.trim().toLowerCase();
  const L = all.filter((h) => (!ui.hpPost || h.target === ui.hpPost)
    && (!ui.hpKind || (ui.hpKind === 'long' ? isLong(h) : h.kind === ui.hpKind))
    && (!ui.hpDept || deptOf(h.person) === ui.hpDept)
    && (!q || h.person.name.toLowerCase().includes(q)))
    .sort((a, b) => cmp(a.target, b.target) || cmp(a.kind, b.kind) || cmp(a.person.name, b.person.name));
  const ad = canAdmin(); const pot = canPot();
  const action = (h) => {
    if (ad) {
      const cur = h.manual ? h.manual.status : '';
      return `<select class="kcs-in" data-status="${esc(h.pid)}" title="Статус вручну"><option value="">${h.part ? `автоматично (LH КЦ ${h.part.year})` : '—'}</option>${D.manualStatuses.map((s) => `<option ${s === cur ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select>`;
    }
    if (pot && h.kind === 'П') {
      return `${isLong(h) ? `<button class="btn btn-secondary btn-sm" data-keep="${esc(h.pid)}" title="Залишити в потенційних ще на рік">✓ Залишити</button> ` : ''}<button class="btn btn-secondary btn-sm" data-drop="${esc(h.pid)}" data-auto="${h.how === 'auto' ? 1 : ''}" title="Прибрати з потенційних">✕ Прибрати</button>`;
    }
    return '';
  };
  const cnt = (f) => all.filter(f).length;
  return `
    <div class="filters">
      <div class="filter-field"><label>На посаду</label>${seg('hpPost', ui.hpPost, [['', `Усі · ${all.length}`], ...D.targets.map((t) => [t.key, `${t.label} · ${cnt((h) => h.target === t.key)}`])])}</div>
      <div class="filter-field"><label>Статус</label>${seg('hpKind', ui.hpKind, [['', 'Усі'], ['КР', `Кадровий резерв · ${cnt((h) => h.kind === 'КР')}`], ['П', `Потенційні · ${cnt((h) => h.kind === 'П')}`], ['long', `⚠️ Понад рік у потенційних · ${cnt(isLong)}`]])}</div>
    </div>
    <div class="filters">
      <div class="filter-field"><label>Відділ</label><select id="kcr-dept"><option value="">Усі відділи</option>${depts.map((d) => `<option ${d === ui.hpDept ? 'selected' : ''}>${esc(d)}</option>`).join('')}</select></div>
      <div class="filter-field filter-wide"><label>Пошук</label><input type="text" class="search-input" id="kcr-q" value="${esc(ui.hpQ)}" placeholder="ПІБ…"></div>
      ${pot ? '<div class="filter-field" style="justify-content:flex-end; margin-left:auto;"><button class="btn btn-primary btn-sm" id="kc-add-pot">+ Додати потенційного</button></div>' : ''}
    </div>
    ${card(`🌱 HiPo · ${L.length}`, 'Кадровий резерв і потенційні, які працюють у КЦ зараз — на посаду на рівень вище: фахівці → старша зміна, старша зміна → керівник групи. Учасники Leader Hub КЦ зі статусом «Кадровий резерв» і «ІПР» — автоматично; решту додають відділ навчання КЦ і HR КЦ. ⚠️ — понад рік у потенційних (ІПР — від завершення потоку, вручну — від відмітки чи «✓ Залишити»): вирішіть, чи людина досі потенційна.',
      `<div class="table-scroll"><table class="data-table kcr-hipo"><thead><tr><th>ПІБ</th><th>Відділ · група</th><th>Посада зараз</th><th>На посаду</th><th>Статус</th><th>У потенційних з</th><th>Коментар</th>${ad || pot ? '<th></th>' : ''}</tr></thead><tbody>
      ${L.map((h) => `<tr class="${isLong(h) ? 'kcr-long' : ''}">
        <td>${personLink(h.pid, h.person.name)}${isLong(h) ? ' ⚠️' : ''}</td>
        <td>${esc([h.person.dept, h.person.group && h.person.group !== h.person.dept ? h.person.group : ''].filter(Boolean).join(' · ') || '—')}</td>
        <td>${esc(h.person.pos)}</td><td>${esc(T(h.target).label)}</td><td>${hipoStatus(h)}</td>
        <td>${h.kind === 'П' && h.since ? fmtD(h.since) : '<span class="muted">—</span>'}</td>
        <td>${pot ? `<input class="kcs-in" data-note="${esc(h.pid)}" value="${esc(h.note)}" placeholder="коментар">` : esc(h.note)}</td>
        ${ad || pot ? `<td style="white-space:nowrap">${action(h)}</td>` : ''}</tr>`).join('') || `<tr><td colspan="8" class="muted">Поки нікого</td></tr>`}
      </tbody></table></div>`)}`;
}

/* ===================== page ===================== */
function render(area) {
  const up = (k) => (D.uploads[k] ? fmtUploadedAt(D.uploads[k].uploadedAt) : 'не завантажено');
  const unmatched = Object.values(D.people).filter((p) => !p.found).length;
  const body = ui.sub === 'lh' ? '<div id="kc-lh-root"></div>' : ui.sub === 'hipo' ? renderHipo() : renderOverview();
  area.innerHTML = `
  <div class="last-updated-note">Учасники Leader Hub КЦ: ${esc(up('kc_lh_participants'))} · Історія працівника (компанія): ${esc(up('company_history'))}${unmatched ? ` · <span class="error-text">не знайдено в історії: ${unmatched}</span>` : ''}</div>
  <div class="kc-start lh-root kc-reserve">
    <div class="kcr-tabs">${seg('sub', ui.sub, [['reserve', '🎓 Кадровий резерв'], ['lh', '🚀 Leader Hub КЦ'], ['hipo', `🌱 HiPo · ${hipo().length}`]])}</div>
    ${body}
  </div>`;
  if (ui.sub === 'lh') LeaderHub.kit.mount(area.querySelector('#kc-lh-root'), (root) => { drawLh(root, area); bindLh(area); }, D);
  bind(area);
}

async function reload(area) {
  const y = window.scrollY;
  D = await api('/api/kc-reserve');
  render(area || document.getElementById('content-area'));
  window.scrollTo(0, y);
}

async function setStatus(pid, status, note) {
  await api('/api/kc-reserve-status', { method: 'PUT', body: JSON.stringify({ pid, status, note: note || '' }) });
}

function bind(area) {
  area.querySelectorAll('[data-ui]').forEach((b) => { b.onclick = () => { ui[b.dataset.ui] = b.dataset.v; render(area); }; });
  area.querySelectorAll('[data-person]').forEach((a) => { a.onclick = (e) => { e.preventDefault(); openPerson(a.dataset.person); }; });
  const dept = area.querySelector('#kcr-dept');
  if (dept) dept.onchange = (e) => { ui.hpDept = e.target.value; render(area); };
  const q = area.querySelector('#kcr-q');
  if (q) q.onchange = (e) => { ui.hpQ = e.target.value; render(area); };
  const run = async (fn, msg) => { try { await fn(); showToast(msg); await reload(area); } catch (e) { showToast(e.message, true); } };
  area.querySelectorAll('[data-status]').forEach((s) => {
    s.onchange = () => run(() => setStatus(s.dataset.status, s.value, (D.manual[s.dataset.status] || {}).note), 'Статус збережено');
  });
  area.querySelectorAll('[data-keep]').forEach((b) => { b.onclick = () => run(() => setStatus(b.dataset.keep, 'Потенційний', (D.manual[b.dataset.keep] || {}).note), 'Залишено в потенційних ще на рік'); });
  area.querySelectorAll('[data-drop]').forEach((b) => {
    // a hand-added potential is simply cleared; an ІПР one is marked «Не в резерві»
    b.onclick = () => run(() => setStatus(b.dataset.drop, b.dataset.auto ? 'Не в резерві' : ''), 'Прибрано з потенційних');
  });
  area.querySelectorAll('[data-note]').forEach((i) => {
    i.onchange = () => run(() => api('/api/kc-reserve-note', { method: 'PUT', body: JSON.stringify({ pid: i.dataset.note, note: i.value }) }), 'Коментар збережено');
  });
  const add = area.querySelector('#kc-add-pot');
  if (add) add.onclick = () => openAddPotential(area);
}

// the controls of «Leader Hub КЦ»: redrawn with every filter change
function bindLh(area) {
  const saveStream = async () => {
    try {
      await api('/api/kc-lh-stream', { method: 'PUT', body: JSON.stringify({ year: ui.year, dateStart: area.querySelector('#kc-start').value, dateEnd: area.querySelector('#kc-end').value }) });
      showToast('Дати потоку збережено'); await reload(area);
    } catch (e) { showToast(e.message, true); }
  };
  if (canAdmin() && area.querySelector('#kc-start')) { area.querySelector('#kc-start').onchange = saveStream; area.querySelector('#kc-end').onchange = saveStream; }
  const file = area.querySelector('#kc-lh-file');
  if (file) {
    file.onchange = async () => {
      const f = file.files[0];
      if (!f) return;
      try {
        const lh = findKcLhSheet(XLSX.read(await f.arrayBuffer(), { type: 'array' }));
        if (!lh || !lh.participants.length) throw new Error(`«${f.name}»: не знайдено учасників LeaderHub КЦ (потрібні колонки «ПІБ» і «Табельний номер»)`);
        const resp = await api('/api/upload-kc-lh', { method: 'POST', body: JSON.stringify({ participants: lh.participants }) });
        showToast(`Leader Hub КЦ · ${resp.years.join(', ')}: завантажено ${resp.participants} учасників.`);
        await reload(area);
      } catch (e) { showToast(e.message, true); } finally { file.value = ''; }
    };
  }
}

function modal(title, body) {
  const root = document.getElementById('modal-root');
  root.innerHTML = `<div class="modal-backdrop" id="kc-backdrop"><div class="modal lh-root" style="max-width:860px"><button class="modal-close" id="kc-close">✕</button><h2>${esc(title)}</h2>${body}</div></div>`;
  const close = () => { root.innerHTML = ''; };
  root.querySelector('#kc-close').onclick = close;
  root.querySelector('#kc-backdrop').onclick = (e) => { if (e.target.id === 'kc-backdrop') close(); };
  return root;
}

function openPerson(pid) {
  const p = D.people[pid];
  if (!p) return;
  const parts = D.parts.filter((x) => x.pid === pid);
  const m = D.manual[pid];
  const n = D.notes[pid];
  const body = `
    <p class="modal-subtitle">${p.found ? `${p.work ? esc(p.pos) : `Звільнений ${fmtD(p.dismissed)} · був: ${esc(p.pos)}`} · ${esc([p.dept, p.group].filter(Boolean).join(' · ') || p.place || '')}` : 'Не знайдено в «Історії працівника (компанія)»'}</p>
    <p>Таб. № ${esc((p.tabs || []).join(', ') || '—')}${p.hire ? ` · у компанії з ${fmtD(p.hire)}` : ''}${m ? ` · вручну: ${esc(m.status)}${m.by ? ` (${esc(m.by)}, ${fmtD((m.at || '').slice(0, 10))})` : ''}` : ''}</p>
    ${n ? `<p>Коментар: ${esc(n.note)} <span class="muted">· ${esc(n.by || '')}</span></p>` : ''}
    ${parts.map((x) => `<p>Leader Hub КЦ ${x.year}: ${x.status ? pill(x.status, ST_CLS[x.status]) : '—'} ${esc(x.comment2 || x.comment)} ${x.manager ? `· керівник ${esc(x.manager)}` : ''}</p>`).join('')}
    <h3>Історія посад</h3>
    <div class="table-scroll"><table class="data-table"><thead><tr><th>Дата</th><th>З посади</th><th>На посаду</th><th>Де</th></tr></thead><tbody>
      ${(p.ev || []).slice().reverse().map((e) => `<tr><td>${fmtD(e.d)}</td><td>${esc(e.frm)}</td><td>${e.mv === 'up' ? '⬆ ' : e.mv === 'down' ? '⬇ ' : ''}${esc(e.to)}</td><td>${esc(e.unit || '')}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">Змін посади не було</td></tr>'}
    </tbody></table></div>`;
  modal(p.name || 'Працівник', body);
}

function openAddPotential(area) {
  const taken = new Set(hipo().map((h) => h.pid));
  const root = modal('Додати потенційного', `
    <p class="modal-subtitle">Працівники КЦ на рівень нижче цільової посади: фахівці — на старшу зміну, старші зміни — на керівника групи.</p>
    <div class="filters"><div class="filter-field"><label>На посаду</label><select id="kc-pot-t"><option value="">Усі</option>${D.targets.map((t) => `<option value="${t.key}">${esc(t.label)}</option>`).join('')}</select></div>
      <div class="filter-field filter-wide"><label>ПІБ</label><input type="text" class="search-input" id="kc-pot-q" placeholder="Пошук за ПІБ…"></div>
      <div class="filter-field filter-wide"><label>Коментар</label><input type="text" class="search-input" id="kc-pot-note" placeholder="Чому потенційний (необовʼязково)"></div></div>
    <div class="table-scroll" style="max-height:50vh"><table class="data-table" id="kc-pot-table"></table></div>`);
  const draw = () => {
    const q = root.querySelector('#kc-pot-q').value.trim().toLowerCase();
    const t = root.querySelector('#kc-pot-t').value;
    const rows = D.candidates.filter((c) => !taken.has(c.pid) && (!t || c.target === t) && (!q || c.name.toLowerCase().includes(q))).slice(0, 200);
    root.querySelector('#kc-pot-table').innerHTML = `<thead><tr><th>ПІБ</th><th>Відділ</th><th>Посада</th><th>На посаду</th><th></th></tr></thead><tbody>${rows.map((c) => `<tr><td>${esc(c.name)}</td><td>${esc([c.dept, c.group && c.group !== c.dept ? c.group : ''].filter(Boolean).join(' · ') || '—')}</td><td>${esc(c.pos)}</td><td>${esc(T(c.target).label)}</td><td><button class="btn btn-primary btn-sm" data-add="${esc(c.pid)}">Додати</button></td></tr>`).join('') || '<tr><td colspan="5" class="muted">Нікого не знайдено</td></tr>'}</tbody>`;
    root.querySelectorAll('[data-add]').forEach((b) => {
      b.onclick = async () => {
        b.disabled = true;
        try {
          await setStatus(b.dataset.add, 'Потенційний', root.querySelector('#kc-pot-note').value);
          taken.add(b.dataset.add); showToast('Додано в потенційні'); draw();
          await reload(area);
        } catch (e) { showToast(e.message, true); b.disabled = false; }
      };
    });
  };
  root.querySelector('#kc-pot-q').oninput = draw;
  root.querySelector('#kc-pot-t').onchange = draw;
  draw();
}

window.renderKcReserveView = async function renderKcReserveView() {
  const area = document.getElementById('content-area');
  if (!D) area.innerHTML = '<div class="card"><span class="spinner"></span> Завантаження…</div>';
  D = await api('/api/kc-reserve');
  render(area);
};
// «Огляд» КЦ: the reserve's headline figures, as on «Кадровий резерв» and «Leader Hub КЦ»
window.kcReserveOverview = async function kcReserveOverview() {
  D = await api('/api/kc-reserve');
  const hp = hipo();
  const posts = D.targets.map((t) => {
    const n = need(t.key);
    const h = hp.filter((x) => x.target === t.key);
    return { key: t.key, label: t.label, need: n, hipo: h.length, cov: n ? (h.length / n) * 100 : null };
  });
  const years = [...new Set(D.parts.map((p) => p.year))].sort((a, b) => b - a);
  const lh = years.length ? lhStats(D.parts.filter((p) => p.year === years[0])) : null;
  return {
    kr: hp.filter((x) => x.kind === 'КР').length,
    pot: hp.filter((x) => x.kind === 'П').length,
    posts,
    lhYear: years[0] || null,
    lhSucc: lh ? pctv(lh.grads.length, lh.invited.length) : null,
    lhGrads: lh ? lh.grads.length : 0, lhInvited: lh ? lh.invited.length : 0,
  };
};
})();
