/* КЦ: «KPI» (KPI відділу навчання КЦ за півріччями, /api/kc-kpi, kc_kpi.py)
   and «Щоденне навчання» → «Тренінги» (журнал тренінгів, /api/kc-trainings).
   renderKcKpiView() / renderKcTrainingsView() are called from refreshAll() in app.js. */
(() => {
'use strict';
const esc = (s) => escapeHtml(s == null ? '' : String(s));
const num1 = (v) => (Math.round(v * 10) / 10).toFixed(1).replace('.', ',');
const fmtPct = (v) => (v == null || Number.isNaN(v) ? '—' : `${num1(v)}%`);
const cls = (v) => (v == null ? 'c-none' : v >= 80 ? 'c-good' : v >= 60 ? 'c-yellow' : 'c-red');
const numIn = (v) => (v == null ? '' : String(v).replace('.', ','));
const fmtD = (iso) => (iso ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}` : '');

function tile(value, label, sub, colored) {
  const v = typeof value === 'number' ? fmtPct(value) : esc(value ?? '—');
  return `<div class="kpi-tile"><div class="kpi-value ${colored && typeof value === 'number' ? `kcs-${cls(value)}` : ''}">${v}</div><div class="kpi-label">${esc(label)}</div>${sub ? `<div class="kpi-sub">${sub}</div>` : ''}</div>`;
}
function card(title, note, body, extra) {
  return `<div class="card"><div class="kcs-card-head"><h3>${esc(title)}</h3>${extra || ''}</div>${note ? `<p class="small-note">${note}</p>` : ''}${body}</div>`;
}
const bar = (v) => (v == null ? '<span class="muted">—</span>'
  : `<span class="kcs-bar"><i style="width:${Math.max(0, Math.min(100, v))}%"></i></span> <span class="kcs-${cls(v)}">${fmtPct(v)}</span>`);

/* ===================== KPI ===================== */

const K = { half: null, open: {} };
let KD = null;

async function save(k, v) {
  await api('/api/kc-kpi', { method: 'PUT', body: JSON.stringify({ half: KD.half, k, v }) });
}

function focusBlock(role) {
  const metrics = Object.keys(role.focus);
  if (!metrics.length) return '';
  const sets = Object.fromEntries(metrics.map((m) => [m, new Set(role.focus[m].keys)]));
  const ro = KD.canEdit ? '' : 'disabled';
  let last = '';
  const rows = KD.universe.map((u) => {
    const head = u.dept !== last ? `<tr class="kck-dept"><td colspan="${metrics.length + 2}">${esc(u.dept)}</td></tr>` : '';
    last = u.dept;
    return `${head}<tr><td>${esc(u.pos)}${u.lead ? ' <span class="muted">· керівник</span>' : ''}</td><td class="muted">${u.n}</td>${metrics.map((m) => `<td class="kck-mc"><input type="checkbox" ${ro} data-focus="${role.id}|${m}" value="${esc(u.k)}" ${sets[m].has(u.k) ? 'checked' : ''}></td>`).join('')}</tr>`;
  }).join('');
  const summary = metrics.map((m) => `${esc(role.focus[m].label)}: <b>${sets[m].size}</b>${role.focus[m].custom ? ' (змінено)' : ''}`).join(' · ');
  const key = `${KD.half}:${role.id}`;
  return `<details class="kck-focus" data-fkey="${key}" ${K.open[key] ? 'open' : ''}><summary><b>Фокуси</b> – які посади входять у факт (посад у фокусі). <span class="muted">${summary}</span></summary>
    <p class="small-note">За замовчуванням: групи продажу, СПП, чат і соц. медіа без керівників; з 1 півр. 2027 у рівні знань і залученості – також відділ підтримки. Позначки зберігаються окремо для кожного півріччя. Посади – з останнього звіту КЦ.
    ${KD.canEdit ? `<button type="button" class="btn btn-secondary btn-sm" data-focus-reset="${role.id}">Повернути за замовчуванням</button>` : ''}</p>
    <div class="table-scroll"><table class="data-table kck-focus-table"><thead><tr><th>Посада</th><th>Осіб</th>${metrics.map((m) => `<th class="kck-mc">${esc(role.focus[m].label)}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div></details>`;
}

function roleCard(role) {
  const ed = KD.canEdit;
  const rows = role.items.map((it, i) => {
    const fact = it.manual && ed
      ? `<input class="kcs-in kck-num" data-manual="${it.key}" value="${numIn(it.fact)}" placeholder="внести" inputmode="decimal"> <span class="muted">%</span>`
      : bar(it.fact);
    const t = ed ? `<input class="kcs-in kck-num" data-t="${role.id}|${it.key}|t" value="${numIn(it.target)}" placeholder="ціль" inputmode="decimal">` : (it.target == null ? '<span class="muted">—</span>' : fmtPct(it.target));
    const w = ed ? `<input class="kcs-in kck-num" data-t="${role.id}|${it.key}|w" value="${numIn(it.weight)}" inputmode="decimal">` : `${num1(it.weight).replace(',0', '')}%`;
    return `<tr><td>${i + 1}</td><td><b>${esc(it.label)}</b><div class="small-note">${esc(it.desc)}</div></td><td>${fact}</td><td>${t}</td><td>${w}</td><td>${bar(it.achievement)}</td></tr>`;
  }).join('');
  const ws = Math.round(role.weightSum * 10) / 10;
  return card(`🎯 ${role.title} · KPI посади`, `<b>Мета посади (чернетка):</b> ${esc(role.goal)}`,
    focusBlock(role) + `<div class="table-scroll"><table class="data-table kck-table"><thead><tr><th>№</th><th>Метрика</th><th>Факт</th><th>Ціль на півріччя, %</th><th>Вага, %</th><th>Виконання</th></tr></thead><tbody>${rows}</tbody>
    <tfoot><tr><td></td><td colspan="4"><b>Індекс виконання</b> <span class="muted">(Σ вага × виконання; виконання = факт / ціль, не більше 100%)${ws !== 100 ? ` · <span class="kcs-c-red">сума ваг ${num1(ws).replace(',0', '')}%</span>` : ''}</span></td>
    <td>${role.index != null ? bar(role.index) : '<span class="muted">внесіть цілі й факт для всіх метрик</span>'}</td></tr></tfoot></table></div>`);
}

function renderKpi(area) {
  const m = KD.metrics;
  const halfLabel = (KD.halves.find((h) => h.k === KD.half) || {}).label || KD.half;
  const sw = KD.halves.map((h) => `<button class="position-chip ${h.k === KD.half ? 'active' : ''}" data-half="${h.k}">${esc(h.label)}</button>`).join('');
  const src = (t) => `<span class="muted">${esc(t)}</span>`;
  area.innerHTML = `<div class="kc-start lh-root kc-kpi">
    <div class="kcs-seg" role="group" aria-label="Півріччя">${sw}</div>
    ${KD.hasData ? '' : `<div class="card"><p class="small-note" style="margin:0">За ${esc(halfLabel)} фактичних даних ще немає – цілі, ваги й фокуси можна внести заздалегідь.</p></div>`}
    <div class="card"><div class="kcs-card-head"><h3>📊 Метрики відділу · ${esc(halfLabel)}</h3></div>
      <p class="small-note">За фокусами керівника відділу навчання КЦ (рівень знань новачків – за фокусами фахівця). Фільтри дашборда тут не діють.</p>
      <div class="kck-group">Адаптація</div>
      <div class="kpi-grid kcs-3">
        ${tile(m.knowNew.v, '% Рівень знань (новачків)', `${esc(m.knowNew.d)} · ${src('Feed')}`, true)}
        ${tile(m.csatNew.v, 'CSAT навчання (новачків)', `${esc(m.csatNew.d)}`, true)}
        ${tile(m.succNew.v, '% Успішність новачків', `${esc(m.succNew.d)} · ${src('BI за весь період + ручні статуси')}`, true)}
      </div>
      <div class="kck-group">Ефективність</div>
      <div class="kpi-grid">
        ${tile(m.know.v, '% Рівень знань', `${esc(m.know.d)} · ${src('Feed')}`, true)}
        ${tile(m.eng.v, '% Пройдених занять', `${esc(m.eng.d)} · ${src('Feed')}`, true)}
        ${tile(m.csat.v, 'CSAT навчання', `Опитування щоденного навчання – логіка на погодженні · ${src('вручну')}`, true)}
        ${tile(m.hiper.v, '% HiPer', `Визначення HiPer ще не погоджене · ${src('вручну')}`, true)}
      </div>
      <p class="small-note" style="margin:0"><b>Наскрізні метрики HR (моніторинг)</b> · % плинність новачків: <b>${fmtPct(KD.churnNew)}</b> <span class="muted">(BI${KD.biAsOf ? ` станом на ${fmtD(KD.biAsOf)}` : ''})</span> · % плинність HiPer: <b>—</b> <span class="muted">(немає визначення)</span></p>
    </div>
    ${KD.roles.map(roleCard).join('')}
    <p class="small-note">${KD.canEdit ? 'Цілі, ваги, фокуси й ручні значення зберігаються на сервері окремо для кожного півріччя.' : 'Цілі, ваги, фокуси й ручні значення вносить керівник навчання КЦ.'} Фокуси впливають лише на KPI: «Стартове навчання», «Щоденне навчання» й «Атестація» рахують усіх.</p>
  </div>`;
  bindKpi(area);
}

function bindKpi(area) {
  area.querySelectorAll('[data-half]').forEach((b) => { b.onclick = () => { K.half = b.dataset.half; window.renderKcKpiView(); }; });
  area.querySelectorAll('details[data-fkey]').forEach((d) => d.addEventListener('toggle', () => { K.open[d.dataset.fkey] = d.open; }));
  const run = async (fn) => {
    try { await fn(); showToast('Збережено'); await window.renderKcKpiView(); } catch (e) { showToast(e.message, true); await window.renderKcKpiView(); }
  };
  area.querySelectorAll('[data-t]').forEach((el) => {
    el.onchange = () => run(async () => {
      const [role, metric] = el.dataset.t.split('|');
      const box = area.querySelectorAll(`[data-t^="${role}|${metric}|"]`);
      const v = {};
      box.forEach((x) => { v[x.dataset.t.split('|')[2]] = x.value.trim(); });
      // the weight left as the default is not stored
      const item = KD.roles.find((r) => r.id === role).items.find((i) => i.key === metric);
      if (v.w !== '' && Number(v.w.replace(',', '.')) === item.weightDefault) v.w = '';
      await save(`t:${role}:${metric}`, v.t === '' && v.w === '' ? null : v);
    });
  });
  area.querySelectorAll('[data-manual]').forEach((el) => {
    el.onchange = () => run(() => save(`manual:${el.dataset.manual}`, el.value.trim() || null));
  });
  area.querySelectorAll('[data-focus]').forEach((el) => {
    el.onchange = () => run(async () => {
      const [role, metric] = el.dataset.focus.split('|');
      const keys = [...area.querySelectorAll(`[data-focus="${role}|${metric}"]:checked`)].map((x) => x.value);
      await save(`focus:${role}:${metric}`, keys);
    });
  });
  area.querySelectorAll('[data-focus-reset]').forEach((b) => {
    b.onclick = () => run(async () => {
      const role = KD.roles.find((r) => r.id === b.dataset.focusReset);
      for (const m of Object.keys(role.focus)) await save(`focus:${role.id}:${m}`, null);
    });
  });
}

window.renderKcKpiView = async function renderKcKpiView() {
  const area = document.getElementById('content-area');
  if (!KD) area.innerHTML = '<div class="card"><span class="spinner"></span> Розрахунок KPI…</div>';
  const y = window.scrollY;
  KD = await api(`/api/kc-kpi?${qs({ half: K.half || '' })}`);
  K.half = KD.half;
  renderKpi(area);
  window.scrollTo(0, y);
};

/* ===================== Тренінги ===================== */

const T = { year: null, edit: null };
let TD = null;
const numv = (x) => { const n = parseFloat(String(x ?? '').replace(',', '.')); return Number.isFinite(n) ? n : null; };
const links = (s) => String(s || '').split(/\s*\n\s*|\s+(?=https?:)/).map((x) => x.trim()).filter(Boolean);
const canAdd = () => ['kc', 'kc_lead'].includes(state.role) || !!(state.sessionData || {}).accessOwner;

function trnForm(t) {
  const v = (k) => esc(t[k] ?? '');
  const inp = (k, ph, type = 'text') => `<input class="kcs-in" type="${type}" data-f="${k}" value="${v(k)}" placeholder="${esc(ph)}">`;
  const ta = (k, ph, rows = 2) => `<textarea class="kcs-in" data-f="${k}" rows="${rows}" placeholder="${esc(ph)}">${v(k)}</textarea>`;
  return `<div class="kck-form">
    <div class="kck-grid">
      <label>Назва тренінгу *${inp('title', 'Напр.: Робота із запереченнями')}</label>
      <label>Дата проведення${inp('date', '', 'date')}</label>
      <label>Тренер${inp('trainer', 'ПІБ тренера')}</label>
      <label>Аудиторія${inp('audience', 'Посади / відділ / група')}</label>
    </div>
    <div class="kck-sec">🎯 Мета</div>
    <div class="kck-grid">
      <label class="span2">Ціль тренінгу${ta('goal', 'Який результат має дати тренінг')}</label>
      <label class="span2">Замовник${inp('customer', 'Хто замовив: керівник / відділ')}</label>
      <label class="span4">Опис тренінгу${ta('desc', 'Програма, формат, тривалість', 3)}</label>
    </div>
    <div class="kck-sec">🧑‍🏫 Проведення</div>
    <div class="kck-grid">
      <label>Запрошено, осіб${inp('invited', '0')}</label>
      <label>Прийшли, осіб${inp('attended', '0')}</label>
      <label class="span2">Матеріали (посилання, кожне з нового рядка)${ta('materials', 'https://…')}</label>
    </div>
    <div class="kck-sec">📈 Результат</div>
    <div class="kck-grid">
      <label>Цільовий показник${ta('kpiTarget', 'Напр.: конверсія ≥ 25% за місяць після тренінгу')}</label>
      <label>Фактичне виконання${ta('kpiFact', 'Напр.: 27% (було 21%)')}</label>
      <label>Ціль досягнута?<select class="kcs-in" data-f="kpiDone">${TD.doneOptions.map((o) => `<option ${o === (t.kpiDone || '') ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select></label>
      <label>Оцінка учасників, 1–5${inp('rating', 'напр. 4,6')}</label>
      <label class="span4">Відгуки${ta('feedback', 'Ключові відгуки учасників і замовника', 3)}</label>
    </div>
    <div class="kck-actions"><button type="button" class="btn btn-primary btn-sm" data-trn-save>Зберегти</button>
      <button type="button" class="btn btn-secondary btn-sm" data-trn-cancel>Скасувати</button>
      ${t.id && t.canDelete ? `<button type="button" class="btn btn-secondary btn-sm kck-del" data-trn-del="${t.id}">Видалити тренінг</button>` : ''}</div>
  </div>`;
}

function trnCard(t) {
  if (T.edit === t.id) return card(`✏️ Редагування: ${t.title || 'тренінг'}`, '', trnForm(t));
  const inv = numv(t.invited); const att = numv(t.attended);
  const L = links(t.materials);
  const done = t.kpiDone ? `<span class="pill cell ${t.kpiDone === 'Так' ? 'c-good' : t.kpiDone === 'Ні' ? 'c-red' : 'c-yellow'}">Ціль: ${esc(t.kpiDone)}</span>` : '';
  const editBtn = canAdd() ? `<button type="button" class="btn btn-secondary btn-sm" data-trn-edit="${t.id}">Редагувати</button>` : '';
  return `<div class="card kck-trn">
    <div class="kcs-card-head"><div><h3>${esc(t.title || 'Без назви')}</h3><div class="small-note">${t.date ? fmtD(t.date) : 'дата не вказана'}${t.trainer ? ` · тренер ${esc(t.trainer)}` : ''}${t.audience ? ` · ${esc(t.audience)}` : ''}</div></div><div class="kck-badges">${done}${editBtn}</div></div>
    <div class="kck-cols">
      <div><div class="kck-sec">🎯 Мета</div><p>${esc(t.goal || '—')}</p><p class="small-note">Замовник: ${esc(t.customer || '—')}</p>${t.desc ? `<p class="small-note">${esc(t.desc)}</p>` : ''}</div>
      <div><div class="kck-sec">🧑‍🏫 Проведення</div><p>Запрошено <b>${esc(t.invited || '—')}</b> · прийшли <b>${esc(t.attended || '—')}</b>${inv && att != null ? ` · явка ${fmtPct((att / inv) * 100)}` : ''}</p>
        ${L.length ? `<p>${L.map((u, k) => (/^https?:\/\//.test(u) ? `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">📎 Матеріал ${k + 1}</a>` : esc(u))).join('<br>')}</p>` : '<p class="small-note">Матеріалів немає</p>'}</div>
      <div><div class="kck-sec">📈 Результат</div><p>Ціль: ${esc(t.kpiTarget || '—')}</p><p>Факт: ${esc(t.kpiFact || '—')}</p>${t.rating ? `<p>Оцінка учасників: <b>${esc(String(t.rating).replace('.', ','))}</b> / 5</p>` : ''}${t.feedback ? `<p class="small-note">«${esc(t.feedback)}»</p>` : ''}</div>
    </div>
    <p class="small-note kck-meta">Вніс: ${esc(t.createdBy || '—')}${t.updatedBy ? ` · змінив: ${esc(t.updatedBy)}` : ''}</p></div>`;
}

function renderTrn(area) {
  const years = [...new Set(TD.items.map((t) => (t.date || '').slice(0, 4)).filter(Boolean))].sort().reverse();
  const cur = String(new Date().getFullYear());
  if (!years.includes(cur)) years.unshift(cur);
  if (!T.year) T.year = cur;
  const L = TD.items.filter((t) => T.year === 'all' || (t.date || '').startsWith(T.year) || (!t.date && T.year === cur))
    .sort((a, b) => String(b.date || '9999').localeCompare(String(a.date || '9999')) || b.id - a.id);
  const inv = L.reduce((s, t) => s + (numv(t.invited) || 0), 0);
  const att = L.reduce((s, t) => s + (numv(t.attended) || 0), 0);
  const withKpi = L.filter((t) => ['Так', 'Частково', 'Ні'].includes(t.kpiDone));
  const yes = withKpi.filter((t) => t.kpiDone === 'Так').length;
  const part = withKpi.filter((t) => t.kpiDone === 'Частково').length;
  const rat = L.map((t) => numv(t.rating)).filter((x) => x != null);
  const avgR = rat.length ? rat.reduce((s, x) => s + x, 0) / rat.length : null;
  const sw = [['all', 'Усі роки'], ...years.map((y) => [y, y])].map(([k, l]) => `<button class="position-chip ${T.year === k ? 'active' : ''}" data-tyear="${k}">${l}</button>`).join('');
  const add = T.edit === 'new' ? card('➕ Новий тренінг', 'Заповніть те, що відомо зараз; явку, результат і відгуки можна дописати після тренінгу.', trnForm({ kpiDone: '' }))
    : canAdd() ? '<button type="button" class="btn btn-primary btn-sm" data-trn-new style="margin:0 0 16px">+ Додати тренінг</button>' : '';
  area.innerHTML = `<div class="kc-start lh-root kc-kpi">
    <div class="kcs-seg" role="group" aria-label="Рік">${sw}</div>
    <div class="kpi-grid">
      ${tile(String(L.length), 'Тренінгів проведено', 'внесено тренерами')}
      ${tile(inv ? (att / inv) * 100 : null, '% Явки', `прийшли ${att} із запрошених ${inv}`, true)}
      ${tile(withKpi.length ? (yes / withKpi.length) * 100 : null, '% Досягнення цілей', `ціль досягнута в ${yes} з ${withKpi.length}${part ? ` (частково – ${part})` : ''}`, true)}
      ${tile(avgR == null ? '—' : num1(avgR).replace(/,0$/, ''), 'Оцінка учасників', rat.length ? `середня з ${rat.length} тренінгів, шкала 1–5` : 'ще не внесено')}
    </div>
    <p class="small-note" style="margin:0 0 16px">Тренінги вносять «Навчання КЦ» і «Керівник навчання КЦ». Видалити запис може його автор або керівник навчання КЦ.</p>
    ${add}
    ${L.length ? L.map(trnCard).join('') : (T.edit === 'new' ? '' : '<div class="card"><p class="small-note" style="margin:0">Тренінгів за цей період ще не внесено.</p></div>')}
  </div>`;
  bindTrn(area);
}

function bindTrn(area) {
  area.querySelectorAll('[data-tyear]').forEach((b) => { b.onclick = () => { T.year = b.dataset.tyear; renderTrn(area); }; });
  const nb = area.querySelector('[data-trn-new]');
  if (nb) nb.onclick = () => { T.edit = 'new'; renderTrn(area); };
  area.querySelectorAll('[data-trn-edit]').forEach((b) => { b.onclick = () => { T.edit = Number(b.dataset.trnEdit); renderTrn(area); }; });
  area.querySelectorAll('[data-trn-cancel]').forEach((b) => { b.onclick = () => { T.edit = null; renderTrn(area); }; });
  area.querySelectorAll('[data-trn-save]').forEach((b) => {
    b.onclick = async () => {
      const box = b.closest('.kck-form');
      const body = {};
      box.querySelectorAll('[data-f]').forEach((el) => { body[el.dataset.f] = el.value.trim(); });
      if (!body.title) { box.querySelector('[data-f="title"]').classList.add('kck-need'); showToast('Вкажіть назву тренінгу', true); return; }
      const isNew = T.edit === 'new';
      if (!isNew) body.id = T.edit;
      b.disabled = true;
      try {
        await api('/api/kc-trainings', { method: isNew ? 'POST' : 'PUT', body: JSON.stringify(body) });
        T.edit = null;
        if (body.date) T.year = body.date.slice(0, 4);
        showToast('Збережено');
        await window.renderKcTrainingsView();
      } catch (e) { showToast(e.message, true); b.disabled = false; }
    };
  });
  area.querySelectorAll('[data-trn-del]').forEach((b) => {
    b.onclick = async () => {
      if (!window.confirm('Видалити тренінг? Відновити його не вийде.')) return;
      try {
        await api('/api/kc-trainings', { method: 'DELETE', body: JSON.stringify({ id: Number(b.dataset.trnDel) }) });
        T.edit = null;
        showToast('Тренінг видалено');
        await window.renderKcTrainingsView();
      } catch (e) { showToast(e.message, true); }
    };
  });
}

window.renderKcTrainingsView = async function renderKcTrainingsView() {
  const area = document.getElementById('content-area');
  if (!TD) area.innerHTML = '<div class="card"><span class="spinner"></span> Завантаження…</div>';
  TD = await api('/api/kc-trainings');
  renderTrn(area);
};
})();
