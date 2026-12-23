'use strict';

/* ===================== constants ===================== */

const ATTESTATION_STREAMS = ['Директор', 'Товарознавець', 'Комірник', 'Касир', 'Сервіс менеджер', 'Продавець'];
const ATTESTATION_ALL = '__all__';

// These small leadership-track courses have a couple dozen people spread
// thin across positions and stores (mostly 1 person per store) — a
// by-position or by-store breakdown, and the Сегмент/Перша лінія filters
// that scope by position, are just noise there, unlike SEB academy where
// the numbers are meaningful.
const SPARSE_PROJECTS = ['LEADER HUB 2.0', 'SERVICE HUB'];

Chart.defaults.color = '#5f6666';
Chart.defaults.borderColor = 'rgba(218, 218, 218, .6)';
const STATUS_COLORS = {
  good: '#2abd13',
  yellow: '#f0b400',
  orange: '#fc5e0f',
  red: '#e5342a',
};

const DISTRIBUTION_LABELS = {
  lt40: '< 40% (критично)',
  from40to69: '40–69% (слабко)',
  from70to89: '70–89% (треба уваги)',
  gte90: '≥ 90% (добре)',
};

/* ===================== state ===================== */

const state = {
  unit: 'retail', // 'retail' | 'kc' — Роздріб or Контакт-центр (owner only for now)
  tab: 'overall',
  attestationPosition: null,
  projects: [], // [projectName, ...]  (SEB-style: person rows, tests/homework %)
  selectedProject: null,
  aepAvailable: false,
  selectedProjectKind: 'project', // 'project' (SEB-style) | 'aep' (topic/quarter-goal style)
  aepGoal: 100,
  aepTierFilter: '', // real roster tier filter — scoped to the attendance widgets, not the topics table
  streams: [],
  positionsConfig: [],
  filters: { region: '', store: '', position: '', segment: 'all', firstLine: 'all', search: '' },
  sort: { col: 'progress', dir: 'asc' },
  selectedPeriodId: null, // null = most recently uploaded period
  summary: null,
  periods: [],
  details: { rows: [], total: 0, shown: 0 },
  charts: {},
  loading: false,
  categoryAnalysis: { reports: [], categoryReportId: null, region: '', withApprovals: false, criteriaExpanded: false },
};

/* ===================== utils ===================== */

async function api(path, opts) {
  // Relative URL (no leading slash) so the app also works when served from a
  // subpath behind a reverse proxy, e.g. https://host/retail-lnd/.
  const res = await fetch(path.replace(/^\//, ''), {
    headers: { 'Content-Type': 'application/json' },
    ...opts,
  });
  if (res.status === 401) {
    showLogin();
    throw new Error('unauthorized');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Помилка запиту (${res.status})`);
  }
  return data;
}

function qs(params) {
  const usp = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '') usp.set(k, v);
  });
  return usp.toString();
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

function statusBucket(value) {
  if (value === null || value === undefined || Number.isNaN(value)) return null;
  if (value >= 80) return 'good';
  if (value >= 60) return 'yellow';
  return 'red';
}

// the site's one number format: one decimal, a comma
const num1 = (v) => (Math.round(v * 10) / 10).toFixed(1).replace('.', ',');
// a KPI tile's colour by the site's one scale (80 / 60); reverse – for shares where less is better
// («звільнені», «зона ризику», «ще не розпочали»); no data – grey
function accentOf(value, reverse) {
  if (value === null || value === undefined || Number.isNaN(value)) return 'muted';
  return { good: 'green', yellow: 'yellow', red: 'red' }[statusBucket(reverse ? 100 - value : value)];
}

function fmtPct(value) {
  if (value === null || value === undefined || Number.isNaN(value)) return '—';
  return `${num1(value)}%`;
}

function fmtNum(value) {
  if (value === null || value === undefined || Number.isNaN(value)) return '—';
  return Math.round(value).toLocaleString('uk-UA');
}

function avg(sum, count) {
  return count > 0 ? sum / count : null;
}

let toastTimer = null;
function showToast(message, isError, durationMs) {
  const root = document.getElementById('toast-root');
  root.innerHTML = `<div class="toast ${isError ? 'error' : ''}">${escapeHtml(message)}</div>`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { root.innerHTML = ''; }, durationMs || 4000);
}

function debounce(fn, ms) {
  let t;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
}

/* ===================== pagination (client-side, over an already-fetched
   array — 10 rows at a time, with "show all" and prev/next escape hatches,
   for the various long person-list tables around the app) ===================== */

const PAGE_SIZE = 10;

function getPageState(key) {
  if (!state._pagination) state._pagination = {};
  if (!state._pagination[key]) state._pagination[key] = { page: 0, expanded: false };
  return state._pagination[key];
}

function resetPageState(key) {
  state._pagination = state._pagination || {};
  state._pagination[key] = { page: 0, expanded: false };
}

function pageSlice(key, rows) {
  const st = getPageState(key);
  if (st.expanded) return rows;
  const start = st.page * PAGE_SIZE;
  return rows.slice(start, start + PAGE_SIZE);
}

function paginationBarHtml(key, totalRows) {
  if (totalRows <= PAGE_SIZE) return '';
  const st = getPageState(key);
  const totalPages = Math.max(1, Math.ceil(totalRows / PAGE_SIZE));
  if (st.expanded) {
    return `
      <div class="pagination-bar">
        <span class="muted">Показано всі ${totalRows}.</span>
        <button class="btn btn-secondary btn-sm pg-btn" data-action="collapse" data-key="${key}">Згорнути до ${PAGE_SIZE}</button>
      </div>`;
  }
  return `
    <div class="pagination-bar">
      <button class="btn btn-secondary btn-sm pg-btn" data-action="prev" data-key="${key}" ${st.page === 0 ? 'disabled' : ''}>← Назад</button>
      <span class="muted">Сторінка ${st.page + 1} з ${totalPages} (${totalRows} усього)</span>
      <button class="btn btn-secondary btn-sm pg-btn" data-action="next" data-key="${key}" ${st.page >= totalPages - 1 ? 'disabled' : ''}>Далі →</button>
      <button class="btn btn-secondary btn-sm pg-btn" data-action="expand" data-key="${key}">Показати всі ${totalRows}</button>
    </div>`;
}

// Call after setting a pagination-bar container's innerHTML to
// paginationBarHtml(key, ...) — wires its buttons to update page state and
// call `rerender` (the same function that drew the table + this bar).
function wirePagination(container, key, rerender) {
  if (!container) return;
  container.querySelectorAll(`.pg-btn[data-key="${key}"]`).forEach((btn) => {
    btn.onclick = () => {
      const st = getPageState(key);
      if (btn.dataset.action === 'prev') st.page = Math.max(0, st.page - 1);
      else if (btn.dataset.action === 'next') st.page += 1;
      else if (btn.dataset.action === 'expand') st.expanded = true;
      else if (btn.dataset.action === 'collapse') { st.expanded = false; st.page = 0; }
      rerender();
    };
  });
}

/* ===================== excel parsing (client-side, per LMS export spec) ===================== */

function parsePercent(v) {
  if (v === undefined || v === null || v === '') return 0;
  if (typeof v === 'number') return v <= 1 ? v * 100 : v;
  const s = String(v).replace('%', '').replace(',', '.').trim();
  const n = parseFloat(s);
  return isNaN(n) ? 0 : n;
}

function parseNum(v) {
  if (v === undefined || v === null || v === '') return 0;
  if (typeof v === 'number') return v;
  const n = parseFloat(String(v).replace(',', '.').trim());
  return isNaN(n) ? 0 : n;
}

function extractRows(sheetRows) {
  let headerIdx = -1, cols = null;
  for (let i = 0; i < sheetRows.length; i++) {
    const row = sheetRows[i];
    if (!row || !row.length) continue;
    const asStr = row.map((c) => String(c || '').trim());
    if (asStr.includes('Регіон') && asStr.includes('ПІБ')) { headerIdx = i; cols = asStr; break; }
  }
  if (headerIdx === -1) throw new Error('Не знайдено заголовок звіту (очікувались колонки «Регіон», «ПІБ»)');
  const idx = {
    region: cols.indexOf('Регіон'), store: cols.indexOf('Магазин'), position: cols.indexOf('Посада'),
    name: cols.indexOf('ПІБ'), assigned: cols.indexOf('Всього призначено'), completed: cols.indexOf('Пройдено'),
    progress: cols.indexOf('Прогрес'), score: cols.indexOf('Оцінка'),
  };
  const rows = [];
  for (let i = headerIdx + 1; i < sheetRows.length; i++) {
    const row = sheetRows[i];
    if (!row || row.length === 0) continue;
    const region = row[idx.region], name = row[idx.name];
    if (!region && !name) continue;
    const assigned = parseNum(row[idx.assigned]);
    const completed = parseNum(row[idx.completed]);
    const progress = idx.progress > -1 ? parsePercent(row[idx.progress]) : (assigned > 0 ? (completed / assigned) * 100 : 0);
    const score = idx.score > -1 ? parsePercent(row[idx.score]) : 0;
    rows.push({
      region: String(row[idx.region] || '').trim(), store: String(row[idx.store] || '').trim(),
      position: String(row[idx.position] || '').trim(), name: String(row[idx.name] || '').trim(),
      assigned, completed,
      progress: Math.round(progress * 100) / 100, score: Math.round(score * 100) / 100,
    });
  }
  return rows;
}

async function readWorkbookRows(file) {
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: 'array' });
  const sheet = wb.Sheets[wb.SheetNames[0]];
  const sheetRows = XLSX.utils.sheet_to_json(sheet, { header: 1 });
  return extractRows(sheetRows);
}

/* Project ("SEB-марафон"-style) course reports: Рейтинг/Регіон/Магазин/Посада/
   Таб.№/ПІБ/ІПН/Тест1..N/ДЗ.../Тести(%)/ДЗ("400 (70%)") — very different
   columns from the LMS assignment export above. */
function parseHomeworkCell(v) {
  const s = String(v ?? '').trim();
  const m = s.match(/^(-?[\d.,]+)\s*\(([\d.,]+)\s*%\)$/);
  if (!m) {
    const score = parseNum(v);
    return { score, max: score, percent: 0 };
  }
  const score = parseNum(m[1]);
  const percent = parsePercent(`${m[2]}%`);
  // "400 (70%)" = 400 points scored, which is 70% of that person's max at
  // this point — max isn't printed directly, so back it out from the %.
  const max = percent > 0 ? Math.round(score / (percent / 100)) : score;
  return { score, max, percent };
}

function extractProjectRows(sheetRows) {
  let headerIdx = -1, cols = null;
  for (let i = 0; i < sheetRows.length; i++) {
    const row = sheetRows[i];
    if (!row || !row.length) continue;
    const asStr = row.map((c) => String(c || '').trim());
    if (asStr.includes('Регіон') && asStr.includes('ПІБ')) { headerIdx = i; cols = asStr; break; }
  }
  if (headerIdx === -1) throw new Error('Не знайдено заголовок звіту (очікувались колонки «Регіон», «ПІБ»)');
  const idx = {
    region: cols.indexOf('Регіон'), store: cols.indexOf('Магазин'), position: cols.indexOf('Посада'),
    name: cols.indexOf('ПІБ'), tests: cols.indexOf('Тести'), homework: cols.indexOf('ДЗ'),
  };
  // Individual test columns ("Тест 1".."Тест N") — distinct from the summary
  // "Тести" column — let us count how many of the assigned tests a person
  // actually attempted, not just their average score.
  const testColumnIdx = cols
    .map((c, i) => (/^Тест \d+$/.test(c) ? i : -1))
    .filter((i) => i > -1);

  const rows = [];
  for (let i = headerIdx + 1; i < sheetRows.length; i++) {
    const row = sheetRows[i];
    if (!row || row.length === 0) continue;
    const region = row[idx.region], name = row[idx.name];
    if (!region && !name) continue;
    const hw = idx.homework > -1 ? parseHomeworkCell(row[idx.homework]) : { score: 0, max: 0, percent: 0 };
    const testsAssignedCount = testColumnIdx.length;
    const testsCompletedCount = testColumnIdx.filter((ci) => parsePercent(row[ci]) > 0).length;
    rows.push({
      region: String(row[idx.region] || '').trim(), store: String(row[idx.store] || '').trim(),
      position: String(row[idx.position] || '').trim(), name: String(row[idx.name] || '').trim(),
      testsPercent: idx.tests > -1 ? parsePercent(row[idx.tests]) : 0,
      homeworkScore: hw.score, homeworkMax: hw.max, homeworkPercent: hw.percent,
      testsAssignedCount, testsCompletedCount,
    });
  }
  return rows;
}

async function readProjectWorkbookRows(file) {
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: 'array' });
  const sheet = wb.Sheets[wb.SheetNames[0]];
  const sheetRows = XLSX.utils.sheet_to_json(sheet, { header: 1 });
  return extractProjectRows(sheetRows);
}

function detectProjectPositionClient(rows) {
  const counts = {};
  rows.forEach((r) => { if (r.position) counts[r.position] = (counts[r.position] || 0) + 1; });
  const entries = Object.entries(counts);
  if (!entries.length) return null;
  entries.sort((a, b) => b[1] - a[1]);
  return entries[0][0];
}

/* AEP ("Графік тренінгів Apple") — Training_Planning sheet: one row per
   training-session SLOT. Dates in this sheet come both as real date cells
   and as human-typed text ("Tue, Jan 16, 2024 15:00" / "Wednesday, 10 July
   2024, 10:00") — both parse fine via Date.parse / are already Date objects. */
function parseAepDate(v) {
  if (v instanceof Date) return v;
  const ts = Date.parse(v);
  return isNaN(ts) ? null : new Date(ts);
}

function aepQuarterOf(d) {
  return Math.floor(d.getMonth() / 3) + 1;
}

function formatIsoDate(d) {
  if (!d) return '';
  const y = d.getFullYear(), m = String(d.getMonth() + 1).padStart(2, '0'), day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

// "Поточний" badge on a period selector means "this is the real calendar
// quarter right now" — not "the most recently uploaded period", which can
// lag behind once a new quarter starts before that quarter's data exists.
function isCurrentQuarter(year, quarter) {
  const now = new Date();
  return Number(year) === now.getFullYear() && Number(quarter) === Math.floor(now.getMonth() / 3) + 1;
}

// AEP periods carry year/quarter columns directly; "overall"/"attestation"
// periods don't (only a free-text label), but that label is always typed via
// the upload modal's quarter+year fields in a fixed "N квартал YYYY" shape —
// parse it back out. Project periods have neither, so they never badge.
function periodIsCurrentQuarter(p) {
  if (p.year && p.quarter) return isCurrentQuarter(p.year, p.quarter);
  const m = /^(\d+)\s*квартал\s*(\d+)/.exec(p.label || '');
  return m ? isCurrentQuarter(m[2], m[1]) : false;
}

function stripTopicSlot(topic) {
  return String(topic).replace(/\s*\(#?\d+\)\s*$/, '').trim();
}

// Only "Champions" is a program-tracked tier in the source data today —
// everything else (Retail, etc.) is treated as non-program participants.
function aepTierFor(audience) {
  return String(audience || '').trim() === 'Champions' ? 'Apple чемпіони' : 'Непрограмні учасники';
}

function extractAepRows(sheetRows) {
  let headerIdx = -1, cols = null;
  for (let i = 0; i < sheetRows.length; i++) {
    const row = sheetRows[i];
    if (!row || !row.length) continue;
    const asStr = row.map((c) => String(c || '').trim());
    if (asStr.includes('Тема') && asStr.includes('Дата і час')) { headerIdx = i; cols = asStr; break; }
  }
  if (headerIdx === -1) throw new Error('Не знайдено заголовок звіту (очікувались колонки «Тема», «Дата і час»)');
  const idx = {
    program: cols.indexOf('Програма (Apple Certified / ASBIS Internal)'),
    responsible: cols.indexOf('Відповідальний'),
    eventType: cols.indexOf('Тип заходу'),
    audience: cols.indexOf('Цільова аудиторія'),
    date: cols.indexOf('Дата і час'),
    planned: cols.indexOf('Кількість учасників - план'),
    actual: cols.indexOf('Кількість учасників - факт'),
    topic: cols.indexOf('Тема'),
  };
  const rows = [];
  for (let i = headerIdx + 1; i < sheetRows.length; i++) {
    const row = sheetRows[i];
    if (!row || row.length === 0) continue;
    const topicRaw = row[idx.topic];
    if (!topicRaw || !String(topicRaw).trim()) continue;
    const d = parseAepDate(row[idx.date]);
    if (!d) continue;
    // "факт" (actual attendance) is NOT a merged column — each slot has its
    // own cell. A blank cell on a date that's already fully in the past means
    // the session happened with 0 attendance (the organizer just didn't type
    // a 0) — count it as held. A blank cell on today's/a future date means
    // it genuinely hasn't been reported yet — it only becomes "held" once the
    // file is re-uploaded with факт filled in, not just because time passed.
    const actualRaw = row[idx.actual];
    const actualEntered = actualRaw !== '' && actualRaw !== undefined && actualRaw !== null;
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const startOfEventDay = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    const held = actualEntered || startOfEventDay < startOfToday;
    rows.push({
      program: String(row[idx.program] || '').trim(),
      responsible: String(row[idx.responsible] || '').trim(),
      eventType: String(row[idx.eventType] || '').trim(),
      tier: aepTierFor(row[idx.audience]),
      topic: stripTopicSlot(topicRaw),
      planned: parseNum(row[idx.planned]),
      actual: parseNum(actualRaw),
      held,
      date: d.toISOString(),
      year: d.getFullYear(),
      quarter: aepQuarterOf(d),
    });
  }
  return rows;
}

// "Apple_Certified_-_Attendance" sheet — one row per PERSON per session
// (unlike Training_Planning, which is one row per session slot). Columns:
// Event Name, Starts, Attendee Status, First Name*, Last Name*, HQ address,
// HQ name, store address, store name. Used to cross-reference real attendees
// against the champions/reservists roster (see extractAepRosterRows).
function extractAepAttendanceRows(sheetRows) {
  if (!sheetRows || !sheetRows.length) return [];
  const cols = (sheetRows[0] || []).map((c) => String(c || '').trim());
  const idx = {
    event: cols.indexOf('Event Name'),
    starts: cols.indexOf('Starts'),
    status: cols.indexOf('Attendee Status'),
    first: cols.indexOf('First Name*'),
    last: cols.indexOf('Last Name*'),
    store: cols.indexOf('Назва точки продажу'),
  };
  if (idx.event === -1 || idx.starts === -1) return [];
  const rows = [];
  // The source export genuinely contains exact duplicate rows for some
  // people (same event+date+status+name repeated) — not a parsing artifact,
  // confirmed by inspecting the raw sheet. Deduping here keeps a person from
  // showing up twice in a single session's attendee list.
  const seen = new Set();
  for (let i = 1; i < sheetRows.length; i++) {
    const row = sheetRows[i];
    if (!row || !row[idx.event]) continue;
    const d = parseAepDate(row[idx.starts]);
    if (!d) continue;
    const status = String(row[idx.status] || '').trim();
    const firstName = String(row[idx.first] || '').trim();
    const lastName = String(row[idx.last] || '').trim();
    const eventName = String(row[idx.event] || '').trim();
    const dedupeKey = `${eventName}|${d.toISOString()}|${status}|${firstName}|${lastName}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    rows.push({
      eventName,
      date: d.toISOString(),
      status,
      firstName,
      lastName,
      store: String(row[idx.store] || '').trim(),
      year: d.getFullYear(),
      quarter: aepQuarterOf(d),
    });
  }
  return rows;
}

// Sheet tab names in these Apple-exported files have drifted between
// uploads (e.g. "Apple_Certified_-_Attendance" one time, "Apple Certified -
// Attendance" another — underscores swapped for spaces) — matching the exact
// string silently returned no sheet and dropped a whole file's worth of data
// with no error. Compare on letters/digits only so spacing/punctuation/case
// differences never cause a silent miss.
function normalizeSheetName(name) {
  return String(name || '').toLowerCase().replace(/[^a-zа-яіїєґ0-9]/gi, '');
}

function findSheet(wb, targetName) {
  const target = normalizeSheetName(targetName);
  const match = wb.SheetNames.find((n) => normalizeSheetName(n) === target);
  return match ? wb.Sheets[match] : null;
}

async function readAepWorkbookRows(file) {
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: 'array', cellDates: true });
  const sheet = findSheet(wb, 'Training_Planning') || wb.Sheets[wb.SheetNames[0]];
  const sheetRows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '', raw: true });
  const attendanceSheet = findSheet(wb, 'Apple_Certified_-_Attendance');
  const attendance = attendanceSheet
    ? extractAepAttendanceRows(XLSX.utils.sheet_to_json(attendanceSheet, { header: 1, defval: '', raw: true }))
    : [];
  return { rows: extractAepRows(sheetRows), attendance };
}

// "Резервісти та чемпіони" sheet in the separate roster file — store name is
// a merged cell spanning that store's people, so it's blank on every row but
// the first and must be carried forward manually while scanning.
function extractAepRosterRows(sheetRows) {
  if (!sheetRows || sheetRows.length < 2) return [];
  const cols = (sheetRows[0] || []).map((c) => String(c || '').trim());
  const idx = { store: cols.indexOf('Магазин'), name: cols.indexOf('ПІБ'), status: cols.indexOf('Статус') };
  if (idx.name === -1 || idx.status === -1) return [];
  const rows = [];
  let currentStore = '';
  for (let i = 1; i < sheetRows.length; i++) {
    const row = sheetRows[i];
    if (!row) continue;
    const store = String(row[idx.store] || '').trim();
    if (store) currentStore = store;
    const name = String(row[idx.name] || '').trim();
    const status = String(row[idx.status] || '').trim();
    if (!name || name === 'Вакантне' || !status) continue;
    rows.push({ name, store: currentStore, status });
  }
  return rows;
}

async function readAepRosterWorkbookRows(file) {
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: 'array', cellDates: true });
  const sheet = findSheet(wb, 'Резервісти та чемпіони') || wb.Sheets[wb.SheetNames[0]];
  const sheetRows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '', raw: true });
  return extractAepRosterRows(sheetRows);
}

// "Аттестация 2026 квартал 3 Комірники" — a per-position quarterly
// categorization/attestation file. Title row carries year/quarter/
// position; the data rows carry the raw metrics the category (1 = meets
// every condition, 2 = misses at least one) was computed from.
function extractCategoryReportRows(sheetRows) {
  if (!sheetRows || sheetRows.length < 3) throw new Error('Файл порожній або має неочікувану структуру');
  const titleRaw = String(sheetRows[0]?.[0] || '');
  const m = /(\d{4})\s*квартал\s*(\d)\s+(.+)/i.exec(titleRaw);
  if (!m) throw new Error('Не вдалося розпізнати заголовок «Аттестация YYYY квартал N Посада» у першому рядку файлу');
  const year = m[1], quarter = m[2], position = m[3].trim();
  const periodLabel = `${quarter} квартал ${year}`;

  let headerIdx = -1, cols = null;
  for (let i = 0; i < sheetRows.length; i++) {
    const row = sheetRows[i];
    if (!row || !row.length) continue;
    const asStr = row.map((c) => String(c || '').trim());
    if (asStr.includes('ПІБ') && asStr.includes('Потенц. кат.')) { headerIdx = i; cols = asStr; break; }
  }
  if (headerIdx === -1) throw new Error('Не знайдено заголовок таблиці (очікувались колонки «ПІБ», «Потенц. кат.»)');
  const idx = {
    region: cols.indexOf('Регіон'), store: cols.indexOf('Магазин'),
    storeCategory: cols.indexOf('Кат-я м-на (Front/Back)'), complexityLevel: cols.indexOf('Рівень складності складу'),
    name: cols.indexOf('ПІБ'), login: cols.indexOf('Логін'),
    prevCategory: cols.indexOf('Попередня кат.'), potentialCategory: cols.indexOf('Потенц. кат.'),
    rkWish: cols.indexOf('Побажання РК'), rkComment: cols.indexOf('Коментар РК'),
    tests: cols.indexOf('Тести'), openQuestions: cols.indexOf('Відкриті питання'),
    processErrors: cols.indexOf('Помилки в проц.'),
    returnsFlag: cols.indexOf('Повернення на РЦ-Порожня коробка/некомплект'),
    unaccountedFlag: cols.indexOf('Неоприбуткований товар'),
    pickupSpeedRaw: cols.indexOf('Швидкість збору інтернет-замовлень, хв'),
    confirmed: cols.indexOf('Підтвердження'),
    hireDate: cols.indexOf('Дата прийому'),
  };
  // Everything except identity/context columns is a potential criteria
  // metric — captured generically by its exact header text so a
  // position-specific column (e.g. a merchandiser's "% утримання
  // обороту") works without any code change, not just the handful of
  // columns the storekeeper file happens to share.
  const identityCols = new Set([
    'Регіон', 'Магазин', 'Кат-я м-на (Front/Back)', 'Рівень складності складу',
    'ПІБ', 'Логін', 'Попередня кат.', 'Потенц. кат.', 'Побажання РК', 'Коментар РК',
    'Відкриті питання', 'Підтвердження', 'Дата прийому',
  ]);
  const metricCols = cols.map((c, i) => ({ name: c, i })).filter((c) => c.name && !identityCols.has(c.name));

  const rows = [];
  for (let i = headerIdx + 1; i < sheetRows.length; i++) {
    const row = sheetRows[i];
    if (!row || !row[idx.name]) continue;
    const metrics = {};
    metricCols.forEach((c) => { metrics[c.name] = row[c.i]; });
    rows.push({
      region: String(row[idx.region] || '').trim(),
      store: String(row[idx.store] || '').trim(),
      storeCategory: String(row[idx.storeCategory] || '').trim(),
      complexityLevel: row[idx.complexityLevel],
      name: String(row[idx.name] || '').trim(),
      login: String(row[idx.login] || '').trim(),
      prevCategory: row[idx.prevCategory],
      potentialCategory: row[idx.potentialCategory],
      rkWish: String(row[idx.rkWish] || '').trim(),
      rkComment: String(row[idx.rkComment] || '').trim(),
      tests: row[idx.tests],
      openQuestions: String(row[idx.openQuestions] || '').trim(),
      processErrors: row[idx.processErrors],
      returnsFlag: String(row[idx.returnsFlag] || '').trim(),
      unaccountedFlag: String(row[idx.unaccountedFlag] || '').trim(),
      pickupSpeedRaw: String(row[idx.pickupSpeedRaw] || '').trim(),
      confirmed: String(row[idx.confirmed] || '').trim(),
      hireDate: formatIsoDate(parseAepDate(row[idx.hireDate])),
      metrics,
    });
  }
  return { position, periodLabel, rows };
}

async function readCategoryReportWorkbookRows(file) {
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: 'array', cellDates: true });
  const sheet = wb.Sheets[wb.SheetNames[0]];
  const sheetRows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '', raw: true });
  return extractCategoryReportRows(sheetRows);
}

function detectAttestationPositionClient(rows) {
  const counts = {};
  rows.forEach((r) => { if (r.position) counts[r.position] = (counts[r.position] || 0) + 1; });
  const entries = Object.entries(counts);
  if (!entries.length) return { canonical: null, raw: null };
  entries.sort((a, b) => b[1] - a[1]);
  const dominant = entries[0][0];
  // LMS exports aren't consistent about "Сервіс менеджер" vs "Сервіс-менеджер"
  // (and similar punctuation drift elsewhere) — a hyphen is treated the same
  // as a space here so matching doesn't silently break when the export
  // changes its formatting. Mirrors the same normalization server-side
  // (aggregate.py's detect_attestation_stream).
  const lower = dominant.toLowerCase().replace(/-/g, ' ');
  // Director titles matched via startsWith (not includes) so "Заступник керуючого
  // магазином з ..." (a deputy) doesn't false-match on "керуюч".
  const directorPrefixes = ['керуючий магазином', 'в/о керуючого магазином'];
  if (directorPrefixes.some((p) => lower.startsWith(p))) return { canonical: 'Директор', raw: dominant };
  const rules = [
    ['Товарознавець', ['товарознав']],
    ['Комірник', ['прийому і видачі товару', 'комірник']],
    ['Касир', ['касир']],
    ['Сервіс менеджер', ['роздрібній торгівлі побутовими товарами', 'сервіс менеджер']],
  ];
  for (const [canonical, kws] of rules) {
    if (kws.some((kw) => lower.includes(kw))) return { canonical, raw: dominant };
  }
  return { canonical: null, raw: dominant };
}

/* ===================== auth ===================== */

function showLogin() {
  document.getElementById('login-screen').hidden = false;
  document.getElementById('app').hidden = true;
}

function showApp() {
  document.getElementById('login-screen').hidden = true;
  document.getElementById('app').hidden = false;
}

// roles: admin — everything; hr — «Все навчання», «Атестація», «Стажери»,
// «Кадровий резерв» (read) + work with potentials. The server enforces the
// same split; hiding here only keeps the page tidy.
// regional team limited to its regions (from Feed at sign-in); null — all
const regionKey = (n) => {
  const k = String(n || '').toLowerCase().replace('регіон', '').split(/\s+/).filter(Boolean).join(' ');
  return { 'київський правий': 'київ правобережний', 'київський лівий': 'київ лівобережний' }[k] || k;
};
function myRegionKeys() {
  const regs = state.role === 'hr' && state.user && state.user.regions;
  return regs && regs.length ? new Set(regs.map(regionKey)) : null;
}
const isMyRegion = (name) => { const k = myRegionKeys(); return !k || k.has(regionKey(name)); };
const HR_TABS = ['overall', 'attestation', 'trainees', 'project', 'reserve'];
// Контакт-центр: its own Feed reports (kc_overall / kc_attestation). Labels
// follow Feed's КЦ structure: «Регіон» there is the department, «Магазин» the group.
const KC_TABS = ['home', 'trainees', 'overall', 'attestation', 'trn', 'kcproj', 'reserve', 'kpi'];
// the four-level training system: COMFY START / DAILY / + / UP (+ «Огляд» in КЦ and KPI).
// A level is a top tab; its parts are the sub-tabs in #position-switch.
// state.tab stays the part (the internal tab every renderer checks).
const LEVEL_OF = { home: 'home', trainees: 'start', overall: 'daily', attestation: 'daily', project: 'plus', trn: 'plus', kcproj: 'plus', reserve: 'up', kpi: 'kpi' };
function levelParts(level) {
  if (isEmptyUnit()) return EMPTY_PARTS[level] ? [{ tab: EMPTY_PARTS[level], label: '' }] : [];
  const kc = isKc();
  const P = {
    home: [{ tab: 'home', label: 'Огляд' }],
    start: [{ tab: 'trainees', label: kc ? 'Стартове навчання' : 'Стажери' }],
    daily: kc
      ? [{ tab: 'overall', kcDaily: 'all', label: '📖 Усе' }, { tab: 'overall', kcDaily: 'staff', label: '👥 Навчання співробітників' },
        { tab: 'overall', kcDaily: 'leaders', label: '👔 Навчання керівників' }, { tab: 'attestation', label: '📝 Атестація' }]
      : [{ tab: 'overall', label: '📖 Все навчання' }, { tab: 'attestation', label: '📝 Атестація' }],
    plus: kc ? [{ tab: 'trn', label: '🎤 Тренінги' }, { tab: 'kcproj', label: '🧩 Проєкти' }] : [{ tab: 'project', label: 'Проєкти' }],
    up: [{ tab: 'reserve', label: 'Кадровий резерв' }],
    kpi: [{ tab: 'kpi', label: 'KPI' }],
  };
  return (P[level] || []).filter((x) => tabAllowed(x.tab));
}
const partIsActive = (x) => x.tab === state.tab && (!x.kcDaily || x.kcDaily === (state.kcDaily || 'all'));
function markActiveLevel() {
  const lv = LEVEL_OF[state.tab];
  document.querySelectorAll('.tabs .tab-btn[data-level]').forEach((b) => b.classList.toggle('active', b.dataset.level === lv));
}
// open a part: from a level tab, a sub-tab or «Огляд»
async function openPart(tab, kcDaily) {
  state.tab = tab;
  if (kcDaily) state.kcDaily = kcDaily;
  markActiveLevel();
  renderPositionSwitch();
  resetFilters();
  await refreshAll();
}
window.openPart = openPart;
const isKc = () => state.unit === 'kc';
// directions with no data connected yet (agreed 2026-12-22): every level shows
// a placeholder (emptyUnitHtml), nothing is requested from the server
const EMPTY_UNITS = { office: 'Офіс', dc: 'РЦ', delivery: 'Доставка' };
const isEmptyUnit = () => !!EMPTY_UNITS[state.unit];
const EMPTY_PARTS = { home: 'home', start: 'trainees', daily: 'overall', plus: 'project', up: 'reserve' };
const UNIT_SUB = { retail: 'Роздріб', kc: 'Контакт-центр', ...EMPTY_UNITS };
const LEVEL_NAME = { home: '📊 Огляд', start: '🌱 COMFY START', daily: '📚 FEED DAILY', plus: '🧩 FEED +', up: '🚀 FEED UP', kpi: '🎯 KPI' };
const LEVEL_DESC = {
  start: 'Програми адаптації та стажування, наставництво.',
  daily: 'Регулярне навчання: знання продуктів і процесів для щоденної роботи.',
  plus: 'Додаткові проєкти й тренінги для підвищення кваліфікації на поточній посаді.',
  up: 'Програми розвитку кадрового резерву.',
};
function emptyUnitHtml() {
  const lv = LEVEL_OF[state.tab];
  return `<div class="empty-state"><h2>${LEVEL_NAME[lv]} · ${UNIT_SUB[state.unit]}</h2><p>${LEVEL_DESC[lv] || ''}</p><p class="muted">Дані ще не підключені.</p></div>`;
}
// the КЦ training team (roles kc / kc_lead): the КЦ + the other directions, view only
const KC_ROLES = ['kc', 'kc_lead'];
const isKcTeam = () => KC_ROLES.includes(state.role);
// «HR КЦ»: the КЦ reports (no KPI) + potentials / comments in the КЦ reserve
const KC_VIEW_ROLES = [...KC_ROLES, 'hr_kc'];
const isKcOnly = () => state.role === 'hr_kc';
const canEditKc = () => !!(state.sessionData && state.sessionData.kcEdit); // admins only look at the КЦ
const RL = (plural) => (isKc() ? (plural ? 'відділами' : 'Відділ') : (plural ? 'регіонами' : 'Регіон'));
const SL = (plural) => (isKc() ? (plural ? 'групами' : 'Група') : (plural ? 'магазинами' : 'Магазин'));
// КЦ: «Компанія» and «Блок» over the departments (the customer's scheme);
// the УКС administration group sits in «Адміністрація КЦ» but belongs to «Сервіс»
const KC_COMPANY_OF = (dept) => (dept === 'Аутсорсинг' ? 'Let’scall' : 'COMFY');
const KC_BLOCK_OF = (dept, group) => (dept === 'Аутсорсинг' ? ''
  : dept === 'Групи продажу' ? 'Продажі'
  : dept === 'Адміністрація КЦ' && !/клієнтського сервісу/i.test(group || '') ? 'Весь КЦ' : 'Сервіс');
const KC_BLOCKS = ['Продажі', 'Сервіс', 'Весь КЦ'];
function kcUnitFits(dept, group) {
  const f = state.filters;
  return (!f.company || KC_COMPANY_OF(dept) === f.company) && (!f.block || KC_BLOCK_OF(dept, group) === f.block);
}
function kcStoresParam() {
  const f = state.filters;
  if (!isKc() || (!f.company && !f.block)) return '';
  const by = (state._filterOptions || {}).storesByRegion || {};
  const list = Object.entries(by).flatMap(([d, gs]) => gs.filter((g) => kcUnitFits(d, g)));
  return list.length ? list.join('|') : '|';
}
const unitCol = (c) => (c.key === 'region' ? { ...c, label: RL() } : c.key === 'store' ? { ...c, label: SL() } : c);
function loadUnit(data) {
  let u = KC_ROLES.includes(data.role) ? 'kc' : 'retail';
  try { u = sessionStorage.getItem('dashUnit') || u; } catch { /* storage blocked */ }
  state.unit = data.role === 'hr_kc' ? 'kc' : data.kcAccess && UNIT_SUB[u] ? u : 'retail';
}
function renderUnitSwitch(owner) {
  const box = document.getElementById('unit-switch');
  box.hidden = !owner;
  box.querySelectorAll('.unit-btn').forEach((b) => b.classList.toggle('active', b.dataset.unit === state.unit));
  document.getElementById('brand-subtitle').textContent = `${UNIT_SUB[state.unit]} · навчання та розвиток персоналу`;
}
function bindUnitSwitch() {
  document.querySelectorAll('#unit-switch .unit-btn').forEach((b) => b.addEventListener('click', async () => {
    if (b.dataset.unit === state.unit) return;
    const level = LEVEL_OF[state.tab];
    state.unit = b.dataset.unit;
    // stay where you were: the same part, else the first one of the same level
    // (FEED + has different parts), else «Огляд» (no KPI in the empty directions)
    const parts = levelParts(level);
    if (!parts.some((x) => x.tab === state.tab)) state.tab = parts.length ? parts[0].tab : 'home';
    try { sessionStorage.setItem('dashUnit', state.unit); } catch { /* storage blocked */ }
    applyRole(state.sessionData);
    renderPositionSwitch();
    resetFilters();
    await refreshAll();
  }));
}
const ADMIN_ONLY_BUTTONS = ['btn-category-analysis', 'btn-classify', 'btn-feed-sync', 'btn-upload'];
// KPI — the owner and, view only, «Адмін усіх напрямів» (the server checks it too)
function tabAllowed(t) {
  const data = state.sessionData || {};
  if (isEmptyUnit()) return Object.values(EMPTY_PARTS).includes(t);
  if (isKc()) return KC_TABS.includes(t) && (t !== 'kpi' || !!data.kcKpi);
  if (['trn', 'kcproj'].includes(t)) return false;
  if (t === 'home') return true;
  if (t === 'kpi') return !!data.kpi;
  return state.role !== 'hr' || HR_TABS.includes(t);
}
function applyRole(data) {
  state.sessionData = data;
  state.role = data.role || 'admin';
  state.user = data.user || null;
  const hr = state.role === 'hr';
  const kcTeam = isKcTeam();
  const hrKc = state.role === 'hr_kc';
  if (isKcOnly()) state.unit = 'kc';
  else if (!data.kcAccess) state.unit = 'retail';
  renderUnitSwitch(!!data.kcAccess && !isKcOnly());
  document.querySelectorAll('.tabs .tab-btn[data-level]').forEach((b) => { b.hidden = !levelParts(b.dataset.level).length; });
  // the КЦ team keeps «Оновити з Feed» (КЦ reports only)
  ADMIN_ONLY_BUTTONS.forEach((id) => { const b = document.getElementById(id); if (b) b.hidden = hr || hrKc || (kcTeam && (id !== 'btn-feed-sync' || !isKc())); });
  document.getElementById('btn-access').hidden = !data.accessOwner; // only the owner sets up access
  const u = state.user;
  const regs = hr && u && u.regions && u.regions.length ? ` · ${u.regions.join(', ')}` : '';
  document.getElementById('user-name').textContent = u ? u.short || u.fio || u.login : 'Адмін';
  document.getElementById('user-label').textContent = u ? `${u.short || u.fio || u.login}${hr ? ' · Регіональна команда' : state.role === 'kc_lead' ? ' · Керівник навчання КЦ' : kcTeam ? ' · Навчання КЦ' : hrKc ? ' · HR КЦ' : ''}${regs}` : 'адмін';
  if (!tabAllowed(state.tab)) state.tab = 'home';
  markActiveLevel();
}

async function checkSession() {
  const data = await api('/api/session');
  if (data.authenticated) {
    loadUnit(data);
    state.tab = 'home';
    applyRole(data);
    showApp();
    await bootstrap();
    watchFeedAuto();
  } else {
    showLogin();
  }
}

let loginByPassword = false; // the spare admin way in (site password)
function toggleLoginMode() {
  loginByPassword = !loginByPassword;
  document.getElementById('login-user').hidden = loginByPassword;
  document.getElementById('login-password').placeholder = loginByPassword ? 'Пароль сайту' : 'Пароль Feed';
  document.getElementById('login-subtitle').textContent = loginByPassword ? 'Запасний вхід для адміністратора' : 'Увійдіть з логіном і паролем Feed';
  document.getElementById('login-mode').textContent = loginByPassword ? 'Увійти через Feed' : 'Вхід адміністратора за паролем сайту';
  document.getElementById('login-error').textContent = '';
}

// sign-in progress inside the login card: 0 — the form; 1 — Feed checks the
// login (and the access rules); 2 — the dashboard's data is loading
function setLoginProgress(step) {
  const card = document.querySelector('.login-card');
  card.classList.toggle('loading', step > 0);
  document.getElementById('login-progress').hidden = step === 0;
  document.getElementById('lp-step1').textContent = loginByPassword ? 'Перевірка пароля' : 'Вхід через Feed';
  const sub = document.getElementById('login-subtitle');
  if (step > 0) { sub.dataset.text = sub.dataset.text || sub.textContent; sub.textContent = 'Зачекайте кілька секунд…'; } else if (sub.dataset.text) { sub.textContent = sub.dataset.text; delete sub.dataset.text; }
  document.querySelectorAll('.lp-steps li').forEach((li) => {
    const n = Number(li.dataset.step);
    li.classList.toggle('done', n < step);
    li.classList.toggle('active', n === step);
  });
}

async function doLogin() {
  const user = document.getElementById('login-user');
  const input = document.getElementById('login-password');
  const btn = document.getElementById('login-submit');
  const errorEl = document.getElementById('login-error');
  errorEl.textContent = '';
  if (!loginByPassword && !user.value.trim()) { errorEl.textContent = 'Введіть логін Feed'; return; }
  btn.disabled = true; btn.textContent = loginByPassword ? 'Перевіряю…' : 'Перевіряю у Feed…';
  setLoginProgress(1);
  try {
    // the Feed password goes to the dashboard server and on to Feed only
    const res = await fetch('api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(loginByPassword ? { password: input.value } : { login: user.value.trim(), password: input.value }) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) throw new Error(data.error || 'Не вдалося увійти');
    input.value = '';
    setLoginProgress(2);
    applyRole(await api('/api/session'));
    await bootstrap(); // loads while the progress is on screen, then the app appears ready
    showApp();
    setLoginProgress(0);
    watchFeedAuto();
  } catch (e) {
    setLoginProgress(0);
    showLogin();
    errorEl.textContent = e.message;
  } finally {
    btn.disabled = false; btn.textContent = 'Увійти';
  }
}

// Feed jobs run on the server in the background: the sync on login (see
// maybe_start_feed_auto) and «Оновити з Feed». The note next to the name
// shows that one is running; when it ends the open tab reloads. The job
// started from this page is remembered (also across a reload) so its result
// comes as a toast even if the window was closed.
let feedAutoTimer = null;
let feedModalJob = null; // job the «Оновити з Feed» window is following right now
let lastFeedResult = null; // result of this page's last manual job, shown when the window is reopened
let myFeedJobId = (() => { try { return Number(sessionStorage.getItem('feedJob')) || null; } catch { return null; } })();
function setMyFeedJob(id) {
  myFeedJobId = id;
  try { if (id) sessionStorage.setItem('feedJob', id); else sessionStorage.removeItem('feedJob'); } catch { /* storage off */ }
}

async function reloadAfterFeed() {
  await loadPositionsConfig();
  await loadStreams();
  renderPositionSwitch();
  state.selectedPeriodId = null;
  if (state.trainees) state.trainees.data = state.trainees.now = null;
  await refreshAll();
}

const feedReportName = (s) => (s.streamType === 'kc_overall' ? 'КЦ: Щоденне навчання' : s.streamType === 'kc_attestation' ? 'КЦ: Атестація'
  : s.streamType === 'kc_marks' ? 'КЦ: Усі призначення' : s.streamType === 'kc_trainees' ? 'КЦ: Стартове навчання'
  : s.streamType === 'overall' ? 'Все навчання' : s.streamType === 'trainees' ? 'Стажери' : s.streamType === 'trainees_now' ? 'Стажуються зараз'
  : `Атестація: ${s.streamKey || FEED_ATT_TYPE_LABELS[s.attType] || s.attType}`);

function feedJobToast(job) {
  const r = job.result || {};
  if (job.status === 'error' || r.error) {
    showToast(`Не вдалося оновити з Feed: ${r.error || 'невідома помилка'}`, true, 10000);
    return;
  }
  const skipped = r.skipped || [];
  showToast(`Оновлено з Feed «${r.label}»: збережено ${r.saved.length} звіт(ів)`
    + (skipped.length ? `, пропущено ${skipped.length} (${skipped.map(feedReportName).join(', ')}) — причини у вікні «Оновити з Feed»` : ''),
  skipped.length > 0, 10000);
}

async function watchFeedAuto(wasRunning = false) {
  clearTimeout(feedAutoTimer);
  const el = document.getElementById('feed-auto-note');
  let st;
  try { st = await api('/api/feed-auto'); } catch { el.hidden = true; return; }
  el.classList.toggle('running', !!st.running);
  if (st.running) {
    el.textContent = 'Оновлюю дані з Feed…';
    el.title = 'Звіти з Feed оновлюються у фоні, можна працювати';
    el.hidden = false;
    feedAutoTimer = setTimeout(() => watchFeedAuto(true), 15000);
    return;
  }
  el.hidden = true; // the time of the last update is shown in «Востаннє оновлено» on each tab
  // the open «Оновити з Feed» window shows the result itself
  if (feedModalJob && document.getElementById('feed-form')) return;
  let mine = null;
  if (myFeedJobId) {
    try { mine = await api(`/api/feed-job/${myFeedJobId}`); } catch { /* gone */ }
    setMyFeedJob(null);
  }
  if (!wasRunning && !mine) return;
  await reloadAfterFeed();
  if (mine) {
    if (mine.result && !mine.result.error) lastFeedResult = mine.result;
    feedJobToast(mine);
  } else {
    showToast(st.lastSaved ? 'Дані з Feed оновлено' : 'Не вдалося оновити дані з Feed, показано попередні');
  }
}

async function doLogout() {
  clearTimeout(feedAutoTimer);
  setMyFeedJob(null);
  lastFeedResult = null;
  await api('/api/logout', { method: 'POST' });
  showLogin();
}

/* ===================== bootstrap ===================== */

async function bootstrap() {
  await Promise.all([loadStreams(), loadPositionsConfig()]);
  renderPositionSwitch();
  await refreshAll();
}

async function loadStreams() {
  const data = await api('/api/streams');
  state.streams = data.streams;
  // Attestation opens on "Усі посади" — every position's report merged
  // (see _resolve_scope on the server); a single position is picked from
  // the "Посада" filter.
  if (!state.attestationPosition) state.attestationPosition = ATTESTATION_ALL;
  state.projects = data.projects || [];
  if (!state.selectedProject || !state.projects.includes(state.selectedProject)) {
    state.selectedProject = state.projects[0] || null;
  }
  state.aepAvailable = !!data.aepAvailable;
  state.aepLastUpdated = data.aepLastUpdated || null;
  state.uploads = data.uploads || {};
  if (state.selectedProjectKind === 'aep' && !state.aepAvailable) {
    state.selectedProjectKind = 'project';
  }
  if (state.selectedProjectKind === 'project' && !state.selectedProject && state.aepAvailable) {
    state.selectedProjectKind = 'aep';
  }
  // the regional team: FEED + without AEP
  if (state.selectedProjectKind === 'project' && !state.selectedProject) state.selectedProjectKind = 'skills';
}

async function loadPositionsConfig() {
  const data = await api('/api/config');
  state.positionsConfig = data.positions;
}

function currentStream() {
  if (isKc()) return state.tab === 'attestation' ? { streamType: 'kc_attestation', streamKey: 'kc' } : { streamType: 'kc_overall', streamKey: 'overall' };
  if (state.tab === 'overall') return { streamType: 'overall', streamKey: 'overall' };
  if (state.tab === 'project') {
    if (state.selectedProjectKind === 'aep') return { streamType: 'aep', streamKey: 'aep' };
    return { streamType: 'project', streamKey: state.selectedProject };
  }
  return { streamType: 'attestation', streamKey: state.attestationPosition };
}

function isProjectStream() {
  return state.tab === 'project' && state.selectedProjectKind === 'project';
}

function isAepStream() {
  return state.tab === 'project' && state.selectedProjectKind === 'aep';
}

// "Продавець" attestation data was pulled from an LMS report that only ever
// gives a final score — assigned/completed/progress are all faked as 1/1/100%
// to fit the shared schema, so progress-based UI would just show a flat,
// meaningless 100% for every single person. Score is the only real number.
// КЦ attestation comes from the same «Звіт з АТТ» — score only too.
// КЦ attestation by the training team's rules: the mark doubles as progress
// (no answers = 0%), so progressSum / count is the knowledge level and the
// progress buckets are the zones (see fetch_cc_attestation)
const isKcAtt = () => isKc() && state.tab === 'attestation';
// position levels as in the training team's directory (same as feed_sync.cc_level)
const KC_MANAGER_RE = /керівник|начальник|суперви[зс]|супервіз|про[еє]кт-менеджер|team-lead|провідний фахівець відділу телемаркетингу/i;
const KC_SENIOR_RE = /координац|старший продавець|провідний фахівець/i;
const kcLevel = (pos) => (KC_MANAGER_RE.test(pos || '') ? 'Керівник' : KC_SENIOR_RE.test(pos || '') ? 'Старший' : 'Лінійний');
// КЦ «за посадами» (rules of 2026-12-17): attestation — everyone attested (the
// others are not in its data); daily training — everyone but managers and
// coordinators (senior sellers and the leading cashless specialists are shown)
const isKcChartPosition = (pos) => isKcAtt() || (kcLevel(pos) !== 'Керівник' && !/координац/i.test(pos || ''));
// КЦ «Щоденне навчання»: subtabs; lessons' mark per assignment (0% for an unpassed one)
const isKcDaily = () => isKc() && state.tab === 'overall';
const isKcDailyAll = () => isKcDaily() && (state.kcDaily || 'all') === 'all';
const scoreFields = () => (isKcAtt() ? ['progressSum', 'count'] : ['scoreSum', 'scoreCount']);
function isProdavetsAttestation() {
  return state.tab === 'attestation' && (isKc() || state.attestationPosition === 'Продавець');
}

function streamHasData(streamType, streamKey) {
  return state.streams.some((s) => s.streamType === streamType && s.streamKey === streamKey);
}

/* ===================== tabs / position switch ===================== */

function bindTabs() {
  document.querySelectorAll('.tabs .tab-btn[data-level]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const first = levelParts(btn.dataset.level)[0];
      if (first) await openPart(first.tab, first.kcDaily);
    });
  });
}

function renderPositionSwitch() {
  const el = document.getElementById('position-switch');
  // the level's parts (FEED DAILY: навчання / атестація; FEED + in КЦ: тренінги / проєкти)
  const parts = levelParts(LEVEL_OF[state.tab]);
  if (parts.length > 1) {
    el.hidden = false;
    el.innerHTML = parts.map((x, i) => `<button class="position-chip ${partIsActive(x) ? 'active' : ''}" data-part="${i}">${escapeHtml(x.label)}</button>`).join('');
    el.querySelectorAll('[data-part]').forEach((b) => b.addEventListener('click', async () => {
      const x = parts[Number(b.dataset.part)];
      if (!partIsActive(x)) await openPart(x.tab, x.kcDaily);
    }));
    return;
  }

  if (state.tab === 'project' && !isEmptyUnit()) {
    el.hidden = false;
    const projectChips = state.projects.map((name) =>
      `<button class="position-chip ${state.selectedProjectKind === 'project' && name === state.selectedProject ? 'active' : ''}" data-project="${escapeHtml(name)}">${escapeHtml(name)}</button>`
    ).join('');
    const aepChip = state.aepAvailable
      ? `<button class="position-chip ${state.selectedProjectKind === 'aep' ? 'active' : ''}" data-aep="1">🍎 AEP</button>`
      : '';
    el.innerHTML = aepChip + `<button class="position-chip ${state.selectedProjectKind === 'skills' ? 'active' : ''}" data-skills="1">🛠 Skills HUB</button>` + projectChips;
    el.querySelector('[data-skills]').addEventListener('click', async () => { state.selectedProjectKind = 'skills'; renderPositionSwitch(); resetFilters(); await refreshAll(); });
    el.querySelectorAll('[data-project]').forEach((chip) => {
      chip.addEventListener('click', async () => {
        state.selectedProjectKind = 'project';
        state.selectedProject = chip.dataset.project;
        renderPositionSwitch();
        resetFilters();
        await refreshAll();
      });
    });
    const aepBtn = el.querySelector('[data-aep]');
    if (aepBtn) {
      aepBtn.addEventListener('click', async () => {
        state.selectedProjectKind = 'aep';
        renderPositionSwitch();
        resetFilters();
        await refreshAll();
      });
    }
    return;
  }

  el.hidden = true; el.innerHTML = '';
}

function resetFilters() {
  state.filters = { company: '', block: '', region: '', store: '', position: '', topic: '', segment: 'all', firstLine: 'all', search: '' };
  state.sort = { col: isProjectStream() ? 'testsPercent' : 'progress', dir: 'asc' };
  state.selectedPeriodId = null;
  state.aepTierFilter = '';
}

const isQuarterOf = (p, year) => new RegExp(`^[1-4] квартал ${year}$`).test(p.label || '');

// null selectedPeriodId means "most recently uploaded" — periods come back
// ascending by upload time, so that's simply the last entry.
function resolveSelectedPeriod() {
  if (!state.periods.length) return null;
  if (state.selectedPeriodId != null) {
    const found = state.periods.find((p) => p.id === state.selectedPeriodId);
    if (found) return found;
    // «Увесь рік» (retail): not a stored period, the server puts its quarters together (year_scope.py)
    const y = /^y(20\d{2})$/.exec(state.selectedPeriodId);
    if (y && isRetailDaily() && state.periods.some((p) => isQuarterOf(p, y[1]))) return { id: y[0], label: `${y[1]} рік`, wholeYear: true };
  }
  if (isKcAtt()) {
    const qs = state.periods.filter((p) => p.kind === 'quarter');
    const done = qs.filter((p) => !p.current);
    if (done.length || qs.length) return (done.length ? done : qs).slice(-1)[0];
  }
  return state.periods[state.periods.length - 1];
}

/* ===================== data refresh ===================== */

async function refreshAll() {
  if (isEmptyUnit() && state.tab !== 'home') { document.getElementById('content-area').innerHTML = emptyUnitHtml(); return; }
  if (state.tab === 'home') { await renderHomeView(); return; }
  if (state.tab === 'trainees') { await (isKc() ? renderKcStartView() : renderTraineesView()); return; }
  if (state.tab === 'kpi') { await (isKc() ? renderKcKpiView() : renderKpiView()); return; }
  if (state.tab === 'reserve') { await (isKc() ? renderKcReserveView() : renderReserveView()); return; }
  if (state.tab === 'project' && state.selectedProjectKind === 'skills') { await renderSkillsView(); return; }
  const { streamType, streamKey } = currentStream();
  const contentArea = document.getElementById('content-area');
  if (state.tab === 'trn') { await renderKcTrainingsView(); return; }
  if (state.tab === 'kcproj') {
    contentArea.innerHTML = '<div class="empty-state"><h2>Проєкти КЦ</h2><p>Розділ з\'явиться, коли відділ навчання КЦ визначить, які проєкти тут показувати.</p></div>';
    return;
  }
  if (isKcDaily() && state.kcDaily === 'leaders') {
    await renderKcManagersView();
    return;
  }

  await fetchPeriods();
  if (isKcDailyAll()) state.kcMarksPeriods = (await api(`/api/periods?${qs({ streamType: 'kc_marks', streamKey: 'all' })}`)).periods || [];

  if (!state.periods.length) {
    contentArea.innerHTML = emptyStateHtml();
    document.getElementById('btn-upload-empty') && (document.getElementById('btn-upload-empty').onclick = openUploadModal);
    return;
  }

  contentArea.innerHTML = isAepStream() ? aepShellHtml() : isKcDailyAll() ? kcDailyAllShellHtml() : dashboardShellHtml();
  renderTrendChart();
  await refreshFilterOptions();
  renderFiltersBar();
  await (isAepStream() ? refreshSummary() : Promise.all([refreshSummary(), refreshDetails()]));
}

async function refreshFilterOptions() {
  const { streamType, streamKey } = currentStream();
  const periodId = resolveSelectedPeriod()?.id || '';
  const data = await api(`/api/latest?${qs({ streamType, streamKey, periodId })}`);
  state._filterOptions = data.filters || { regions: [], positions: [], storesByRegion: {} };
}

// Region/store/position stay selected when switching period — only cleared if
// the new period genuinely doesn't have that value (e.g. a closed store).
function reconcileFiltersWithOptions() {
  const opts = state._filterOptions || { regions: [], positions: [], storesByRegion: {} };
  const f = state.filters;
  if (f.region && !opts.regions.includes(f.region)) f.region = '';
  if (f.position && !opts.positions.includes(f.position)) f.position = '';
  if (f.topic && !(opts.topics || []).includes(f.topic)) f.topic = '';
  const validStores = f.region ? (opts.storesByRegion[f.region] || []) : Object.values(opts.storesByRegion).flat();
  if (f.store && !validStores.includes(f.store)) f.store = '';
}

// «Залученість до навчання» (роздріб, «Все навчання»; the rules — engagement.py)
const hasEngagement = () => !isKc() && state.tab === 'overall';
const isRetailAtt = () => !isKc() && state.tab === 'attestation';
// the two retail pages with the same behaviour of the charts: positions and
// regions compared with the picked one in focus, trend under the filters,
// distribution as a strip, stores of the region with people counts
const isRetailDaily = () => hasEngagement() || isRetailAtt();
// IT specialists: up to 2026 they were taught through АТТ, not lessons, so
// «nothing assigned» says nothing about them (same as engagement.py)
const IT_POSITIONS = ['Фахівець по роботі з комп`ютерними системами', 'ІТ фахівець'];
const itByAtt = (label) => { const m = /\b(20\d{2})\b/.exec(label || ''); return !!m && Number(m[1]) < 2027; };
function noAssignmentCount(summary, label) {
  const it = itByAtt(label) ? IT_POSITIONS.reduce((n, p) => n + ((summary.byPosition[p] || {}).noAssignment || 0), 0) : 0;
  return summary.totals.noAssignment - it;
}
const engAvg = (b) => (b && b.n ? b.sum / b.n : null);

// how a figure is counted — on hover (or focus / tap) of its title; right — the
// hint opens to the left (for the last tiles of a row)
const hintTitle = (title, lines, right) => `<span class="htip${right ? ' htip-r' : ''}" tabindex="0"><span class="has-tip">${title}</span><span class="tip" role="tooltip">${lines.filter(Boolean).map((l) => `<span>${l}</span>`).join('')}</span></span>`;

// retail «Середня оцінка» (the rule — _detail_source in app.py)
const SCORE_HINT = ['<b>Як рахується:</b>', 'Оцінка людини – середній результат тестів, далі середнє по людях.', 'Лише за пройденими темами: непройдені оцінку не знижують, їх видно в прогресі.'];
const scoreTitle = (title) => ((isRetailDaily() || isKcDaily()) && !isProdavetsAttestation() ? hintTitle(title, SCORE_HINT) : title);

async function refreshEngagement(periodId, fp) {
  if (!hasEngagement() || !document.getElementById('engagement-card')) return;
  const req = state.engReq = {};
  destroyChart('engPosition'); destroyChart('engRegion'); destroyChart('store');
  state.engData = null;
  let d = null;
  try { d = await api(`/api/engagement?${qs({ periodId, ...fp, topic: '' })}`); } catch (e) { /* shown below */ }
  const card = document.getElementById('engagement-card');
  if (state.engReq !== req || !card) return; // other filters / another tab meanwhile
  document.getElementById('eng-charts').hidden = !(d && d.groups && d.groups.all.n);
  state.engData = d || {};
  renderStorePositions();
  renderDistributionChart(); // the same people and the same rule as the block
  renderStoreEngagement();
  if (!d || !d.groups) { card.innerHTML = '<h3>🎓 Залученість до навчання</h3><p class="muted">Не вдалося завантажити дані цього блоку.</p>'; return; }
  const a = d.groups.all;
  if (!a.people && d.itSkipped) {
    card.innerHTML = '<h3>🎓 Залученість до навчання</h3><p class="muted">ІТ-фахівці у 2026 навчаються через АТТ, тому залученість за заняттями для них не рахується. З 2027 року вона з\'явиться.</p>';
    return;
  }
  const share = (x, y) => (y ? (x * 100) / y : null);
  const tip = hintTitle;
  const tile = (v, label, sub, lines) => `<div class="kpi-tile accent-${accentOf(v)}"><div class="kpi-value">${fmtPct(v)}</div><div class="kpi-label">${tip(label, lines)}</div><div class="kpi-sub">${sub}</div></div>`;
  const f = state.filters;
  const who = tip('Залученість до навчання', ['<b>Як рахується:</b>', 'Прогрес людини = пройдені заняття ÷ призначені, термін яких минув. Залученість = середнє по людях.', '<b>Кого не враховано:</b>',
    `Відпрацювали до кінця ${(resolveSelectedPeriod() || {}).wholeYear ? 'року' : 'кварталу'} менше 30 днів або прийшли пізніше: ${fmtNum(d.newcomers)}.`,
    d.itSkipped ? `ІТ-фахівці: ${fmtNum(d.itSkipped)}. У 2026 вони навчаються через АТТ.` : '',
    f.topic ? 'Фільтр теми на цей блок не діє.' : '']);
  card.innerHTML = `<h3>🎓 ${who}</h3>
    <div class="kpi-grid eng-tiles">
      ${tile(engAvg(a), 'Залученість', `середній прогрес навчання · ${fmtNum(a.n)} осіб`, ['Яку частку свого навчання пройшла людина, в середньому по людях.', 'Непройдене заняття рахується, коли минув його термін.', 'Рахуються лише заняття. АТТ продавців – окремо, у розділі «Атестація».'])}
      ${tile(share(a.covered, a.people), 'Охоплення', `навчання призначено ${fmtNum(a.covered)} з ${fmtNum(a.people)}`, ['Частка людей, яким призначено хоча б одне заняття.', 'Люди без призначень враховуються лише тут, у залученість вони не входять.'])}
      ${tile(share(a.n80, a.n), 'Пройшли 80%+ свого навчання', `${fmtNum(a.n80)} з ${fmtNum(a.n)} осіб`, ['Частка людей, які пройшли щонайменше 80% своїх занять.', 'Рахується від тих самих людей, що й залученість.'])}
    </div>`;
  const byStore = (state._filterOptions && state._filterOptions.storesByRegion) || {};
  const hl = f.region || (f.store && Object.keys(byStore).find((r) => (byStore[r] || []).includes(f.store))) || '';
  renderBucketBarChart('engPosition', 'chart-eng-position', d.byPosition, 'sum', 'n', f.position ? [f.position] : []); // every position, the picked one highlighted
  renderBucketBarChart('engRegion', 'chart-eng-region', d.byRegion, 'sum', 'n', hl ? [hl] : []);
}

async function refreshSummary() {
  const { streamType, streamKey } = currentStream();
  const periodId = resolveSelectedPeriod()?.id || '';
  const fp = filterParams();
  const sp = startStorePositions(periodId, fp);
  refreshEngagement(periodId, fp); // on its own: the page doesn't wait for it
  if (isRetailDaily()) fillTrend(fp);
  const data = await api(`/api/summary?${qs({ streamType, streamKey, periodId, ...fp })}`);
  state.summary = data;
  if (sp) { sp.sum = data; renderStorePositions(); }
  // a region (or store) is picked: the «за регіонами» charts still show every
  // region for comparison (same other filters), the picked one highlighted
  state.regionCompare = null;
  const mine = myRegionKeys();
  if (!isAepStream() && (fp.region || fp.store || mine)) {
    const all = await api(`/api/summary?${qs({ streamType, streamKey, periodId, ...fp, region: '', store: '', compare: mine ? 1 : '' })}`);
    const byStore = state._filterOptions && state._filterOptions.storesByRegion;
    const hl = fp.region || (byStore ? Object.keys(byStore).find((r) => (byStore[r] || []).includes(fp.store)) : '') || '';
    // regional team with nothing picked: all of its regions highlighted
    const hlAll = hl ? [hl] : mine ? Object.keys(all.byRegion || {}).filter(isMyRegion) : [];
    state.regionCompare = { byRegion: all.byRegion || {}, highlight: hlAll };
    // stores of the region: when a store is picked too, all of the region's
    // stores (the picked one highlighted)
    state.storeCompare = !hl ? null : fp.store
      ? { region: hl, byStore: (await api(`/api/summary?${qs({ streamType, streamKey, periodId, ...fp, region: hl, store: '' })}`)).byStore || {}, highlight: [fp.store] }
      : { region: hl, byStore: data.byStore || {}, highlight: [] };
  } else {
    state.storeCompare = null;
  }
  // a position is picked: the «за посадами» charts keep the others for comparison.
  // Attestation: a position is a report of its own, so the others come from «Усі посади»
  state.positionCompare = null;
  const attPos = isRetailAtt() && state.attestationPosition !== ATTESTATION_ALL ? state.attestationPosition : '';
  if (isRetailDaily() && (fp.position || attPos)) {
    const all = await api(`/api/summary?${qs({ streamType, streamKey: attPos ? ATTESTATION_ALL : streamKey, periodId, ...fp, position: '' })}`);
    state.positionCompare = { byPosition: all.byPosition || {}, highlight: [fp.position || attPos] };
  }
  if (isKcDailyAll()) { await renderKcDailyAll(fp); return; }
  // КЦ lessons: the previous quarter with the same filters, for the comparison
  state.kcPrev = null;
  if (isKcDaily()) {
    const i = state.periods.findIndex((p) => p.id === periodId);
    const prev = i > 0 ? state.periods[i - 1] : null;
    if (prev) state.kcPrev = { label: prev.label, ...(await api(`/api/summary?${qs({ streamType, streamKey, periodId: prev.id, ...fp })}`)) };
  }
  if (isAepStream()) {
    state.aepGoal = data.aepGoal || 100;
    renderKPIs();
    renderAepTopicsTable();
    await refreshAepAttendance();
    return;
  }
  renderKPIs();
  renderPositionChart();
  renderRegionChart();
  renderPositionScoreChart();
  renderRegionScoreChart();
  if (isProjectStream()) {
    renderPositionEngagementChart();
    renderRegionEngagementChart();
  }
  renderDistributionChart();
  renderStoreCharts();
  getPageState('stores').page = 0; // other filters — from the first page
  renderStoresTable();
  renderKcLessonsDepts();
  await refreshTopicsTable();
}

async function fetchPeriods() {
  const { streamType, streamKey } = currentStream();
  const data = await api(`/api/periods?${qs({ streamType, streamKey })}`);
  state.periods = data.periods;
  state.engTrend = null; // the periods may have been updated from Feed
  state.pt = null;
}

async function refreshDetails() {
  if (!document.getElementById('employees-table')) return; // AEP has no per-session table
  const { streamType, streamKey } = currentStream();
  const periodId = resolveSelectedPeriod()?.id || '';
  const data = await api(`/api/details?${qs({
    streamType, streamKey, periodId, ...filterParams(),
    search: state.filters.search, sort: state.sort.col, dir: state.sort.dir, limit: 400,
  })}`);
  state.details = data;
  resetPageState('employees');
  renderEmployeesTable();
}

async function refreshCurrentPeriodView() {
  await refreshFilterOptions();
  reconcileFiltersWithOptions();
  renderFiltersBar();
  await (isAepStream() ? refreshSummary() : Promise.all([refreshSummary(), refreshDetails()]));
  if (isKcAtt()) renderTrendChart(); // the trend follows the picked kind (рік / квартал / місяць)
}

function filterParams() {
  const f = state.filters;
  return {
    region: f.region, store: f.store, position: f.position, topic: f.topic, stores: kcStoresParam(),
    segment: f.segment !== 'all' ? f.segment : '',
    firstLine: f.firstLine !== 'all' ? f.firstLine : '',
  };
}

/* ===================== shell / empty state ===================== */

function emptyStateHtml() {
  let label = 'загальні дані';
  if (state.tab === 'attestation') label = `дані з атестації (${state.attestationPosition === ATTESTATION_ALL ? 'усі посади' : state.attestationPosition})`;
  if (isKc()) {
    return `<div class="empty-state">
    <h2>Ще немає даних КЦ</h2>
    <p>${state.tab === 'attestation' ? 'Атестація' : 'Все навчання'} контакт-центру підтягується з Feed: «Оновити з Feed» → «КЦ», або автоматично після входу.</p>
  </div>`;
  }
  if (state.tab === 'project') {
    label = isAepStream() ? 'AEP' : (state.selectedProject ? `проєкт «${state.selectedProject}»` : 'проєкти');
  }
  return `<div class="empty-state">
    <h2>Ще немає даних</h2>
    <p>Для цього розрізу (${escapeHtml(label)}) ще не завантажено жодного звіту.</p>
    <button class="btn btn-primary" id="btn-upload-empty">Завантажити дані</button>
  </div>`;
}

function aepShellHtml() {
  // No per-session table — with only a handful of topics per quarter, the
  // topic+slot-count rollup below is the whole picture; per-session detail
  // (and who trained it) doesn't add anything at this scale.
  return `
    <div class="last-updated-note" id="last-updated-note"></div>
    <div class="filters" id="filters-bar"></div>
    <div class="kpi-grid" id="kpi-grid"></div>
    <div class="kpi-grid" id="aep-tier-kpi-grid" hidden></div>
    <div class="card">
      <h3>🗂 Теми цього кварталу</h3>
      <div class="table-scroll"><table class="data-table" id="aep-topics-table"></table></div>
    </div>
    <div class="card" id="aep-attendance-session-card" hidden>
      <h3>🙋 Відвідуваність по тренінгу</h3>
      <div class="field-group" style="max-width:480px;">
        <label>Тренінг</label>
        <select id="aep-session-select"></select>
      </div>
      <div class="table-scroll"><table class="data-table" id="aep-session-attendees-table"></table></div>
      <div id="aep-session-attendees-pagination"></div>
    </div>
    <div class="card" id="aep-no-shows-card" hidden>
      <h3>🚫 Систематично не відвідують <span id="aep-no-shows-subtitle" class="muted"></span></h3>
      <p class="field-hint">Чемпіони й резервісти, скільки з усіх тренінгів цього кварталу вони реально відвідали (включно з тими, на які навіть не записались).</p>
      <div class="position-switch" id="aep-no-shows-tier-switch"></div>
      <div class="table-scroll"><table class="data-table" id="aep-no-shows-table"></table></div>
      <div id="aep-no-shows-pagination"></div>
    </div>
    <div class="card" id="aep-name-suggestions-card" hidden>
      <h3>🔎 Можливі збіги імен</h3>
      <p class="field-hint">Ці записи з журналу відвідуваності не знайшлись у ростері автоматично (одрук чи скорочений підпис) — перевірте та об'єднайте, якщо це та сама людина.</p>
      <div id="aep-name-suggestions-list"></div>
    </div>
    <div class="card">
      <h3>📈 Динаміка по кварталах</h3>
      <div class="chart-wrap"><canvas id="chart-trend" height="220"></canvas></div>
    </div>
  `;
}

function dashboardShellHtml() {
  const p = isProjectStream();
  const isSparseProject = p && SPARSE_PROJECTS.includes(state.selectedProject);
  const hidePositionCharts = isSparseProject;
  const hideProgress = !p && isProdavetsAttestation();
  const kcD = isKcDaily();
  const eR = isKc() ? '🏢' : '🗺', eS = isKc() ? '👥' : '🏪';
  const t1 = p ? 'Середній результат тестів за посадами' : kcD ? '% пройдених занять за посадами (без керівників і координаторів)' : 'Прогрес за посадами';
  const t2 = p ? 'Середній результат тестів за регіонами' : kcD ? `% пройдених занять за ${RL(true)}` : `Прогрес за ${RL(true)}`;
  const kcAtt = isKcAtt();
  const t3 = p ? 'Середній результат ДЗ за посадами' : kcAtt ? 'Рівень знань за посадами' : kcD ? 'Середня оцінка за посадами (без керівників і координаторів)' : 'Середня оцінка за посадами';
  const t4 = p ? 'Середній результат ДЗ за регіонами' : kcAtt ? `Рівень знань за ${RL(true)}` : `Середня оцінка за ${RL(true)}`;
  const t5 = p ? 'Розподіл за результатом тестів' : kcD || hasEngagement() ? 'Розподіл за часткою пройдених занять' : 'Розподіл за прогресом';
  const t6 = p ? 'Магазини (від найгіршого результату: тести + ДЗ, 50/50)' : `${isKc() ? 'Групи' : 'Магазини'} (від найгіршого прогресу)`;
  const regionOnlyCard = (title, canvasId, wrapId) => `<div class="card"><h3>${title}</h3><div class="chart-wrap"${wrapId ? ` id="${wrapId}"` : ''}><canvas id="${canvasId}" height="220"></canvas></div></div>`;
  // retail «Все навчання» / «Атестація»: right under the region charts, elsewhere — last
  const storeChartsHtml = `<div class="grid-2" id="store-charts" hidden>
      <div class="card" id="store-progress-card"><h3 id="store-progress-title"></h3><div class="chart-wrap" id="store-progress-wrap"><canvas id="chart-store"></canvas></div></div>
      <div class="card" id="store-score-card"><h3 id="store-score-title"></h3><div class="chart-wrap" id="store-score-wrap"><canvas id="chart-store-score"></canvas></div></div>
    </div>`;
  return `
    <div class="last-updated-note" id="last-updated-note"></div>
    <div class="filters" id="filters-bar"></div>
    ${hasEngagement() ? `<div class="card" id="engagement-card"><h3>🎓 Залученість до навчання</h3><p class="muted">Завантаження…</p></div>` : '<div class="kpi-grid" id="kpi-grid"></div>'}
    ${isRetailDaily() || isKc() ? '<div class="card" id="store-positions-card" hidden></div>' : ''}
    ${isKcDaily() ? `<div class="card"><h3>${isKc() ? '🏢' : '🗺'} Пройдені заняття за ${RL(true)}</h3><div class="table-scroll"><table class="data-table" id="kc-lessons-depts"></table></div>
      <div class="table-note">Порівняння – з попереднім кварталом за тими самими фільтрами. Оцінка – середнє по людях, лише за пройденими заняттями.</div></div>` : ''}
    ${p && !hidePositionCharts ? `
    <div class="grid-2">
      <div class="card"><h3>👔 % залученості за посадами</h3><div class="chart-wrap"><canvas id="chart-position-engagement" height="220"></canvas></div></div>
      <div class="card"><h3>🗺 % залученості за регіонами</h3><div class="chart-wrap"><canvas id="chart-region-engagement" height="220"></canvas></div></div>
    </div>` : ''}
    ${hidePositionCharts ? `
    <div class="grid-2">
      ${regionOnlyCard('🗺 % залученості за регіонами', 'chart-region-engagement')}
      ${regionOnlyCard(`${eR} ${t2}`, 'chart-region')}
    </div>
    <div class="grid-2">
      ${regionOnlyCard(`${eR} ${t4}`, 'chart-region-score')}
      ${regionOnlyCard(`📊 ${t5}`, 'chart-distribution', 'chart-distribution-wrap')}
    </div>` : hideProgress ? `
    <div class="grid-2">
      <div class="card by-position"><h3>👔 ${scoreTitle(t3)}</h3><div class="chart-wrap"><canvas id="chart-position-score" height="220"></canvas></div></div>
      <div class="card"><h3>${eR} ${scoreTitle(t4)}</h3><div class="chart-wrap"><canvas id="chart-region-score" height="220"></canvas></div></div>
    </div>
    ${kcAtt ? `<div class="grid-2">
      <div class="card"><h3>📊 Розподіл за зонами</h3><div class="chart-wrap" id="chart-distribution-wrap"><canvas id="chart-distribution" height="220"></canvas></div></div>
      <div class="card"><h3>📈 Динаміка рівня знань</h3><div class="chart-wrap"><canvas id="chart-trend" height="220"></canvas></div></div>
    </div>` : `${isRetailAtt() ? storeChartsHtml : ''}<div class="card"><h3>📈 Динаміка по періодах</h3><div class="chart-wrap"><canvas id="chart-trend" height="220"></canvas></div></div>`}` : `
    <div class="pos-reg">
    ${hasEngagement() ? `<div class="grid-2" id="eng-charts">
      <div class="card by-position"><h3>👔 Залученість за посадами</h3><div class="chart-wrap"><canvas id="chart-eng-position" height="220"></canvas></div></div>
      <div class="card"><h3>🗺 Залученість за регіонами</h3><div class="chart-wrap"><canvas id="chart-eng-region" height="220"></canvas></div></div>
    </div>` : `<div class="grid-2">
      <div class="card by-position"><h3>👔 ${t1}</h3><div class="chart-wrap"><canvas id="chart-position" height="220"></canvas></div></div>
      <div class="card"><h3>${eR} ${t2}</h3><div class="chart-wrap"><canvas id="chart-region" height="220"></canvas></div></div>
    </div>`}
    <div class="grid-2">
      <div class="card by-position"><h3>👔 ${scoreTitle(t3)}</h3><div class="chart-wrap"><canvas id="chart-position-score" height="220"></canvas></div></div>
      <div class="card"><h3>${eR} ${scoreTitle(t4)}</h3><div class="chart-wrap"><canvas id="chart-region-score" height="220"></canvas></div></div>
    </div>
    </div>
    ${isRetailDaily() ? `${storeChartsHtml}
    <div class="grid-2">
      <div class="card"><h3>📊 ${t5}</h3><div id="chart-distribution-wrap"></div></div>
      <div class="card"><h3>📈 Динаміка по періодах</h3><div class="chart-wrap" style="height:150px"><canvas id="chart-trend"></canvas></div></div>
    </div>` : `<div class="grid-2">
      <div class="card"><h3>📊 ${t5}</h3><div class="chart-wrap" id="chart-distribution-wrap"><canvas id="chart-distribution" height="220"></canvas></div></div>
      <div class="card"><h3>📈 Динаміка по періодах</h3><div class="chart-wrap"><canvas id="chart-trend" height="220"></canvas></div></div>
    </div>`}`}
    ${isRetailDaily() ? '' : storeChartsHtml}
    ${p || hideProgress ? '' : `
    <div class="card" id="topics-card" hidden>
      <div class="topics-head"><h3>🗂 Результати по темах</h3><div id="topics-kind"></div></div>
      <div class="table-scroll"><table class="data-table" id="topics-table"></table></div>
      <div id="topics-pagination"></div>
      <div class="table-note">Натисніть на тему, щоб відфільтрувати по ній увесь дашборд.</div>
    </div>`}
    ${isSparseProject ? '' : `
    <div class="card" id="stores-card">
      <h3>${eS} ${kcAtt ? 'Групи (від найнижчого рівня знань)' : hideProgress ? 'Магазини (від найгіршої оцінки)' : t6}</h3>
      <div class="table-scroll"><table class="data-table" id="stores-table"></table></div>
      <div id="stores-pagination"></div>
    </div>`}
    <div class="card" id="employees-card">
      <div class="table-toolbar">
        <h3 class="mt-0">👥 Співробітники</h3>
        <div class="filter-field" style="min-width:260px;"><label for="employee-search">ПІБ працівника</label><input type="text" class="search-input" id="employee-search" placeholder="Пошук за ПІБ…"></div>
      </div>
      <div class="table-scroll"><table class="data-table" id="employees-table"></table></div>
      <div class="table-note" id="employees-note"></div>
      <div id="employees-pagination"></div>
    </div>
  `;
}

/* ===================== filters bar ===================== */

function renderFiltersBar() {
  const el = document.getElementById('filters-bar');
  // state.periods already arrives in the correct chronological order from
  // the backend (by period_year/quarter for AEP, by uploaded_at otherwise) —
  // just reverse it for "most recent first" instead of re-sorting client-side
  // (parsing ISO timestamps with microsecond precision is unreliable in JS
  // Date, and ties from same-transaction inserts made re-sorting unstable).
  const sortedPeriods = [...state.periods].reverse();
  const selected = resolveSelectedPeriod();
  const kcLastDone = isKcAtt() ? [...state.periods].reverse().find((p) => p.kind === 'quarter' && !p.current) : null;

  // retail «Все навчання» / «Атестація»: the year first, then its quarters
  const yearOf = (p) => (/\b(20\d{2})( рік)?$/.exec(p.label) || [])[1] || '';
  const years = isRetailDaily() ? [...new Set(sortedPeriods.map(yearOf).filter(Boolean))].sort().reverse() : [];
  const year = (selected && yearOf(selected)) || '';
  const inYear = (p) => !year || !years.length || yearOf(p) === year || !yearOf(p);
  const periodText = (p) => (years.length && year && yearOf(p) ? p.label.replace(/\s*20\d{2}$/, '') : p.label);
  const periodFieldHtml = `
    ${years.length ? `<div class="filter-field">
      <label>Рік</label>
      <select id="f-year">${years.map((y) => `<option value="${y}" ${y === year ? 'selected' : ''}>${y}</option>`).join('')}</select>
    </div>` : ''}
    <div class="filter-field">
      <label>Період</label>
      <select id="f-period">${years.length && sortedPeriods.some((p) => isQuarterOf(p, year)) ? `<option value="y${year}" ${selected.wholeYear ? 'selected' : ''}>Увесь рік</option>` : ''}${sortedPeriods.filter(inYear).map((p) => `<option value="${p.id}" ${selected && p.id === selected.id ? 'selected' : ''}>${escapeHtml(periodText(p))}${isKcAtt() ? (p.current ? ' •' : p === kcLastDone ? ' · останній завершений' : '') : periodIsCurrentQuarter(p) ? ' (поточний)' : ''}</option>`).join('')}</select>
    </div>
  `;

  const f = state.filters;
  const aep = isAepStream();
  const isSparseProject = isProjectStream() && SPARSE_PROJECTS.includes(state.selectedProject);
  const opts = state._filterOptions || { regions: [], positions: [], storesByRegion: {} };
  // For AEP, "Рівень" no longer drives state.filters.region (see below), so
  // it can't scope "Тип заходу" options the way Регіон scopes Магазин for
  // the other streams — always show every event type.
  const kcFit = (reg, g) => !isKc() || kcUnitFits(reg, g);
  const stores = (!aep && f.region ? (opts.storesByRegion[f.region] || []).map((g) => [f.region, g])
    : Object.entries(opts.storesByRegion).filter(([reg]) => aep || isMyRegion(reg)).flatMap(([r, v]) => v.map((g) => [r, g])))
    .filter(([r, g]) => kcFit(r, g)).map(([, g]) => g);
  const kcRegionFits = (r) => !isKc() || (opts.storesByRegion[r] || [r]).some((g) => kcUnitFits(r, g));

  const regionLabel = aep ? 'Рівень' : RL();
  const regionAllLabel = aep ? 'Усі рівні' : isKc() ? 'Усі відділи' : (myRegionKeys() ? 'Усі мої регіони' : 'Усі регіони');
  const storeLabel = aep ? 'Тип заходу' : SL();
  const storeAllLabel = aep ? 'Усі типи' : isKc() ? 'Усі групи' : 'Усі магазини';
  const positionLabel = aep ? 'Тема' : 'Посада';
  const positionAllLabel = aep ? 'Усі теми' : 'Усі посади';
  // For AEP this is the REAL per-person tier (from the roster, matched
  // against actual attendance) — not the session's "Цільова аудиторія" tag,
  // which is a single value per training and can't tell champions from
  // reservists. It drives the attendance widgets (which have per-person
  // data); the topics table's План/Факт stay whole-audience numbers, since
  // the source file never splits a session's plan by tier.
  const regionOptionsHtml = aep
    ? AEP_TIER_ORDER.map((t) => `<option value="${escapeHtml(t)}" ${t === state.aepTierFilter ? 'selected' : ''}>${escapeHtml(t)}</option>`).join('')
    : opts.regions.filter(isMyRegion).filter(kcRegionFits).map((r) => `<option value="${escapeHtml(r)}" ${r === f.region ? 'selected' : ''}>${escapeHtml(r)}</option>`).join('');

  const kcSel = (id, label, all, vals, cur) => `
    <div class="filter-field">
      <label>${label}</label>
      <select id="${id}"><option value="">${all}</option>${vals.map((v) => `<option value="${escapeHtml(v)}" ${v === cur ? 'selected' : ''}>${escapeHtml(v)}</option>`).join('')}</select>
    </div>`;
  el.innerHTML = `
    ${periodFieldHtml}
    ${isKc() ? kcSel('f-company', 'Компанія', 'Усі', ['COMFY', 'Let’scall'], f.company) + (f.company === 'Let’scall' ? '' : kcSel('f-block', 'Блок', 'Усі блоки', KC_BLOCKS, f.block)) : ''}
    <div class="filter-field">
      <label>${regionLabel}</label>
      <select id="f-region"><option value="">${regionAllLabel}</option>${regionOptionsHtml}</select>
    </div>
    <div class="filter-field">
      <label>${storeLabel}</label>
      <select id="f-store"><option value="">${storeAllLabel}</option>${[...new Set(stores)].sort().map((s) => `<option value="${escapeHtml(s)}" ${s === f.store ? 'selected' : ''}>${escapeHtml(s)}</option>`).join('')}</select>
    </div>
    ${state.tab === 'attestation' && !isKc() ? `
    <div class="filter-field">
      <label>Посада</label>
      <select id="f-att-position"><option value="">Усі посади</option>${ATTESTATION_STREAMS.filter((p) => streamHasData('attestation', p)).map((p) => `<option value="${escapeHtml(p)}" ${p === state.attestationPosition ? 'selected' : ''}>${escapeHtml(p)}</option>`).join('')}</select>
    </div>` : `
    <div class="filter-field">
      <label>${positionLabel}</label>
      <select id="f-position"><option value="">${positionAllLabel}</option>${opts.positions.map((p) => `<option value="${escapeHtml(p)}" ${p === f.position ? 'selected' : ''}>${escapeHtml(p)}</option>`).join('')}</select>
    </div>`}
    ${aep || isProjectStream() || isKcDailyAll() || !(opts.topics || []).length ? '' : `
    <div class="filter-field filter-wide">
      <label>Тема</label>
      <select id="f-topic"><option value="">Усі теми</option>${opts.topics.map((t) => `<option value="${escapeHtml(t)}" ${t === f.topic ? 'selected' : ''}>${escapeHtml(t)}</option>`).join('')}</select>
    </div>`}
    ${(aep || isSparseProject || isKc()) ? '' : `
    <div class="filter-field">
      <label>Сегмент</label>
      <select id="f-segment">
        ${[['all', 'Усі'], ['front', 'Фронт'], ['back', 'Бек'], ['only', 'Перша лінія'], ['exclude', 'Без першої лінії']].map(([v, t]) => `<option value="${v}" ${v === (f.firstLine !== 'all' ? f.firstLine : f.segment) ? 'selected' : ''}>${t}</option>`).join('')}
      </select>
    </div>`}
    <button class="btn btn-secondary btn-sm filter-reset" id="f-reset">Скинути</button>
  `;

  const noteEl = document.getElementById('last-updated-note');
  if (noteEl) {
    const { streamType, streamKey } = currentStream();
    const d = lastUpdatedFor(streamType, streamKey);
    noteEl.textContent = d ? `Востаннє оновлено: ${d}` : '';
  }

  document.getElementById('f-year')?.addEventListener('change', async (e) => {
    // the latest quarter of that year; «Увесь рік» stays «Увесь рік»
    const y = e.target.value;
    state.selectedPeriodId = selected.wholeYear && sortedPeriods.some((p) => isQuarterOf(p, y)) ? `y${y}` : sortedPeriods.find((p) => yearOf(p) === y).id;
    await refreshCurrentPeriodView();
  });
  document.getElementById('f-period').addEventListener('change', async (e) => {
    state.selectedPeriodId = /^y/.test(e.target.value) ? e.target.value : Number(e.target.value);
    await refreshCurrentPeriodView();
  });
  const kcPick = (key) => async (e) => {
    state.filters[key] = e.target.value;
    if (key === 'company' && e.target.value === 'Let’scall') state.filters.block = '';
    const f2 = state.filters, by = (state._filterOptions || {}).storesByRegion || {};
    if (f2.region && !(by[f2.region] || []).some((g) => kcUnitFits(f2.region, g))) f2.region = '';
    if (f2.store && !Object.entries(by).some(([d, gs]) => gs.includes(f2.store) && kcUnitFits(d, f2.store))) f2.store = '';
    renderFiltersBar(); await refreshSummary(); await refreshDetails();
  };
  document.getElementById('f-company')?.addEventListener('change', kcPick('company'));
  document.getElementById('f-block')?.addEventListener('change', kcPick('block'));
  document.getElementById('f-region').addEventListener('change', async (e) => {
    if (aep) {
      // Real per-person tier — filters the attendance widgets only, not the
      // topics table (see the comment where regionOptionsHtml is built).
      state.aepTierFilter = e.target.value;
      await refreshAepSessionAndNoShows();
      return;
    }
    state.filters.region = e.target.value; state.filters.store = '';
    await refreshSummary(); await refreshDetails(); renderFiltersBar();
  });
  document.getElementById('f-store').addEventListener('change', async (e) => {
    state.filters.store = e.target.value; await refreshSummary(); await refreshDetails();
  });
  document.getElementById('f-position')?.addEventListener('change', async (e) => {
    state.filters.position = e.target.value; await refreshSummary(); await refreshDetails();
  });
  document.getElementById('f-att-position')?.addEventListener('change', async (e) => {
    // Each position is its own stream (own period ids) — switch stream but
    // stay on the same quarter and keep region / store.
    const { label, wholeYear, id } = resolveSelectedPeriod() || {};
    const { region, store } = state.filters;
    state.attestationPosition = e.target.value || ATTESTATION_ALL;
    resetFilters();
    Object.assign(state.filters, { region, store });
    await fetchPeriods();
    state.selectedPeriodId = wholeYear ? id : state.periods.find((p) => p.label === label)?.id ?? null;
    await refreshAll();
  });
  document.getElementById('f-topic')?.addEventListener('change', async (e) => {
    state.filters.topic = e.target.value; await refreshSummary(); await refreshDetails();
  });
  // one list for both: front / back, or the first line (only it / all but it)
  document.getElementById('f-segment')?.addEventListener('change', async (e) => {
    const v = e.target.value, line = v === 'only' || v === 'exclude';
    state.filters.segment = line ? 'all' : v;
    state.filters.firstLine = line ? v : 'all';
    await refreshSummary(); await refreshDetails();
  });
  document.getElementById('f-reset').addEventListener('click', async () => {
    const keepPeriod = state.selectedPeriodId;
    resetFilters(); state.selectedPeriodId = keepPeriod;
    renderFiltersBar(); await refreshSummary(); await refreshDetails();
    const searchEl = document.getElementById('employee-search');
    if (searchEl) searchEl.value = '';
  });

  const searchInput = document.getElementById('employee-search');
  if (searchInput) {
    searchInput.value = f.search;
    searchInput.addEventListener('input', debounce(async (e) => {
      state.filters.search = e.target.value;
      await refreshDetails();
    }, 300));
  }
}

/* ===================== KPI ===================== */

function renderKcLessonsDepts() {
  const el = document.getElementById('kc-lessons-depts');
  if (!el) return;
  const prev = (state.kcPrev && state.kcPrev.byRegion) || {};
  const pl = state.kcPrev ? state.kcPrev.label : 'Попередній квартал';
  const rows = Object.entries(state.summary.byRegion || {}).filter(([, b]) => b.count)
    .map(([d, b]) => ({ d, n: b.count, eng: kcDone(b), prev: kcDone(prev[d]), mark: kcMark(b) }))
    .sort((a, b) => (a.eng ?? 999) - (b.eng ?? 999));
  el.innerHTML = `
    <thead><tr><th>${RL()}</th><th>Осіб</th><th>% пройдених занять</th><th>${escapeHtml(pl)}</th><th>Сер. оцінка</th></tr></thead>
    <tbody>${rows.map((r) => `<tr><td>${escapeHtml(r.d)}</td><td>${fmtNum(r.n)}</td><td>${progressCellHtml(r.eng)}</td>
      <td>${r.prev === null ? '<span class="muted">—</span>' : `${fmtPct(r.prev)} <span class="${r.eng >= r.prev ? 'delta-up' : 'delta-down'}">${r.eng >= r.prev ? '▲' : '▼'}${num1(Math.abs(r.eng - r.prev))}</span>`}</td>
      <td>${badgeHtml(r.mark)}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">Немає даних для обраних фільтрів</td></tr>'}</tbody>`;
}

/* ===================== КЦ «Щоденне навчання» · Усе ===================== */
function kcDailyAllShellHtml() {
  return `
    <div class="last-updated-note" id="last-updated-note"></div>
    <div class="filters" id="filters-bar"></div>
    <div class="kpi-grid" id="kpi-grid"></div>
    <div class="card"><h3>📚 Щоденне навчання: загальний результат</h3><div class="table-scroll"><table class="data-table" id="kc-daily-dirs"></table></div></div>
    <div class="card"><h3>🏢 Співробітники за відділами</h3><div class="table-scroll"><table class="data-table" id="kc-daily-depts"></table></div>
      <div class="table-note">«Усі призначення» – заняття й товарні теми разом («Звіт з АТТ» без «Для АТТ», без відповідей = 0%). «Заняття» – «Звіт по заняттях» КЦ, лише пройдені заняття.</div></div>`;
}

// КЦ lessons: % passed per bucket as a summable field for the bar charts
const kcPct = (bucket) => Object.fromEntries(Object.entries(bucket || {}).map(([k, b]) => [k, { ...b, completed100: b.completed * 100 }]));
const kcMark = (b) => (b && b.scoreCount ? b.scoreSum / b.scoreCount : null); // over people, passed lessons only (_detail_source in app.py)
const kcDone = (b) => (b && b.assigned ? (b.completed / b.assigned) * 100 : null);
const kcAll = (b) => (b && b.count ? b.progressSum / b.count : null);

async function renderKcDailyAll(fp) {
  const les = state.summary;
  const label = resolveSelectedPeriod()?.label;
  const mp = (state.kcMarksPeriods || []).find((p) => p.label === label);
  const marks = mp ? await api(`/api/summary?${qs({ streamType: 'kc_marks', streamKey: 'all', periodId: mp.id, ...fp })}`) : null;
  if (!state.kcManagers) state.kcManagers = await api('/api/kc-managers'); // shared with «Навчання керівників» and «Огляд»
  const km = kcManagersOverview(state.kcManagers); // by year, the filters don't apply; null = no data -> no tile, no row
  const kmScore = km && km.s != null ? km.s * 100 : null;
  const t = les.totals, m = marks ? marks.totals : null;
  const tiles = [
    { label: 'Середній бал: усі призначення', value: m ? fmtPct(kcAll(m)) : '—', accent: accentOf(m ? kcAll(m) : null), sub: m ? `заняття + товарні · ${fmtNum(m.count)} осіб` : `немає даних за ${label || 'період'}` },
    { label: 'Середній бал за заняттями', value: fmtPct(kcMark(t)), accent: accentOf(kcMark(t)), sub: `лише пройдені · ${fmtNum(t.scoreCount)} осіб з оцінкою` },
    { label: '% пройдених занять', value: fmtPct(kcDone(t)), accent: accentOf(kcDone(t)), sub: `пройдено ${fmtNum(t.completed)} з ${fmtNum(t.assigned)}` },
    ...(km ? [{ label: 'Керівники: середній бал тесту', value: fmtPct(kmScore), accent: accentOf(kmScore), sub: `${km.y} рік · складено ${fmtNum(km.taken)} з ${fmtNum(km.cnt)} · без фільтрів` }] : []),
  ];
  const grid = document.getElementById('kpi-grid');
  if (!grid) return; // the user moved on while it loaded
  grid.innerHTML = tiles.map((tl) => `<div class="kpi-tile ${tl.accent ? `accent-${tl.accent}` : ''}"><div class="kpi-value">${tl.value}</div><div class="kpi-label">${escapeHtml(tl.label)}</div><div class="kpi-sub">${escapeHtml(tl.sub)}</div></div>`).join('');
  grid.style.gridTemplateColumns = window.matchMedia('(max-width: 860px)').matches ? '' : `repeat(${tiles.length}, 1fr)`;
  document.getElementById('kc-daily-dirs').innerHTML = `
    <thead><tr><th>Напрям навчання</th><th>Аудиторія</th><th>Осіб</th><th>Призначень</th><th>% пройдено</th><th>Результат</th></tr></thead>
    <tbody>
      <tr><td>Заняття</td><td>Співробітники</td><td>${fmtNum(t.count)}</td><td>${fmtNum(t.assigned)}</td><td>${progressCellHtml(kcDone(t))}</td><td>${badgeHtml(kcMark(t))}</td></tr>
      <tr><td>Усі призначення (заняття + товарні)</td><td>Співробітники</td><td>${m ? fmtNum(m.count) : '—'}</td><td class="muted">—</td><td class="muted" title="Feed віддає лише загальну оцінку людини, без кількості призначень">—</td><td>${m ? badgeHtml(kcAll(m)) : '—'}</td></tr>
      ${km ? `<tr><td>Навчання керівників (${km.y} рік, без фільтрів)</td><td>Керівники</td><td>${fmtNum(km.n)}</td><td>${fmtNum(km.cnt)}</td><td title="Складено тестів / призначено тем">${progressCellHtml(km.cnt ? (km.taken / km.cnt) * 100 : null)}</td><td>${badgeHtml(kmScore)}</td></tr>` : ''}
    </tbody>`;
  const depts = [...new Set([...Object.keys(les.byRegion || {}), ...Object.keys((marks && marks.byRegion) || {})])];
  const rows = depts.map((d) => {
    const l = (les.byRegion || {})[d], a = marks && marks.byRegion[d];
    return { d, n: Math.max(l ? l.count + l.noAssignment : 0, a ? a.count : 0), all: kcAll(a), z: kcMark(l), done: kcDone(l) };
  }).sort((x, y) => (x.all ?? 999) - (y.all ?? 999));
  document.getElementById('kc-daily-depts').innerHTML = `
    <thead><tr><th>${RL()}</th><th>Осіб</th><th>Усі призначення</th><th>Заняття</th><th>% пройдених занять</th></tr></thead>
    <tbody>${rows.map((r) => `<tr><td>${escapeHtml(r.d)}</td><td>${fmtNum(r.n)}</td><td>${badgeHtml(r.all)}</td><td>${badgeHtml(r.z)}</td><td>${progressCellHtml(r.done)}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">Немає даних для обраних фільтрів</td></tr>'}</tbody>`;
}

// one row of tiles; a narrower window – 3 (5–6 tiles) or 4 in a row, as on «Огляд»; '' = the CSS default
function tileCols(n) {
  if (n > 7 || window.matchMedia('(max-width: 860px)').matches) return '';
  const cols = n > 4 && window.matchMedia('(max-width: 1180px)').matches ? (n <= 6 ? 3 : 4) : n;
  return `repeat(${cols}, minmax(0, 1fr))`;
}

function renderKPIs() {
  if (!document.getElementById('kpi-grid')) return; // «Все навчання» роздробу: the «Залученість» block instead
  const t = state.summary.totals;
  let tiles;
  if (isAepStream()) {
    const topics = Object.values(state.summary.byPosition);
    // "Held" = actual attendance was reported for the slot — a slot whose date
    // has passed but has no факт data entered yet doesn't count as held.
    const heldSessions = topics.reduce((s, b) => s + (b.sessions || []).filter((se) => se.held).length, 0);
    // Average attendance per session that already happened, extrapolated across
    // ALL planned sessions this quarter (not just the held ones). t.completed
    // already only reflects held sessions (a not-yet-held slot's факт is
    // always blank -> 0). Measured against план — but only the план that
    // belongs to sessions that already happened, not the whole quarter's plan.
    // План is merged across a topic's slot rows (only the first slot carries
    // the real value), so it's prorated per topic by its held-slot fraction
    // (e.g. 1 of 4 slots held -> 1/4 of that topic's план counts) before
    // totalling across topics.
    const avgPerSession = heldSessions > 0 ? t.completed / heldSessions : null;
    const projectedTotal = avgPerSession !== null ? avgPerSession * t.count : null;
    const plannedForHeld = topics.reduce((s, b) => {
      const heldCount = (b.sessions || []).filter((se) => se.held).length;
      return s + (b.count ? b.assigned * (heldCount / b.count) : 0);
    }, 0);
    const projected = projectedTotal !== null && plannedForHeld > 0 ? (projectedTotal / plannedForHeld) * 100 : null;
    tiles = [
      { label: 'Загальна залученість', value: fmtPct(avg(t.completed * 100, t.assigned)), accent: accentOf(heldSessions ? avg(t.completed * 100, t.assigned) : null) },
      { label: 'Прогнозована залученість', value: fmtPct(projected), accent: accentOf(projected) },
      { label: 'Заплановано сесій', value: fmtNum(t.count), accent: '' },
      { label: 'Проведено сесій', value: fmtNum(heldSessions), accent: '' },
    ];
  } else if (isProjectStream()) {
    const notActive = t.count - t.active;
    tiles = [
      { label: 'Залучено', value: fmtNum(t.count), accent: '' },
      { label: 'Фактично бере участь', value: fmtNum(t.active), accent: '' },
      { label: '% хоч раз взяли участь', value: fmtPct(avg(t.active * 100, t.count)), accent: accentOf(avg(t.active * 100, t.count)) },
      { label: 'Ще не розпочали', value: fmtNum(notActive), accent: accentOf(avg(notActive * 100, t.count), true) },
      { label: '% проходження тестів', value: fmtPct(avg(t.testsCompletedSum * 100, t.testsAssignedSum)), accent: accentOf(avg(t.testsCompletedSum * 100, t.testsAssignedSum)) },
      { label: 'Складено тестів', value: `${fmtNum(t.testsCompletedSum)} з ${fmtNum(t.testsAssignedSum)}`, accent: '' },
      { label: 'Середній % тестів', value: fmtPct(avg(t.testsSum, t.count)), accent: accentOf(avg(t.testsSum, t.count)) },
      { label: 'Середній % ДЗ', value: fmtPct(avg(t.homeworkPercentSum, t.count)), accent: accentOf(avg(t.homeworkPercentSum, t.count)) },
    ];
  } else if (isKcDaily()) {
    // the training team's lessons view: % passed vs the previous quarter, the
    // mark per assignment with 0% for an unpassed lesson
    const pv = state.kcPrev && state.kcPrev.totals;
    const eng = kcDone(t), pe = pv ? kcDone(pv) : null;
    const delta = eng !== null && pe !== null ? ` <span class="kpi-delta ${eng >= pe ? 'up' : 'down'}">${eng >= pe ? '▲' : '▼'} ${num1(Math.abs(eng - pe))} п.</span>` : '';
    tiles = [
      { label: `% пройдених занять${pv ? ` (${state.kcPrev.label}: ${fmtPct(pe)})` : ''}`, value: fmtPct(eng) + delta, accent: accentOf(eng) },
      { label: 'Середня оцінка', hint: true, value: fmtPct(kcMark(t)), accent: accentOf(kcMark(t)) },
      { label: `Співробітників у вибірці · пройшли все: ${fmtNum(t.p100 || 0)}`, value: fmtNum(t.count), accent: '' },
      { label: `Ще не розпочали · ${fmtPct(avg(t.notStarted * 100, t.count))}`, value: fmtNum(t.notStarted), accent: accentOf(avg(t.notStarted * 100, t.count), true) },
      { label: 'Без призначених занять', value: fmtNum(t.noAssignment), accent: 'muted' },
    ];
  } else if (isKcAtt()) {
    // knowledge level = average mark over everyone, no answers = 0%
    const d = state.summary.distribution || { lt40: 0, from40to69: 0, from70to89: 0, gte90: 0 };
    const risk = d.lt40 + d.from40to69 - t.notStarted;
    tiles = [
      { label: 'Рівень знань', value: fmtPct(avg(t.progressSum, t.count)), accent: accentOf(avg(t.progressSum, t.count)) },
      { label: 'Оцінка ≥ 90%', value: `${fmtNum(d.gte90)} · ${fmtPct(avg(d.gte90 * 100, t.count))}`, accent: '' },
      { label: 'Зона ризику (< 70%)', value: `${fmtNum(risk)} · ${fmtPct(avg(risk * 100, t.count))}`, accent: accentOf(avg(risk * 100, t.count), true) },
      { label: 'Без відповідей', value: fmtNum(t.notStarted), accent: 'muted' },
      { label: 'Співробітників у вибірці', value: fmtNum(t.count), accent: '' },
    ];
  } else if (isProdavetsAttestation()) {
    // No real assigned/completed/progress data for this stream (see
    // isProdavetsAttestation) — score is the only honest number here.
    // "Not started" here = no attestation mark yet this quarter (see
    // fetch_sellers_report) — so engagement is the share that has one.
    const totalPeople = t.count + t.noAssignment + (t.scoreOnly || 0);
    tiles = [
      { label: 'Середня оцінка', value: fmtPct(avg(t.scoreSum, t.scoreCount)), accent: accentOf(avg(t.scoreSum, t.scoreCount)) },
      { label: 'Залученість', value: fmtPct(avg((t.count - t.notStarted) * 100, t.count)), accent: accentOf(avg((t.count - t.notStarted) * 100, t.count)) },
      { label: 'Співробітників у вибірці', value: fmtNum(totalPeople), accent: '' },
      { label: 'Ще не розпочали', value: fmtNum(t.notStarted), accent: accentOf(avg(t.notStarted * 100, t.count), true) },
    ];
  } else {
    const totalPeople = t.count + t.noAssignment + (t.scoreOnly || 0);
    tiles = [
      { label: 'Середній прогрес', value: fmtPct(avg(t.progressSum, t.count)), accent: accentOf(avg(t.progressSum, t.count)) },
      { label: 'Середня оцінка', hint: isRetailAtt(), value: fmtPct(avg(t.scoreSum, t.scoreCount)), accent: accentOf(avg(t.scoreSum, t.scoreCount)) },
      { label: 'Співробітників у вибірці', value: fmtNum(totalPeople), accent: '' },
      { label: 'Ще не розпочали', value: fmtNum(t.notStarted), accent: accentOf(avg(t.notStarted * 100, t.count), true) },
      { label: 'Без призначеного навчання', value: fmtNum(t.noAssignment), accent: 'muted' },
      { label: 'Призначено занять', value: fmtNum(t.assigned), accent: '' },
      { label: 'Пройдено занять', value: fmtNum(t.completed), accent: '' },
    ];
  }
  const grid = document.getElementById('kpi-grid');
  grid.innerHTML = tiles.map((tl) => `
    <div class="kpi-tile ${tl.accent ? `accent-${tl.accent}` : ''}">
      <div class="kpi-value">${tl.value}</div>
      <div class="kpi-label">${tl.hint ? scoreTitle(escapeHtml(tl.label)) : escapeHtml(tl.label)}</div>
    </div>`).join('');
  // Up to 7 tiles fit comfortably in a single row (one exact column per
  // tile); beyond that (the 8-tile project view) falls back to the default
  // 4-per-row wrap from .kpi-grid — one long row of 8 skinny tiles reads
  // worse than two balanced rows of 4. Skipped on narrow screens so the
  // mobile 2-per-row fallback (see the @media rule) still applies.
  grid.style.gridTemplateColumns = tileCols(tiles.length);
}

/* ===================== charts ===================== */

function destroyChart(key) {
  if (state.charts[key]) { state.charts[key].destroy(); delete state.charts[key]; }
}

function barChartColors(values) {
  return values.map((v) => STATUS_COLORS[statusBucket(v)] || '#dadada');
}

// a click on a row of a «за посадами» / «за регіонами» / «за магазинами» chart (the bar, its name
// or the empty part) = the same choice in the filter above; the picked one
// again — clears it. Goes through the <select>, so only what it offers can be
// picked (a regional team — its own regions).
function wireChartFilter(chartKey, ctx, labels) {
  const ids = /position/i.test(chartKey) ? ['f-position', 'f-att-position'] : /region/i.test(chartKey) ? ['f-region'] : /^store/.test(chartKey) ? ['f-store'] : [];
  const at = (e) => {
    const chart = state.charts[chartKey], sel = ids.map((id) => document.getElementById(id)).find(Boolean);
    const y = chart && chart.scales.y;
    if (!sel || !y || e.offsetY < y.top || e.offsetY > y.bottom) return null;
    const name = labels[y.getValueForPixel(e.offsetY)];
    return name && [...sel.options].some((o) => o.value === name) ? { sel, name } : null;
  };
  ctx.style.cursor = '';
  ctx.onmousemove = ids.length ? (e) => { ctx.style.cursor = at(e) ? 'pointer' : ''; } : null;
  ctx.onclick = ids.length ? (e) => {
    const hit = at(e);
    if (!hit) return;
    hit.sel.value = hit.sel.value === hit.name ? '' : hit.name;
    hit.sel.dispatchEvent(new Event('change'));
  } : null;
}

const peopleWord = (n) => (n % 10 === 1 && n % 100 !== 11 ? 'особа' : [2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100) ? 'особи' : 'осіб');

// «40% · 3 особи» after each bar: the value and how many people it is counted over
function barCountLabels(counts, strong) {
  return {
    id: 'barCountLabels',
    afterDatasetsDraw(chart) {
      const c = chart.ctx;
      c.save();
      c.font = `11px ${Chart.defaults.font.family}`;
      c.textAlign = 'left'; c.textBaseline = 'middle';
      chart.getDatasetMeta(0).data.forEach((bar, i) => {
        c.fillStyle = strong[i] ? '#5b5f69' : '#a9acb4';
        c.fillText(`${fmtPct(chart.data.datasets[0].data[i])} · ${counts[i]} ${peopleWord(counts[i])}`, bar.x + 6, bar.y);
      });
      c.restore();
    },
  };
}

function renderBucketBarChart(chartKey, canvasId, bucket, sumField, countField = 'count', highlight = []) {
  destroyChart(chartKey);
  const ctx = document.getElementById(canvasId);
  if (!ctx) return; // e.g. the "за посадами" card is hidden for this project
  const entries = Object.entries(bucket)
    .map(([k, b]) => [k, avg(b[sumField], b[countField])])
    .filter(([, v]) => v !== null)
    .sort((a, b) => a[1] - b[1]);
  const options = chartBarOptions(entries.map((e) => e[0]), highlight);
  if (isKc() && chartKey.startsWith('position')) {
    // many long position names: a row for each, in up to two lines (full name in the tooltip)
    ctx.parentElement.style.height = `${Math.max(220, entries.length * 32 + 50)}px`;
    const lines = (t) => {
      const out = [''];
      t.split(' ').forEach((w) => {
        const cur = out[out.length - 1];
        if (cur && cur.length + w.length >= 30) out.push(w); else out[out.length - 1] = cur ? `${cur} ${w}` : w;
      });
      return out.length > 2 ? [out[0], `${out[1]}…`] : out;
    };
    options.scales.y = { ticks: { autoSkip: false, font: { size: 11 }, callback: (v, i) => lines(entries[i][0]) } };
  }
  // retail, by store: few people behind each bar, and 0% has no bar
  const withCounts = isRetailDaily() && chartKey.startsWith('store');
  if (withCounts) options.layout = { padding: { right: 92 } };
  state.charts[chartKey] = new Chart(ctx, {
    type: 'bar',
    data: {
      labels: entries.map((e) => e[0]),
      datasets: [{ data: entries.map((e) => Math.round(e[1] * 10) / 10), backgroundColor: highlightColors(entries, highlight), borderRadius: 6 }],
    },
    options,
    plugins: withCounts ? [barCountLabels(entries.map((e) => bucket[e[0]][countField]), entries.map((e) => !hlList(highlight).length || hlList(highlight).includes(e[0])))] : [],
  });
  wireChartFilter(chartKey, ctx, entries.map((e) => e[0]));
}

const positionBucket = () => (state.positionCompare ? state.positionCompare.byPosition : state.summary.byPosition);
const positionHighlight = () => (state.positionCompare ? state.positionCompare.highlight : []);

function renderPositionChart() {
  const field = isProjectStream() ? 'testsSum' : isKcDaily() ? 'completed100' : 'progressSum';
  const byPos = isKc() ? Object.fromEntries(Object.entries(state.summary.byPosition).filter(([k]) => isKcChartPosition(k))) : positionBucket();
  renderBucketBarChart('position', 'chart-position', isKcDaily() ? kcPct(byPos) : byPos, field, isKcDaily() ? 'assigned' : 'count', positionHighlight());
}

// one store picked (retail «Все навчання» / «Атестація», КЦ — one group): it by position,
// a click on a position opens its people. Three answers come separately — the
// summary, the people and (for «Все навчання») the engagement; drawn once all are here.
function startStorePositions(periodId, fp) {
  const card = document.getElementById('store-positions-card');
  const on = !!(card && fp.store);
  document.body.classList.toggle('one-store', on);
  if (card) card.hidden = !on;
  if (!on) { state.sp = null; return null; }
  const prev = state.sp;
  const sp = state.sp = { store: fp.store, topic: !!fp.topic, open: prev && prev.store === fp.store ? prev.open : new Set(), sum: null, rows: null };
  state.engData = null;
  card.innerHTML = `<h3>${isKc() ? '👥' : '🏪'} ${escapeHtml(fp.store)} · за посадами</h3><p class="muted">Завантаження…</p>`;
  const { streamType, streamKey } = currentStream();
  api(`/api/details?${qs({ streamType, streamKey, periodId, ...fp, sort: 'progress', dir: 'asc', limit: 1000 })}`)
    .then((d) => { sp.rows = d.rows; }, () => { sp.failed = true; })
    .then(renderStorePositions);
  return sp;
}

// a person's topics, opened under their row by a click («Співробітники» and the
// store by position). Sellers' АТТ gives one mark without topics — not opened.
const hasPersonTopics = (p) => (isRetailDaily() || isKcDaily()) && !isProdavetsAttestation() && !p.scoreOnly && p.assigned > 0;
const ptState = () => state.pt || (state.pt = { open: new Set(), data: {} });
function personKey(p) {
  const { streamType, streamKey } = currentStream();
  return qs({ streamType, streamKey, periodId: resolveSelectedPeriod()?.id || '', store: p.store, position: p.position, attPosition: p.attPosition || '', name: p.name });
}
const PT_STATUS = { done: ['good', 'Пройдено'], missed: ['red', 'Не пройдено'], open: ['yellow', 'Ще триває'] };

// nameHtml — the first cell's content, rest — the other cells
function personRowHtml(p, nameHtml, rest, cols) {
  if (!hasPersonTopics(p)) return `<tr><td>${nameHtml}</td>${rest}</tr>`;
  const key = personKey(p), open = ptState().open.has(key), d = ptState().data[key];
  const dash = '<span class="muted">—</span>';
  let sub = '';
  if (open) {
    const body = !d ? '<p class="muted">Завантаження…</p>'
      : d.failed ? '<p class="muted">Не вдалося завантажити теми. Натисніть на співробітника ще раз.</p>'
      : !d.topics.length ? '<p class="muted">За цей період є лише підсумкові дані, без тем.</p>'
      : `<table class="data-table"><thead><tr><th>Тема</th><th>Статус</th><th>Термін</th><th>Дата проходження</th><th>Оцінка</th></tr></thead><tbody>${d.topics.map((x) => `
        <tr><td>${escapeHtml(x.topic)}</td><td><span class="badge status-${PT_STATUS[x.status][0]}">${PT_STATUS[x.status][1]}</span></td><td>${fmtFeedDate(x.end) || dash}</td><td>${fmtFeedDate(x.doneAt) || dash}</td><td>${x.score === null ? dash : badgeHtml(x.score)}</td></tr>`).join('')}</tbody></table>`;
    sub = `<tr class="sub-row"><td colspan="${cols}">${body}</td></tr>`;
  }
  return `<tr class="open-row" data-pt="${escapeHtml(key)}"><td><button type="button" class="sp-btn" aria-expanded="${open}"><span class="sp-arr" aria-hidden="true">▸</span>${nameHtml}</button></td>${rest}</tr>${sub}`;
}

function wirePersonRows(root, rerender) {
  root.querySelectorAll('tr[data-pt]').forEach((tr) => {
    tr.onclick = async () => {
      const key = tr.dataset.pt, st = ptState();
      if (!st.open.delete(key)) st.open.add(key);
      rerender();
      const again = [...root.querySelectorAll('tr[data-pt]')].find((x) => x.dataset.pt === key);
      if (again) again.querySelector('.sp-btn').focus({ preventScroll: true });
      if (!st.open.has(key) || (st.data[key] && !st.data[key].failed)) return;
      delete st.data[key];
      try { st.data[key] = await api(`/api/person-topics?${key}`); } catch (e) { st.data[key] = { failed: true }; }
      if (root.isConnected && st.open.has(key)) rerender();
    };
  });
}

function renderStorePositions() {
  const sp = state.sp, card = document.getElementById('store-positions-card');
  if (!sp || !card) return;
  const title = `<h3>${isKc() ? '👥' : '🏪'} ${escapeHtml(sp.store)} · за посадами</h3>`;
  if (sp.failed) { card.innerHTML = `${title}<p class="muted">Не вдалося завантажити дані цього блоку.</p>`; return; }
  const eng = hasEngagement();
  if (!sp.sum || !sp.rows || (eng && !state.engData)) return; // the rest isn't here yet
  if (!sp.rows.length) { card.innerHTML = `${title}<p class="muted">Немає співробітників для обраних фільтрів</p>`; return; }
  const markOnly = isProdavetsAttestation(); // «Продавець», КЦ attestation: one final mark, nothing else
  const kcAtt = isKcAtt(); // its mark: no answers = 0%, everyone counts
  const dash = '<span class="muted">—</span>';
  const people = {};
  sp.rows.forEach((p) => { const k = p.attPosition || p.position; (people[k] = people[k] || []).push(p); }); // named as in the summary
  const line = (rows, b, e) => {
    const counted = rows.filter((p) => p.assigned > 0 && !p.scoreOnly);
    return {
      n: rows.length, progress: eng ? engAvg(e) : isKcDaily() ? kcDone(b) ?? null : avg(b.progressSum, b.count), score: avg(b[scoreFields()[0]], b[scoreFields()[1]]),
      idle: counted.length ? counted.filter((p) => !(p.progress > 0)).length : null,
    };
  };
  const engPos = (eng && state.engData.byPosition) || {};
  const list = Object.entries(people).map(([pos, rows]) => ({ pos, rows, ...line(rows, sp.sum.byPosition[pos] || {}, engPos[pos]) }));
  const rank = (l) => (markOnly ? l.score : l.progress ?? l.score) ?? 1000; // nothing to show — last
  list.sort((a, b) => rank(a) - rank(b) || a.pos.localeCompare(b.pos, 'uk'));
  const cells = (l) => `<td>${fmtNum(l.n)}</td>${markOnly ? '' : `<td>${l.progress === null ? dash : progressCellHtml(l.progress)}</td>`}<td>${l.score === null ? dash : badgeHtml(l.score)}</td>${markOnly ? '' : `<td>${l.idle === null ? dash : fmtNum(l.idle)}</td>`}`;
  const cols = markOnly ? 3 : 5;
  const mark = (p) => (kcAtt ? badgeHtml(p.progress) : p.score === null || p.score === undefined || !(p.scoreOnly || p.assigned > 0) ? dash : badgeHtml(p.score));
  const personCells = markOnly ? (p) => `<td>${mark(p)}</td>`
    : sp.topic ? (p) => `<td>${p.completed > 0 ? 'Так' : '<span class="muted">Ні</span>'}</td><td>${mark(p)}</td><td>${fmtFeedDate(p.doneAt) || dash}</td>`
    : (p) => (p.scoreOnly ? `<td>${dash}</td><td>${dash}</td><td>${dash}</td>` : `<td>${fmtNum(p.assigned)}</td><td>${fmtNum(p.completed)}</td><td>${p.assigned > 0 ? progressCellHtml(p.progress) : dash}</td>`) + `<td>${mark(p)}</td>`;
  const heads = markOnly ? ['Оцінка'] : sp.topic ? ['Пройдено', 'Оцінка', 'Дата проходження'] : ['Призначено', 'Пройдено', 'Прогрес', 'Оцінка'];
  const peopleHtml = (rows) => `<tr class="sub-row"><td colspan="${cols}"><table class="data-table"><thead><tr><th>ПІБ</th>${heads.map((h) => `<th>${h}</th>`).join('')}</tr></thead>
    <tbody>${rows.map((p) => personRowHtml(p, escapeHtml(p.name), personCells(p), heads.length + 1)).join('')}</tbody></table></td></tr>`;
  const left = card.querySelector('.table-scroll')?.scrollLeft || 0; // phone: keep the sideways scroll
  card.innerHTML = `${title}
    <div class="table-scroll"><table class="data-table sp-table">
      <thead><tr><th>Посада</th><th>Осіб</th>${markOnly ? '' : `<th>${eng ? 'Залученість' : isKcDaily() ? '% пройдених занять' : 'Прогрес'}</th>`}<th>${kcAtt ? 'Рівень знань' : 'Середня оцінка'}</th>${markOnly ? '' : '<th>Ще не розпочали</th>'}</tr></thead>
      <tbody><tr class="sp-total"><td>Усього по ${isKc() ? 'групі' : 'магазину'}</td>${cells(line(sp.rows, sp.sum.totals, eng && state.engData.groups && state.engData.groups.all))}</tr>
      ${list.map((l, i) => { const open = sp.open.has(l.pos); return `<tr class="sp-pos open-row" data-i="${i}"><td><button type="button" class="sp-btn" aria-expanded="${open}"><span class="sp-arr" aria-hidden="true">▸</span>${escapeHtml(l.pos)}</button></td>${cells(l)}</tr>${open ? peopleHtml(l.rows) : ''}`; }).join('')}</tbody>
    </table></div>
    <div class="table-note">Натисніть на посаду, щоб побачити співробітників${markOnly ? '' : ', а на співробітника – його теми'}.${eng ? ' Залученість враховує лише заняття, термін яких минув, і не враховує новачків до 30 днів, тому може відрізнятися від прогресу людей у списку.' : ''}${eng && sp.topic ? ' Фільтр теми на неї не діє.' : ''}</div>`;
  card.querySelector('.table-scroll').scrollLeft = left;
  wirePersonRows(card, renderStorePositions);
  card.querySelectorAll('.sp-pos').forEach((tr) => {
    tr.onclick = () => {
      const { pos } = list[Number(tr.dataset.i)];
      if (!sp.open.delete(pos)) sp.open.add(pos);
      renderStorePositions();
      card.querySelector(`.sp-pos[data-i="${tr.dataset.i}"] .sp-btn`).focus({ preventScroll: true });
    };
  });
}

// «Залученість за магазинами» of the picked region. Its data and the summary
// (which shows the row) come separately — called after each of them.
function renderStoreEngagement() {
  const sc = state.storeCompare, d = state.engData, card = document.getElementById('store-progress-card');
  if (!card || !sc || !d) return; // the other half isn't here yet
  const by = d.byStore && d.byStore.region === sc.region ? d.byStore.stores : {};
  const n = Object.values(by).filter((b) => b.n).length;
  card.hidden = !n;
  destroyChart('store');
  if (!n) return;
  document.getElementById('store-progress-title').textContent = `🏪 Залученість за ${SL(true)} · ${sc.region}`;
  document.getElementById('store-progress-wrap').style.height = `${Math.max(220, n * 26 + 50)}px`;
  renderBucketBarChart('store', 'chart-store', by, 'sum', 'n', sc.highlight);
}

// «за магазинами регіону»: shown only when a region (or a store) is picked
function renderStoreCharts() {
  const box = document.getElementById('store-charts');
  if (!box) return;
  destroyChart('store'); destroyChart('storeScore');
  const sc = state.storeCompare;
  box.hidden = !sc;
  if (!sc) return;
  const project = isProjectStream(), scoreOnly = !project && isProdavetsAttestation();
  const n = Object.keys(sc.byStore).length;
  const h = `${Math.max(220, n * 26 + 50)}px`;
  ['store-progress-wrap', 'store-score-wrap'].forEach((id) => { document.getElementById(id).style.height = h; });
  document.getElementById('store-progress-title').textContent = `${isKc() ? '👥' : '🏪'} ${project ? 'Середній результат тестів' : hasEngagement() ? 'Залученість' : 'Прогрес'} за ${SL(true)} · ${sc.region}`;
  document.getElementById('store-score-title').textContent = `${isKc() ? '👥' : '🏪'} ${project ? 'Середній результат ДЗ' : isKcAtt() ? 'Рівень знань' : 'Середня оцінка'} за ${SL(true)} · ${sc.region}`;
  document.getElementById('store-progress-card').hidden = scoreOnly;
  if (hasEngagement()) renderStoreEngagement();
  else if (!scoreOnly) renderBucketBarChart('store', 'chart-store', sc.byStore, project ? 'testsSum' : 'progressSum', 'count', sc.highlight);
  renderBucketBarChart('storeScore', 'chart-store-score', sc.byStore, project ? 'homeworkPercentSum' : scoreFields()[0], project ? 'count' : scoreFields()[1], sc.highlight);
}

const regionBucket = () => (state.regionCompare ? state.regionCompare.byRegion : state.summary.byRegion);
const regionHighlight = () => (state.regionCompare ? state.regionCompare.highlight : []);

function renderRegionChart() {
  const field = isProjectStream() ? 'testsSum' : isKcDaily() ? 'completed100' : 'progressSum';
  renderBucketBarChart('region', 'chart-region', isKcDaily() ? kcPct(regionBucket()) : regionBucket(), field, isKcDaily() ? 'assigned' : 'count', regionHighlight());
}

function renderPositionScoreChart() {
  const field = isProjectStream() ? 'homeworkPercentSum' : scoreFields()[0];
  const countField = isProjectStream() ? 'count' : scoreFields()[1];
  // КЦ: which positions are shown — see isKcChartPosition
  // «Все навчання» роздробу: no IT specialists while they are taught through АТТ (as in «Залученість»), unless picked
  const noIt = hasEngagement() && itByAtt((resolveSelectedPeriod() || {}).label);
  const show = isKc() ? isKcChartPosition : noIt ? (k) => !IT_POSITIONS.includes(k) || k === state.filters.position : () => true;
  const byPos = Object.fromEntries(Object.entries(positionBucket()).filter(([k]) => show(k)));
  renderBucketBarChart('positionScore', 'chart-position-score', byPos, field, countField, positionHighlight());
}

function renderRegionScoreChart() {
  const field = isProjectStream() ? 'homeworkPercentSum' : scoreFields()[0];
  const countField = isProjectStream() ? 'count' : scoreFields()[1];
  renderBucketBarChart('regionScore', 'chart-region-score', regionBucket(), field, countField, regionHighlight());
}

// Engagement (% actually participating vs. enrolled) is a ratio of two
// counts, not a sum-of-percentages average, so it gets its own chart function.
function renderEngagementChart(chartKey, canvasId, bucket, highlight = []) {
  destroyChart(chartKey);
  const ctx = document.getElementById(canvasId);
  if (!ctx) return; // e.g. the "за посадами" card is hidden for this project
  const entries = Object.entries(bucket)
    .map(([k, b]) => [k, b.testsAssignedSum > 0 ? (b.testsCompletedSum / b.testsAssignedSum) * 100 : null])
    .filter(([, v]) => v !== null)
    .sort((a, b) => a[1] - b[1]);
  state.charts[chartKey] = new Chart(ctx, {
    type: 'bar',
    data: {
      labels: entries.map((e) => e[0]),
      datasets: [{ data: entries.map((e) => Math.round(e[1] * 10) / 10), backgroundColor: highlightColors(entries, highlight), borderRadius: 6 }],
    },
    options: chartBarOptions(entries.map((e) => e[0]), highlight),
  });
  wireChartFilter(chartKey, ctx, entries.map((e) => e[0]));
}

function renderPositionEngagementChart() {
  renderEngagementChart('positionEngagement', 'chart-position-engagement', state.summary.byPosition);
}

function renderRegionEngagementChart() {
  renderEngagementChart('regionEngagement', 'chart-region-engagement', regionBucket(), regionHighlight());
}

// the picked region stays in full colour with a bold ▶ label; the rest fade
// highlight: the picked region(s) / store stay in full colour with a bold ▶
// label; the rest fade
const hlList = (h) => (Array.isArray(h) ? h : h ? [h] : []);
function highlightColors(entries, highlight) {
  const colors = barChartColors(entries.map((e) => e[1]));
  const hl = hlList(highlight);
  return hl.length ? colors.map((c, i) => (hl.includes(entries[i][0]) ? c : `${c}40`)) : colors;
}

function chartBarOptions(labels = [], highlight = []) {
  const hl = hlList(highlight);
  const y = hl.length ? {
    ticks: {
      callback: (v, i) => (hl.includes(labels[i]) ? `▶ ${labels[i]}` : labels[i]),
      font: (c) => ({ weight: hl.includes(labels[c.index]) ? 'bold' : 'normal' }),
      color: (c) => (hl.includes(labels[c.index]) ? '#484848' : '#9a9da5'),
    },
  } : {};
  return {
    indexAxis: 'y',
    responsive: true,
    maintainAspectRatio: false,
    plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c) => fmtPct(c.parsed.x) } } },
    scales: { x: { min: 0, max: 100, ticks: { callback: (v) => `${v}%` } }, y },
  };
}

// a strip with a legend, as in «Стартове навчання» of КЦ; parts: [label, people, colour]
function distStripHtml(sub, n, parts) {
  return `<p class="muted dist-sub">${sub}</p>
      <div class="kcs-stack">${parts.map(([l, v, c]) => (v ? `<i style="width:${(v / n) * 100}%;background:${c}" title="${escapeHtml(l)}: ${v}"></i>` : '')).join('')}</div>
      <div class="kcs-legend">${parts.map(([l, v, c]) => `<span><b style="background:${c}"></b>${escapeHtml(l)} <strong>${fmtNum(v)}</strong> <span class="muted">${fmtPct((v / n) * 100)}</span></span>`).join('')}</div>`;
}

function renderDistributionChart() {
  destroyChart('distribution');
  const wrap = document.getElementById('chart-distribution-wrap');
  if (!wrap) return; // hidden — e.g. progress-based distribution is meaningless for Продавець
  const eng = hasEngagement() ? state.engData : null;
  if (hasEngagement() && !(eng && eng.dist && eng.groups.all.n)) {
    wrap.innerHTML = `<p class="muted" style="padding:24px 0; text-align:center;">${eng ? 'Немає даних для обраних фільтрів' : 'Завантаження…'}</p>`;
    return;
  }
  if (eng) {
    const n = eng.groups.all.n;
    const parts = [['Не пройшли жодного', eng.dist.p0, STATUS_COLORS.red], ['Пройшли 1–49%', eng.dist.p1_49, STATUS_COLORS.orange],
      ['Пройшли 50–99%', eng.dist.p50_99, STATUS_COLORS.yellow], ['Пройшли все', eng.dist.p100, STATUS_COLORS.good]];
    wrap.innerHTML = distStripHtml(`${fmtNum(n)} осіб, за тим самим правилом, що й залученість`, n, parts);
    return;
  }
  const d = state.summary.distribution;
  if (!d) {
    wrap.innerHTML = '<p class="muted" style="padding:24px 0; text-align:center;">Розподіл недоступний для цього періоду (завантажений до появи цього графіка).</p>';
    return;
  }
  if (isRetailAtt()) {
    const n = Object.values(d).reduce((a, b) => a + b, 0);
    const colors = [STATUS_COLORS.red, STATUS_COLORS.orange, STATUS_COLORS.yellow, STATUS_COLORS.good];
    wrap.innerHTML = n ? distStripHtml(`${fmtNum(n)} ${peopleWord(n)} із призначеною атестацією${state.attestationPosition === ATTESTATION_ALL ? ', крім продавців' : ''}`, n,
      ['lt40', 'from40to69', 'from70to89', 'gte90'].map((k, i) => [DISTRIBUTION_LABELS[k], d[k], colors[i]])) : '<p class="muted" style="padding:24px 0; text-align:center;">Немає даних для обраних фільтрів</p>';
    return;
  }
  wrap.innerHTML = '<canvas id="chart-distribution" height="220"></canvas>';
  const ctx = document.getElementById('chart-distribution');
  if (isKcDaily()) {
    const t = state.summary.totals || {};
    state.charts.distribution = new Chart(ctx, {
      type: 'doughnut',
      data: {
        labels: ['0%', '1–49%', '50–99%', '100%'],
        datasets: [{ data: [t.p0 || 0, t.p1_49 || 0, t.p50_99 || 0, t.p100 || 0],
          backgroundColor: [STATUS_COLORS.red, STATUS_COLORS.orange, STATUS_COLORS.yellow, STATUS_COLORS.good], borderWidth: 0 }],
      },
      options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: 'bottom', labels: { boxWidth: 12, font: { size: 11 } } } } },
    });
    return;
  }
  if (isKcAtt()) {
    // the training team's zones; no answers (0%) shown apart from the risk zone
    const none = (state.summary.totals || {}).notStarted || 0;
    state.charts.distribution = new Chart(ctx, {
      type: 'doughnut',
      data: {
        labels: ['Без відповідей', 'Зона ризику (< 70%)', '70–89%', '≥ 90%'],
        datasets: [{ data: [none, d.lt40 + d.from40to69 - none, d.from70to89, d.gte90],
          backgroundColor: ['#dadada', STATUS_COLORS.red, STATUS_COLORS.yellow, STATUS_COLORS.good], borderWidth: 0 }],
      },
      options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: 'bottom', labels: { boxWidth: 12, font: { size: 11 } } } } },
    });
    return;
  }
  state.charts.distribution = new Chart(ctx, {
    type: 'doughnut',
    data: {
      labels: Object.keys(d).map((k) => DISTRIBUTION_LABELS[k]),
      datasets: [{
        data: Object.values(d),
        backgroundColor: [STATUS_COLORS.red, STATUS_COLORS.orange, STATUS_COLORS.yellow, STATUS_COLORS.good],
        borderWidth: 0,
      }],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { position: 'bottom', labels: { boxWidth: 12, font: { size: 11 } } } },
    },
  });
}

function renderTrendChart() {
  destroyChart('trend');
  const ctx = document.getElementById('chart-trend');
  if (!ctx) return; // hidden for sparse projects (e.g. Leader Hub, still on one period)
  if (!state.periods.length) {
    ctx.getContext('2d').clearRect(0, 0, ctx.width, ctx.height);
    return;
  }
  // КЦ: one kind at a time (years / quarters / months — whichever is picked)
  const kind = isKcAtt() ? (resolveSelectedPeriod() || {}).kind : null;
  const periods = kind ? state.periods.filter((p) => p.kind === kind) : state.periods;
  const eng = hasEngagement(), byFilters = isRetailDaily(); // byFilters: filled by fillTrend
  const primaryLabel = kind ? 'Рівень знань, %' : eng ? 'Залученість, %' : state.periods[0]?.primaryLabel || 'Середній прогрес, %';
  const secondaryLabel = kind ? 'Оцінка тих, хто відповідав, %' : state.periods[0]?.secondaryLabel || 'Середня оцінка, %';
  state.charts.trend = new Chart(ctx, {
    type: 'line',
    data: {
      labels: periods.map((p) => p.label + (p.current ? ' •' : '')),
      datasets: [
        { label: primaryLabel, data: periods.map((p) => (byFilters ? null : p.avgPrimary)), borderColor: STATUS_COLORS.good, backgroundColor: STATUS_COLORS.good, tension: 0.25 },
        { label: secondaryLabel, data: periods.map((p) => (byFilters ? null : p.avgSecondary)), borderColor: '#5f6666', backgroundColor: '#5f6666', tension: 0.25 },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      scales: { y: { min: 0, max: 100, ticks: { callback: (v) => `${v}%` } } },
      plugins: { legend: { position: 'bottom', labels: { boxWidth: 12, font: { size: 11 } } },
        tooltip: { callbacks: { label: (c) => `${c.dataset.label.replace(/, %$/, '')}: ${fmtPct(c.parsed.y)}` } } },
    },
  });
}

// one light request per period, remembered until its report is uploaded again
// «Динаміка» of retail «Все навчання» / «Атестація»: both lines under the page's
// filters (the first one: engagement / progress), one request of each kind per period, kept for the filters already seen (a
// topic changes the score only, as in the rest of the page)
async function fillTrend(fp) {
  const chart = state.charts.trend, periods = state.periods;
  if (!chart) return;
  const req = state.trendReq = {};
  const cache = state.engTrend || (state.engTrend = {});
  const get = (url, value) => cache[url] || (cache[url] = api(url).then(value).catch(() => { delete cache[url]; return null; }));
  const r2 = (v) => (v === null ? null : Math.round(v * 100) / 100);
  const { streamType, streamKey } = currentStream();
  const share = (t, sum, count) => (t && t[count] ? r2(t[sum] / t[count]) : null);
  const eng = hasEngagement();
  const [first, sums] = await Promise.all([
    eng ? Promise.all(periods.map((p) => get(`/api/engagement?${qs({ periodId: p.id, ...fp, topic: '' })}`, (d) => (d.groups ? r2(engAvg(d.groups.all)) : null)))) : null,
    Promise.all(periods.map((p) => get(`/api/summary?${qs({ streamType, streamKey, periodId: p.id, ...fp })}`, (d) => [share(d.totals, 'progressSum', 'count'), share(d.totals, 'scoreSum', 'scoreCount')]))),
  ]);
  const lines = [first || sums.map((v) => v && v[0]), sums.map((v) => v && v[1])];
  if (state.trendReq !== req || state.charts.trend !== chart) return; // other filters / another tab meanwhile
  lines.forEach((vals, i) => { chart.data.datasets[i].data = vals; });
  chart.update();
}

/* ===================== stores table ===================== */

function renderStoresTable() {
  const card = document.getElementById('stores-card');
  if (card) card.hidden = !!state.filters.store; // one store picked — nothing to compare
  if (!document.getElementById('stores-table')) return; // hidden for sparse projects (e.g. Leader Hub)
  const project = isProjectStream();
  const scoreOnly = !project && isProdavetsAttestation();
  const primaryField = project ? 'testsSum' : (scoreOnly ? scoreFields()[0] : 'progressSum');
  const primaryCountField = scoreOnly ? scoreFields()[1] : 'count';
  const secondaryField = project ? 'homeworkPercentSum' : 'scoreSum';
  const secondaryCountField = project ? 'count' : 'scoreCount';
  const rows = Object.entries(state.summary.byStore).map(([store, b]) => ({
    store, region: b.region, primary: avg(b[primaryField], b[primaryCountField]), secondary: avg(b[secondaryField], b[secondaryCountField]),
    count: b.count,
  })).filter((r) => r.primary !== null);
  // Projects rank stores by a 50/50 blend of tests + homework, not tests
  // alone — a store that aced tests but skipped homework shouldn't look
  // better than one doing solidly on both. Missing homework counts as 0
  // for ranking (not shown as 0 — the cell itself still reads "—").
  const rank = (r) => (project ? ((r.primary ?? 0) + (r.secondary ?? 0)) / 2 : r.primary);
  rows.sort((a, b) => rank(a) - rank(b));

  const primaryLabel = project ? '% тестів' : isKcAtt() ? 'Рівень знань' : (scoreOnly ? 'Оцінка' : 'Прогрес');
  const secondaryLabel = project ? '% ДЗ' : 'Оцінка';
  const peopleLabel = project ? 'Залучено' : 'Осіб';

  const table = document.getElementById('stores-table');
  const pager = document.getElementById('stores-pagination');
  pager.innerHTML = paginationBarHtml('stores', rows.length);
  wirePagination(pager, 'stores', renderStoresTable);
  table.innerHTML = `
    <thead><tr><th>${SL()}</th><th>${RL()}</th><th>${primaryLabel}</th>${scoreOnly ? '' : `<th>${secondaryLabel}</th>`}<th>${peopleLabel}</th></tr></thead>
    <tbody>${pageSlice('stores', rows).map((r) => `
      <tr>
        <td>${escapeHtml(r.store)}</td>
        <td>${escapeHtml(r.region)}</td>
        <td>${progressCellHtml(r.primary)}</td>
        ${scoreOnly ? '' : `<td>${badgeHtml(r.secondary)}</td>`}
        <td>${r.count}</td>
      </tr>`).join('') || `<tr><td colspan="${scoreOnly ? 4 : 5}" class="muted">Немає даних для обраних фільтрів</td></tr>`}</tbody>
  `;
}

// "Результати по темах" — per-topic totals for Feed-synced periods (see
// /api/topics), under every filter except the topic itself; clicking a row
// toggles the topic filter for the whole dashboard.
async function refreshTopicsTable() {
  const card = document.getElementById('topics-card');
  if (!card) return;
  if (!(state._filterOptions?.topics || []).length) { card.hidden = true; return; }
  const { streamType, streamKey } = currentStream();
  const periodId = resolveSelectedPeriod()?.id || '';
  const { topic, ...params } = filterParams();
  const data = await api(`/api/topics?${qs({ streamType, streamKey, periodId, ...params })}`);
  card.hidden = !data.topics.length;
  // other filters — from the first page; a click on a topic keeps the page
  const scope = JSON.stringify([streamType, streamKey, periodId, params]);
  if (state.topicsScope !== scope) { state.topicsScope = scope; getPageState('topics').page = 0; }
  renderTopicsTable(data.topics);
}

const TOPIC_COLS = [['topic', 'Тема'], ['start', 'Дата призначення'], ['assigned', 'Призначено'], ['completed', 'Пройшли'],
  ['completionPct', '% проходження'], ['avgScore', 'Середня оцінка']];

function renderTopicsTable(topics) {
  // until a header is clicked: «Все навчання» роздробу — the newest first, elsewhere — the most assigned
  const sort = state.topicSort || { col: hasEngagement() ? 'start' : 'assigned', dir: 'desc' };
  const sign = sort.dir === 'asc' ? 1 : -1;
  // «Все навчання» роздробу: lessons for many / made for one or a few people
  const box = document.getElementById('topics-kind');
  let shown = topics;
  if (hasEngagement()) {
    const kinds = { mass: topics.filter((t) => !t.individual), single: topics.filter((t) => t.individual) };
    const kind = state.topicKind || 'mass';
    shown = kinds[kind];
    box.innerHTML = [['mass', 'Масові', 'Призначено 5 і більше людям у мережі'], ['single', 'Індивідуальні', 'Призначено менш ніж 5 людям у мережі']]
      .map(([k, l, h]) => `<button type="button" class="position-chip ${k === kind ? 'active' : ''}" data-kind="${k}" title="${h}">${l} · ${kinds[k].length}</button>`).join('');
    box.querySelectorAll('[data-kind]').forEach((b) => b.addEventListener('click', () => { state.topicKind = b.dataset.kind; getPageState('topics').page = 0; renderTopicsTable(topics); }));
  } else box.innerHTML = '';
  const rows = [...shown].sort((a, b) => {
    const x = a[sort.col] ?? null; const y = b[sort.col] ?? null;
    if (x === null || y === null) return (x === null) - (y === null); // no value — always last
    const c = typeof x === 'string' ? x.localeCompare(y, 'uk') : x - y;
    return c * sign || b.assigned - a.assigned;
  });
  const date = (v) => (v ? `${v.slice(8, 10)}.${v.slice(5, 7)}.${v.slice(0, 4)}` : '—');
  const table = document.getElementById('topics-table');
  table.innerHTML = `
    <thead><tr>${TOPIC_COLS.map(([k, l]) => `<th class="sortable" data-sort="${k}" title="Сортувати">${l}${k === sort.col ? (sort.dir === 'asc' ? ' ▲' : ' ▼') : SORT_IDLE}</th>`).join('')}</tr></thead>
    <tbody>${pageSlice('topics', rows).map((t) => `
      <tr class="clickable-row${t.topic === state.filters.topic ? ' selected-row' : ''}" data-topic="${escapeHtml(t.topic)}">
        <td>${escapeHtml(t.topic)}</td>
        <td>${date(t.start)}</td>
        <td>${fmtNum(t.assigned)}</td>
        <td>${fmtNum(t.completed)}</td>
        <td>${progressCellHtml(t.completionPct)}</td>
        <td>${t.avgScore !== null ? badgeHtml(t.avgScore) : '<span class="muted">ще немає оцінок</span>'}</td>
      </tr>`).join('') || `<tr><td colspan="${TOPIC_COLS.length}" class="muted">Немає таких занять для обраних фільтрів</td></tr>`}</tbody>
  `;
  const pager = document.getElementById('topics-pagination');
  pager.innerHTML = paginationBarHtml('topics', rows.length);
  wirePagination(pager, 'topics', () => renderTopicsTable(topics));
  table.querySelectorAll('th[data-sort]').forEach((th) => th.addEventListener('click', () => {
    const col = th.dataset.sort;
    state.topicSort = { col, dir: col === sort.col ? (sort.dir === 'desc' ? 'asc' : 'desc') : col === 'topic' ? 'asc' : 'desc' };
    getPageState('topics').page = 0;
    renderTopicsTable(topics);
  }));
  table.querySelectorAll('tr[data-topic]').forEach((tr) => {
    tr.addEventListener('click', async () => {
      state.filters.topic = state.filters.topic === tr.dataset.topic ? '' : tr.dataset.topic;
      renderFiltersBar();
      await refreshSummary(); await refreshDetails();
    });
  });
}

function fmtAepDate(iso) {
  const d = new Date(iso);
  if (isNaN(d)) return '';
  return d.toLocaleDateString('uk-UA', { day: '2-digit', month: '2-digit' });
}

function renderAepTopicsTable() {
  const rows = Object.entries(state.summary.byPosition).map(([topic, b]) => {
    const sessions = b.sessions || [];
    const dates = sessions.map((s) => s.date);
    return {
      topic, slots: b.count, planned: b.assigned, actual: b.completed,
      pct: b.assigned ? (b.completed / b.assigned) * 100 : null,
      dates, lastDate: dates.length ? dates[dates.length - 1] : '',
    };
  });
  // Newest/current trainings first, already-finished topics at the bottom.
  rows.sort((a, b) => (b.lastDate || '').localeCompare(a.lastDate || ''));

  const table = document.getElementById('aep-topics-table');
  table.innerHTML = `
    <thead><tr><th>Тема</th><th>Дата</th><th>Слотів</th><th>План</th><th>Факт</th><th>% від плану</th><th>Статус</th></tr></thead>
    <tbody>${rows.map((r) => `
      <tr>
        <td>${escapeHtml(r.topic)}</td>
        <td>${r.dates.map(fmtAepDate).join(', ')}</td>
        <td>${r.slots}</td>
        <td>${fmtNum(r.planned)}</td>
        <td>${fmtNum(r.actual)}</td>
        <td>${progressCellHtml(r.pct)}</td>
        <td>${r.actual >= r.planned ? '<span class="badge status-good">Досягнуто</span>' : '<span class="badge status-red">Не досягнуто</span>'}</td>
      </tr>`).join('') || `<tr><td colspan="7" class="muted">Немає даних для обраних фільтрів</td></tr>`}</tbody>
  `;
}

/* Real per-attendee attendance, from the "Apple_Certified_-_Attendance"
   sheet bundled in the same training file — cross-referenced by name against
   the champions/reservists roster (uploaded separately, see "AEP — ростер").
   Both are best-effort: name matching between the two source files isn't
   perfect, and the roster/attendance data may not exist yet for old quarters
   uploaded before this feature — the three cards below hide themselves when
   there's nothing to show, rather than showing empty tables. */
async function refreshAepAttendance() {
  const period = resolveSelectedPeriod();
  const tierKpiGrid = document.getElementById('aep-tier-kpi-grid');
  const sessionCard = document.getElementById('aep-attendance-session-card');
  const noShowsCard = document.getElementById('aep-no-shows-card');
  if (!period || !period.year || !period.quarter) {
    tierKpiGrid.hidden = true; sessionCard.hidden = true; noShowsCard.hidden = true;
    return;
  }
  state._aepPeriodParams = { year: period.year, quarter: period.quarter };

  const [tierData, sessionsData] = await Promise.all([
    api(`/api/aep-attendance-summary?${qs(state._aepPeriodParams)}`),
    api(`/api/aep-attendance-sessions?${qs(state._aepPeriodParams)}`),
  ]);

  state._aepTiersData = tierData.tiers || {};
  const hasTierData = Object.keys(state._aepTiersData).length > 0;
  tierKpiGrid.hidden = !hasTierData;
  if (hasTierData) renderAepTierKpis(state._aepTiersData);

  const hasSessions = (sessionsData.sessions || []).length > 0;
  sessionCard.hidden = !hasSessions;
  state._aepSessions = hasSessions ? sessionsData.sessions : [];
  if (hasSessions) renderAepSessionPicker(sessionsData.sessions);

  await refreshAepSessionAndNoShows();
  await refreshAepNameSuggestions();
}

// Attendance names the automatic matcher couldn't resolve to any roster
// entry — scoped across all quarters (not the one currently viewed), since
// a merge decision here should apply everywhere.
async function refreshAepNameSuggestions() {
  const card = document.getElementById('aep-name-suggestions-card');
  if (!card || state.role !== 'admin') return; // merging names is the admins' work
  const [suggData, aliasData, dismissData, dupData, dupDismissData] = await Promise.all([
    api('/api/aep-name-suggestions'),
    api('/api/aep-name-aliases'),
    api('/api/aep-name-dismissals'),
    api('/api/aep-roster-duplicates'),
    api('/api/aep-roster-dup-dismissals'),
  ]);
  const suggestions = suggData.suggestions || [];
  const aliases = aliasData.aliases || [];
  const dismissals = dismissData.dismissals || [];
  const dupPairs = dupData.duplicates || [];
  const dupDismissals = dupDismissData.dismissals || [];
  if (!card.isConnected) return; // the user moved on while it loaded
  card.hidden = suggestions.length === 0 && aliases.length === 0 && dismissals.length === 0
    && dupPairs.length === 0 && dupDismissals.length === 0;
  if (!card.hidden) renderAepNameSuggestions(suggestions, aliases, dismissals, dupPairs, dupDismissals);
}

function renderAepNameSuggestions(suggestions, aliases, dismissals, dupPairs, dupDismissals) {
  const list = document.getElementById('aep-name-suggestions-list');
  const suggHtml = suggestions.length ? suggestions.map((s) => `
    <div class="suggestion-row" style="display:flex; align-items:center; gap:8px; flex-wrap:wrap; padding:8px 0; border-bottom:1px solid var(--color-border);">
      <strong>${escapeHtml(s.name)}</strong>
      <span class="muted">схоже на:</span>
      ${s.candidates.map((c) => `
        <button class="btn btn-secondary btn-sm aep-merge-btn" data-raw="${escapeHtml(s.nameNorm)}" data-target="${c.rosterId}">
          Об'єднати з «${escapeHtml(c.rosterName)}» (${fmtPct(c.similarity)})
        </button>
      `).join('')}
      <button class="btn btn-secondary btn-sm aep-dismiss-btn" data-raw="${escapeHtml(s.nameNorm)}">Не об'єднувати</button>
    </div>
  `).join('') : '<p class="muted">Нових збігів не знайдено.</p>';

  const dupHtml = dupPairs.length ? `
    <div style="margin-top:16px;">
      <p class="field-hint"><strong>Дублікати в самому ростері</strong> — схоже, одна й та сама людина завантажена двічі (одрук чи інший порядок імені/прізвища):</p>
      ${dupPairs.map((p) => `
        <div class="suggestion-row" style="display:flex; align-items:center; gap:8px; flex-wrap:wrap; padding:8px 0; border-bottom:1px solid var(--color-border);">
          <span>${escapeHtml(p.a.name)} <span class="muted">/</span> ${escapeHtml(p.b.name)}</span>
          <button class="btn btn-secondary btn-sm aep-dedupe-btn" data-keep="${p.a.id}" data-remove="${p.b.id}">Залишити «${escapeHtml(p.a.name)}»</button>
          <button class="btn btn-secondary btn-sm aep-dedupe-btn" data-keep="${p.b.id}" data-remove="${p.a.id}">Залишити «${escapeHtml(p.b.name)}»</button>
          <button class="btn btn-secondary btn-sm aep-dup-dismiss-btn"
            data-name-a="${escapeHtml(p.a.name)}" data-norm-a="${escapeHtml(p.a.nameNorm)}"
            data-name-b="${escapeHtml(p.b.name)}" data-norm-b="${escapeHtml(p.b.nameNorm)}">Це різні люди</button>
        </div>
      `).join('')}
    </div>
  ` : '';

  const historyRows = [
    ...aliases.map((a) => ({
      text: `${a.rawName} → ${a.targetName}`,
      btnClass: 'aep-unmerge-btn', btnLabel: 'Скасувати', id: a.id,
    })),
    ...dismissals.map((d) => ({
      text: `${d.rawName} — позначено «не та сама людина»`,
      btnClass: 'aep-undismiss-btn', btnLabel: 'Скасувати', id: d.id,
    })),
    ...dupDismissals.map((d) => ({
      text: `${d.nameA} / ${d.nameB} — позначено «різні люди»`,
      btnClass: 'aep-undup-dismiss-btn', btnLabel: 'Скасувати', id: d.id,
    })),
  ];
  const historyHtml = historyRows.length ? `
    <div style="margin-top:12px;">
      <p class="field-hint">Опрацьовані раніше:</p>
      ${historyRows.map((r) => `
        <div class="suggestion-row" style="display:flex; align-items:center; gap:8px; padding:4px 0;">
          <span class="muted">${escapeHtml(r.text)}</span>
          <button class="btn btn-secondary btn-sm ${r.btnClass}" data-id="${r.id}">${r.btnLabel}</button>
        </div>
      `).join('')}
    </div>
  ` : '';

  list.innerHTML = suggHtml + dupHtml + historyHtml;
  wireAepSuggestionButtons(list);
}

// Every action here removes its own row from the DOM the instant the
// request succeeds (optimistic — don't wait for a full re-fetch/re-render
// round trip, which the tier chart + no-shows table refresh underneath
// makes noticeably slow) and only then kicks off the heavier background
// refresh so the rest of the page (charts, no-shows ranking) catches up.
function wireAepSuggestionButtons(list) {
  const removeRow = (btn) => btn.closest('.suggestion-row')?.remove();

  list.querySelectorAll('.aep-merge-btn').forEach((btn) => {
    btn.onclick = async () => {
      btn.disabled = true;
      try {
        await api('/api/aep-name-alias', {
          method: 'POST',
          body: JSON.stringify({ rawNameNorm: btn.dataset.raw, targetRosterId: Number(btn.dataset.target) }),
        });
        showToast('Об’єднано.');
        removeRow(btn);
        refreshAepAttendance().catch(() => {});
      } catch (e) {
        showToast(e.message, true);
        btn.disabled = false;
      }
    };
  });
  list.querySelectorAll('.aep-dismiss-btn').forEach((btn) => {
    btn.onclick = async () => {
      btn.disabled = true;
      try {
        await api('/api/aep-name-dismiss', {
          method: 'POST',
          body: JSON.stringify({ rawNameNorm: btn.dataset.raw }),
        });
        showToast('Позначено — більше не пропонуватиметься.');
        removeRow(btn);
        refreshAepNameSuggestions().catch(() => {});
      } catch (e) {
        showToast(e.message, true);
        btn.disabled = false;
      }
    };
  });
  list.querySelectorAll('.aep-dedupe-btn').forEach((btn) => {
    btn.onclick = async () => {
      btn.disabled = true;
      try {
        await api('/api/aep-roster-dedupe', {
          method: 'POST',
          body: JSON.stringify({ keepId: Number(btn.dataset.keep), removeId: Number(btn.dataset.remove) }),
        });
        showToast('Дублікат видалено з ростера.');
        removeRow(btn);
        refreshAepAttendance().catch(() => {});
      } catch (e) {
        showToast(e.message, true);
        btn.disabled = false;
      }
    };
  });
  list.querySelectorAll('.aep-dup-dismiss-btn').forEach((btn) => {
    btn.onclick = async () => {
      btn.disabled = true;
      try {
        await api('/api/aep-roster-dup-dismiss', {
          method: 'POST',
          body: JSON.stringify({
            nameA: btn.dataset.nameA, nameNormA: btn.dataset.normA,
            nameB: btn.dataset.nameB, nameNormB: btn.dataset.normB,
          }),
        });
        showToast('Позначено — більше не пропонуватиметься.');
        removeRow(btn);
        refreshAepNameSuggestions().catch(() => {});
      } catch (e) {
        showToast(e.message, true);
        btn.disabled = false;
      }
    };
  });
  list.querySelectorAll('.aep-unmerge-btn').forEach((btn) => {
    btn.onclick = async () => {
      btn.disabled = true;
      try {
        await api(`/api/aep-name-alias/${btn.dataset.id}`, { method: 'DELETE' });
        showToast('Скасовано.');
        removeRow(btn);
        refreshAepAttendance().catch(() => {});
      } catch (e) {
        showToast(e.message, true);
        btn.disabled = false;
      }
    };
  });
  list.querySelectorAll('.aep-undismiss-btn').forEach((btn) => {
    btn.onclick = async () => {
      btn.disabled = true;
      try {
        await api(`/api/aep-name-dismiss/${btn.dataset.id}`, { method: 'DELETE' });
        showToast('Скасовано.');
        removeRow(btn);
        refreshAepNameSuggestions().catch(() => {});
      } catch (e) {
        showToast(e.message, true);
        btn.disabled = false;
      }
    };
  });
  list.querySelectorAll('.aep-undup-dismiss-btn').forEach((btn) => {
    btn.onclick = async () => {
      btn.disabled = true;
      try {
        await api(`/api/aep-roster-dup-dismiss/${btn.dataset.id}`, { method: 'DELETE' });
        showToast('Скасовано.');
        removeRow(btn);
        refreshAepNameSuggestions().catch(() => {});
      } catch (e) {
        showToast(e.message, true);
        btn.disabled = false;
      }
    };
  });
}

// Re-fetches just the tier-filterable pieces (session attendee list + the
// no-shows ranking) — split out from refreshAepAttendance so picking a
// different real tier doesn't have to re-fetch the session list/dropdown.
async function refreshAepSessionAndNoShows() {
  const noShowsCard = document.getElementById('aep-no-shows-card');
  const tierParam = state.aepTierFilter ? { tier: state.aepTierFilter } : {};

  if (state._aepSessions && state._aepSessions.length) {
    const select = document.getElementById('aep-session-select');
    const current = state._aepSessions[Number(select.value)] || state._aepSessions[state._aepSessions.length - 1];
    await refreshAepSessionAttendees(current);
  }

  const noShowsData = await api(`/api/aep-no-shows?${qs({ ...state._aepPeriodParams, ...tierParam })}`);
  const hasNoShows = (noShowsData.people || []).length > 0;
  noShowsCard.hidden = !hasNoShows;
  if (hasNoShows) {
    document.getElementById('aep-no-shows-subtitle').textContent = `(з ${noShowsData.totalSessions} тренінгів кварталу)`;
    renderAepNoShows(noShowsData.people);
  }
}

const AEP_TIER_ORDER = ['Apple чемпіон', 'Резервіст', 'Інші учасники'];

function renderAepTierKpis(tiers) {
  const uniquePeople = (t) => tiers[t]?.uniquePeople || 0;
  const total = Object.values(tiers).reduce((s, b) => s + b.uniquePeople, 0);
  const tiles = [
    { label: 'Учасників всього', value: fmtNum(total), accent: '' },
    { label: 'Чемпіони', value: fmtNum(uniquePeople('Apple чемпіон')), accent: '' },
    { label: 'Резервісти', value: fmtNum(uniquePeople('Резервіст')), accent: '' },
    { label: 'Інші (не програмні)', value: fmtNum(uniquePeople('Інші учасники')), accent: '' },
  ];
  document.getElementById('aep-tier-kpi-grid').innerHTML = tiles.map((tl) => `
    <div class="kpi-tile ${tl.accent ? `accent-${tl.accent}` : ''}">
      <div class="kpi-value">${tl.value}</div>
      <div class="kpi-label">${escapeHtml(tl.label)}</div>
    </div>`).join('');
}

const AEP_STATUS_LABELS = {
  CHECKED_IN: 'Прийшов', REGISTERED: 'Зареєстрований, не прийшов',
  NO_SHOW: 'Не прийшов', CANCELLED: 'Скасував', INVITED: 'Запрошений',
};

function renderAepSessionPicker(sessions) {
  const select = document.getElementById('aep-session-select');
  select.innerHTML = sessions.map((s, i) => `
    <option value="${i}">${escapeHtml(fmtAepDate(s.date))} — ${escapeHtml(s.eventName)} (${s.checkedIn}/${s.total})</option>
  `).join('');
  select.value = String(sessions.length - 1);
  select.onchange = () => {
    const s = state._aepSessions[Number(select.value)];
    refreshAepSessionAttendees(s);
  };
  // Attendee list for the default (most recent) session is fetched by the
  // caller (refreshAepAttendance -> refreshAepSessionAndNoShows), which
  // knows the current tier filter — avoids fetching it twice on first load.
}

async function refreshAepSessionAttendees(session) {
  const tierParam = state.aepTierFilter ? { tier: state.aepTierFilter } : {};
  const data = await api(`/api/aep-attendance-detail?${qs({ eventName: session.eventName, date: session.date, ...tierParam })}`);
  state._aepSessionAttendeesRows = [...data.attendees].sort((a, b) => a.status.localeCompare(b.status) || a.name.localeCompare(b.name, 'uk'));
  resetPageState('aep-session-attendees');
  renderAepSessionAttendeesTable();
}

function renderAepSessionAttendeesTable() {
  const table = document.getElementById('aep-session-attendees-table');
  const rows = state._aepSessionAttendeesRows || [];
  const pageRows = pageSlice('aep-session-attendees', rows);
  table.innerHTML = `
    <thead><tr><th>ПІБ</th><th>Магазин</th><th>Рівень</th><th>Статус</th></tr></thead>
    <tbody>${pageRows.map((a) => `
      <tr>
        <td>${escapeHtml(a.name)}</td>
        <td>${escapeHtml(a.store)}</td>
        <td>${escapeHtml(a.tier)}</td>
        <td>${a.status === 'CHECKED_IN'
          ? `<span class="badge status-good">${escapeHtml(AEP_STATUS_LABELS[a.status] || a.status)}</span>`
          : `<span class="badge status-red">${escapeHtml(AEP_STATUS_LABELS[a.status] || a.status)}</span>`}</td>
      </tr>`).join('') || `<tr><td colspan="4" class="muted">Немає учасників</td></tr>`}</tbody>
  `;
  const pager = document.getElementById('aep-session-attendees-pagination');
  pager.innerHTML = paginationBarHtml('aep-session-attendees', rows.length);
  wirePagination(pager, 'aep-session-attendees', renderAepSessionAttendeesTable);
}

function renderAepNoShows(people) {
  state._aepNoShowsRows = people;
  resetPageState('aep-no-shows');
  renderAepNoShowsTable();
}

// Same underlying state as the "Рівень" filter up top (state.aepTierFilter)
// — just a more discoverable, locally-scoped control right on the table it
// affects, since "Рівень" also drives "Відвідуваність по тренінгу" and its
// "Інші учасники" option doesn't even apply here (no-shows is always
// roster-scoped to champions/reservists). The two stay in sync either way.
function renderAepNoShowsTierSwitch() {
  const el = document.getElementById('aep-no-shows-tier-switch');
  if (!el) return;
  const options = [
    { value: '', label: 'Усі' },
    { value: 'Apple чемпіон', label: 'Apple чемпіони' },
    { value: 'Резервіст', label: 'Резервісти' },
  ];
  el.innerHTML = options.map((o) => `
    <button class="position-chip ${state.aepTierFilter === o.value ? 'active' : ''}" data-tier="${escapeHtml(o.value)}">${escapeHtml(o.label)}</button>
  `).join('');
  el.querySelectorAll('[data-tier]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      state.aepTierFilter = btn.dataset.tier;
      const regionSelect = document.getElementById('f-region');
      if (regionSelect) regionSelect.value = state.aepTierFilter;
      await refreshAepSessionAndNoShows();
    });
  });
}

function renderAepNoShowsTable() {
  renderAepNoShowsTierSwitch();
  const table = document.getElementById('aep-no-shows-table');
  const rows = state._aepNoShowsRows || [];
  const pageRows = pageSlice('aep-no-shows', rows);
  table.innerHTML = `
    <thead><tr><th>ПІБ</th><th>Магазин</th><th>Рівень</th><th>Відвідано тренінгів</th><th>% відвідуваності</th></tr></thead>
    <tbody>${pageRows.map((p) => `
      <tr>
        <td>${escapeHtml(p.name)}</td>
        <td>${escapeHtml(p.store)}</td>
        <td>${escapeHtml(p.tier)}</td>
        <td>${fmtNum(p.checkedIn)} з ${fmtNum(p.total)}</td>
        <td>${progressCellHtml(p.rate)}</td>
      </tr>`).join('') || `<tr><td colspan="5" class="muted">Немає даних</td></tr>`}</tbody>
  `;
  const pager = document.getElementById('aep-no-shows-pagination');
  pager.innerHTML = paginationBarHtml('aep-no-shows', rows.length);
  wirePagination(pager, 'aep-no-shows', renderAepNoShowsTable);
}

function progressCellHtml(value) {
  const bucket = statusBucket(value) || 'none';
  const pct = Math.max(0, Math.min(100, value || 0));
  return `<div class="progress-cell">
    <div class="progress-bar-track"><div class="progress-bar-fill fill-${bucket}" style="width:${pct}%"></div></div>
    <div class="value">${fmtPct(value)}</div>
  </div>`;
}

function badgeHtml(value) {
  const bucket = statusBucket(value) || 'none';
  return `<span class="badge status-${bucket}">${fmtPct(value)}</span>`;
}

/* ===================== employees table ===================== */

const SORT_IDLE = '<span class="arr idle"> ⇅</span>';
// post and store in small print under the name (people tables)
const personCellHtml = (r) => `<div class="p-name">${escapeHtml(r.name)}<div class="p-sub">${escapeHtml([r.position, r.store].filter(Boolean).join(' · '))}</div></div>`;

const EMPLOYEE_COLUMNS = [
  { key: 'name', label: 'ПІБ' },
  { key: 'region', label: 'Регіон' },
  { key: 'assigned', label: 'Призначено' },
  { key: 'completed', label: 'Пройдено' },
  { key: 'progress', label: 'Прогрес' },
  { key: 'score', label: 'Оцінка' },
];

const PROJECT_EMPLOYEE_COLUMNS = [
  { key: 'name', label: 'ПІБ' },
  { key: 'region', label: 'Регіон' },
  { key: 'testsCompletedCount', label: 'Тестів складено' },
  { key: 'testsPercent', label: '% тестів' },
  { key: 'homeworkPercent', label: '% ДЗ' },
];

// With a topic selected (see /api/details?topic=): one row per person for
// that topic — passed or not, its mark, and when.
const TOPIC_EMPLOYEE_COLUMNS = [
  { key: 'name', label: 'ПІБ' },
  { key: 'region', label: 'Регіон' },
  { key: 'completed', label: 'Пройдено' },
  { key: 'score', label: 'Оцінка' },
  { key: 'doneAt', label: 'Дата проходження' },
];

function fmtFeedDate(s) {
  const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}.${m[2]}.${m[1]}` : '';
}

const ATTESTATION_SCORE_ONLY_COLUMNS = [
  { key: 'name', label: 'ПІБ' },
  { key: 'region', label: 'Регіон' },
  { key: 'score', label: 'Оцінка' },
];

function renderEmployeesTable() {
  const table = document.getElementById('employees-table');
  const { rows, total, shown } = state.details;
  const project = isProjectStream();
  const scoreOnly = !project && isProdavetsAttestation();
  const byTopic = !project && !scoreOnly && !!state.filters.topic;
  const columns = (project ? PROJECT_EMPLOYEE_COLUMNS
    : scoreOnly ? ATTESTATION_SCORE_ONLY_COLUMNS
    : byTopic ? TOPIC_EMPLOYEE_COLUMNS : EMPLOYEE_COLUMNS).map(unitCol);
  const pageRows = pageSlice('employees', rows);

  const bodyHtml = byTopic
    ? pageRows.map((r) => personRowHtml(r, personCellHtml(r), `
        <td>${escapeHtml(r.region)}</td>
        <td>${r.completed > 0 ? 'Так' : '<span class="muted">Ні</span>'}</td>
        <td>${r.score !== null && r.score !== undefined ? badgeHtml(r.score) : '<span class="muted">—</span>'}</td>
        <td>${fmtFeedDate(r.doneAt) || '<span class="muted">—</span>'}</td>`, columns.length)).join('')
    : project
    ? pageRows.map((r) => `
      <tr>
        <td>${personCellHtml(r)}</td>
        <td>${escapeHtml(r.region)}</td>
        <td>${fmtNum(r.testsCompletedCount)} з ${fmtNum(r.testsAssignedCount)}</td>
        <td>${progressCellHtml(r.testsPercent)}</td>
        <td>${badgeHtml(r.homeworkPercent)}</td>
      </tr>`).join('')
    : scoreOnly
    ? pageRows.map((r) => `
      <tr>
        <td>${personCellHtml(r)}</td>
        <td>${escapeHtml(r.region)}</td>
        <td>${badgeHtml(r.score)}</td>
      </tr>`).join('')
    : pageRows.map((r) => personRowHtml(r, personCellHtml(r), `
        <td>${escapeHtml(r.region)}</td>
        <td>${r.scoreOnly ? '<span class="muted">—</span>' : fmtNum(r.assigned)}</td>
        <td>${r.scoreOnly ? '<span class="muted">—</span>' : fmtNum(r.completed)}</td>
        <td>${progressCellHtml(r.assigned > 0 && !r.scoreOnly ? r.progress : null)}</td>
        <td>${r.scoreOnly ? (r.progress > 0 ? badgeHtml(r.score) : '<span class="muted">—</span>') : r.assigned > 0 && r.score !== null ? badgeHtml(r.score) : '<span class="muted">—</span>'}</td>`, columns.length)).join('');

  const emptyLabel = 'Немає співробітників для обраних фільтрів';
  table.innerHTML = `
    <thead><tr>${columns.map((c) => `<th data-col="${c.key}" class="${state.sort.col === c.key ? 'sorted' : ''}">${escapeHtml(c.label)}${state.sort.col === c.key ? (state.sort.dir === 'asc' ? ' ▲' : ' ▼') : SORT_IDLE}</th>`).join('')}</tr></thead>
    <tbody>${bodyHtml || `<tr><td colspan="${columns.length}" class="muted">${emptyLabel}</td></tr>`}</tbody>
  `;
  table.querySelectorAll('th[data-col]').forEach((th) => {
    th.addEventListener('click', async () => {
      const col = th.dataset.col;
      if (state.sort.col === col) state.sort.dir = state.sort.dir === 'asc' ? 'desc' : 'asc';
      else { state.sort.col = col; state.sort.dir = 'asc'; }
      await refreshDetails();
    });
  });
  wirePersonRows(table, renderEmployeesTable);

  const note = document.getElementById('employees-note');
  const peopleLabel = project ? 'учасників' : 'співробітників';
  note.textContent = total > shown
    ? `Показано перші ${shown} з ${total} ${peopleLabel} — уточніть фільтри або пошук, щоб звузити список.`
    : `Показано ${shown} з ${total} ${peopleLabel}.`;
  if (rows.some(hasPersonTopics)) note.textContent += ' Натисніть на співробітника, щоб побачити його теми.';

  const pager = document.getElementById('employees-pagination');
  pager.innerHTML = paginationBarHtml('employees', rows.length);
  wirePagination(pager, 'employees', renderEmployeesTable);
}

/* ===================== upload modal ===================== */

function fmtUploadedAt(iso) {
  if (!iso) return null;
  const d = new Date(iso);
  if (isNaN(d)) return null;
  const date = d.toLocaleDateString('uk-UA', { day: '2-digit', month: '2-digit', year: 'numeric' });
  // a full timestamp also gets the time («Востаннє оновлено: 25.11.2026, 15:58»)
  return String(iso).length > 10 ? `${date}, ${d.toLocaleTimeString('uk-UA', { hour: '2-digit', minute: '2-digit' })}` : date;
}

function lastUpdatedFor(streamType, streamKey) {
  if (streamType === 'attestation' && streamKey === ATTESTATION_ALL) {
    // "Усі посади": the most recent update across every position
    const latest = state.streams.filter((x) => x.streamType === 'attestation')
      .map((x) => x.lastUpdated).filter(Boolean).sort().pop();
    return latest ? fmtUploadedAt(latest) : null;
  }
  const s = state.streams.find((x) => x.streamType === streamType && x.streamKey === streamKey);
  return s ? fmtUploadedAt(s.lastUpdated) : null;
}

// a styled file field: the browser's own button speaks the system language
function filePickHtml(id, accept, multiple) {
  return `<label class="file-pick"><input type="file" id="${id}" accept="${accept}"${multiple ? ' multiple' : ''}><span class="btn btn-secondary btn-sm">${multiple ? 'Обрати файли' : 'Обрати файл'}</span><span class="file-pick-name" data-empty="Файл не обрано">Файл не обрано</span></label>`;
}

function openUploadModal() {
  const root = document.getElementById('modal-root');
  const now = new Date();
  const currentQuarter = Math.floor(now.getMonth() / 3) + 1;
  const kc = canEditKc();
  const up = state.uploads || {};
  const latest = (...v) => v.filter(Boolean).sort().pop() || null;
  const when = (iso) => fmtUploadedAt(iso) || 'ще не завантажувалось';
  const XL = '.xls,.xlsx';
  const attDates = state.streams.filter((x) => x.streamType === 'attestation').map((x) => x.lastUpdated);
  const overall = (state.streams.find((x) => x.streamType === 'overall') || {}).lastUpdated;
  // one section = one source of data, one button; opened one at a time
  const section = (id, title, sub, date, body, btn) => `
    <details class="up-sec" name="up-sec" id="sec-${id}">
      <summary><span class="up-sec-t"><b>${title}</b><span>${sub}</span></span><span class="up-sec-d">${when(date)}</span></summary>
      <div class="up-sec-b">${body}
        <div class="up-sec-f"><span class="field-hint" id="${id}-status"></span><button type="button" class="btn btn-primary btn-sm" id="${id}-go">${btn}</button></div>
      </div>
    </details>`;
  const field = (label, control, hint) => `<div class="field-group"><div class="up-label">${label}</div>${control}${hint ? `<div class="field-hint">${hint}</div>` : ''}</div>`;
  const dates = (list) => `<ul class="up-dates">${list.map(([n, d, what]) => `<li><span><b>${n}</b>${what ? ` – ${what}` : ''}</span><span>${when(d)}</span></li>`).join('')}</ul>`;

  root.innerHTML = `
    <div class="modal-backdrop" id="upload-backdrop">
      <div class="modal up-modal">
        <button class="modal-close" id="upload-close" aria-label="Закрити">✕</button>
        <h2>Завантажити дані вручну</h2>
        <p class="modal-subtitle" id="up-sub">Оберіть, що оновлюєте. Дата – останнє завантаження.</p>
        <div id="up-sections">
          ${section('up-lms', 'Звіти за квартал', 'Все навчання, атестація, проєкти', latest(overall, ...attDates), `
            <p class="field-hint up-note">Все навчання й атестація оновлюються з Feed самі. Вручну – якщо Feed недоступний. Новий файл замінює дані за вибраний квартал.</p>
            ${field('Період', `<div class="up-period"><select id="up-quarter" aria-label="Квартал">${[1, 2, 3, 4].map((q) => `<option value="${q}" ${q === currentQuarter ? 'selected' : ''}>${q} квартал</option>`).join('')}</select><input type="number" id="up-year" aria-label="Рік" value="${now.getFullYear()}"></div>`)}
            ${field('Загальний звіт', filePickHtml('up-overall', XL))}
            ${field('Атестація', filePickHtml('up-attestation', XL, true), 'По файлу на посаду, посада визначається сама.')}
            ${field('Проєкт', `<select id="up-project-select" aria-label="Проєкт"><option value="">Без проєкту</option>${state.projects.map((name) => `<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`).join('')}<option value="__new__">+ Новий проєкт</option></select>
              <div id="up-project-files" hidden><input type="text" id="up-project-name-new" aria-label="Назва нового проєкту" placeholder="Назва нового проєкту" hidden>${filePickHtml('up-project', XL, true)}<div class="field-hint">По файлу на посаду. <span id="up-project-last-updated"></span></div></div>`)}`, 'Перевірити файли')}
          ${section('up-aepsec', 'AEP', 'Графік тренінгів, чемпіони й резервісти', state.aepLastUpdated, `
            ${field('Графік тренінгів', filePickHtml('up-aep', '.xls,.xlsx,.ods'), 'Файл «Графік тренінгів Apple» повністю. Квартали визначаються за датами сесій.')}
            ${field('Чемпіони й резервісти', filePickHtml('up-aep-roster', XL), 'Файл «Apple Excellence Program». Замінює весь попередній список.')}`, 'Перевірити файли')}
          ${section('up-reserve', 'Кадровий резерв', `Учасники Leader Hub, історія працівників`, latest(up.lh_participants, up.employee_history, up.company_history, up.kc_lh_participants), `
            ${dates([['Учасники Leader Hub', up.lh_participants, 'замінює лише потоки з файлу'], ...(kc ? [['Учасники Leader Hub КЦ', up.kc_lh_participants, 'замінює лише роки з файлу']] : []), ['Історія працівника', up.employee_history, 'роздріб, замінює повністю'], ['Історія працівника (компанія)', up.company_history, 'замінює повністю']])}
            ${field('Файли', filePickHtml('up-reserve', XL, true), 'Можна обрати кілька одразу, тип файлу визначається сам.')}`, 'Завантажити')}
          ${section('up-team', 'Дані відділу навчання', `Skills HUB, відгуки Leader Hub${kc ? ', Leader Hub КЦ 2024–2025' : ''}`, up.lh_feedback, `
            ${field('Файл data.json', filePickHtml('up-team', '.json,application/json'), 'Замінює лише потоки, які є у файлі.')}`, 'Завантажити')}
          ${kc ? section('up-kcs', 'COMFY START КЦ', 'Групи навчання, стажери, CSAT, BI', up.kc_start_import, `
            ${field('Файл дашборду відділу навчання КЦ', filePickHtml('up-kcs', '.html,.htm,text/html'), 'HTML-файл цілком. Стажери з Feed оновлюються самі.')}`, 'Завантажити') : ''}
          ${kc ? section('up-kcm', 'Навчання керівників КЦ', 'Теми, матеріали, тести, воркшопи', up.kc_managers, `
            ${field('Файл kc-managers.html', filePickHtml('up-kcm', '.html,text/html'), 'Замінює лише роки, які є у файлі.')}`, 'Завантажити') : ''}
        </div>
        <div id="upload-preview"></div>
        <div id="upload-error" class="error-text"></div>
        <div class="modal-actions" id="up-actions" hidden></div>
      </div>
    </div>
  `;
  document.getElementById('upload-close').onclick = closeModal;
  document.getElementById('upload-backdrop').addEventListener('click', (e) => {
    if (e.target.id === 'upload-backdrop') closeModal();
  });
  // browsers without exclusive <details name>
  root.querySelectorAll('.up-sec').forEach((d) => d.addEventListener('toggle', () => {
    if (!d.open) return;
    root.querySelectorAll('.up-sec[open]').forEach((o) => { if (o !== d) o.open = false; });
  }));
  root.querySelectorAll('.file-pick input').forEach((inp) => inp.addEventListener('change', () => {
    const n = inp.parentElement.querySelector('.file-pick-name'), names = [...inp.files].map((f) => f.name);
    n.textContent = names.join(', ') || n.dataset.empty;
    n.title = names.join('\n');
    n.classList.toggle('chosen', !!names.length);
  }));
  document.getElementById('up-project-select').addEventListener('change', (e) => {
    const v = e.target.value;
    document.getElementById('up-project-files').hidden = !v;
    document.getElementById('up-project-name-new').hidden = v !== '__new__';
    updateProjectLastUpdatedHint(v);
  });
  document.getElementById('up-lms-go').onclick = () => handleParseFiles('lms');
  document.getElementById('up-aepsec-go').onclick = () => handleParseFiles('aep');
  document.getElementById('up-reserve-go').onclick = handleReserveUpload;
  // a file with its own button: no period, no preview
  const single = (id, name, load) => {
    const btn = document.getElementById(`${id}-go`), status = document.getElementById(`${id}-status`);
    if (btn) btn.onclick = async () => {
      const file = document.getElementById(id).files[0];
      if (!file) { status.textContent = `Оберіть файл ${name}`; return; }
      btn.disabled = true; status.textContent = 'Завантаження…';
      try { await load(file); } catch (err) { status.textContent = err.message; btn.disabled = false; return; }
      closeModal();
      await loadStreams();
      await refreshAll();
    };
  };
  single('up-team', 'data.json', importTeamJson);
  single('up-kcs', 'дашборду відділу навчання КЦ', async (file) => { showToast((await window.kcStartUpload(file)).text); });
  single('up-kcm', 'kc-managers.html', async (file) => {
    const r = await api('/api/upload-kc-managers', { method: 'POST', body: JSON.stringify(await parseKcManagersFile(file)) });
    state.kcManagers = null;
    showToast(`Завантажено: керівників ${r.people}, результатів ${r.rows}`);
  });
}

/* ---- Кадровий резерв uploads: participants file / BI employee history ---- */

// Excel serial or "YYYY-MM-DD…" text -> "YYYY-MM-DD"
function excelIsoDate(v) {
  if (v === null || v === undefined || v === '') return '';
  if (typeof v === 'number') return new Date(Math.round((v - 25569) * 86400000)).toISOString().slice(0, 10);
  const s = String(v).trim();
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/) || s.match(/^(\d{2})\.(\d{2})\.(\d{4})/);
  if (!m) return '';
  return m[1].length === 4 ? `${m[1]}-${m[2]}-${m[3]}` : `${m[3]}-${m[2]}-${m[1]}`;
}

function sheetRowsByHeader(sheet, required) {
  const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true });
  const hi = rows.findIndex((r) => r && required.every((h) => r.map((c) => String(c ?? '').trim()).includes(h)));
  if (hi < 0) return null;
  const cols = rows[hi].map((c) => String(c ?? '').trim());
  return { idx: (h) => cols.indexOf(h), rows: rows.slice(hi + 1).filter((r) => r && r.length) };
}

// Leader Hub 3.0 file: a header row with «Ім'я учасника» and «Відбір», the
// check-points «КТ 1..3» (dates in brackets) and «Фінальний статус». The stream
// year — from the sheet name / title rows, else the current year.
function findLh3Sheet(wb) {
  const norm = (c) => String(c ?? '').trim().toLowerCase().replace(/[’ʼ`']/g, '');
  for (const name of wb.SheetNames) {
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: true, defval: '' });
    const hi = rows.findIndex((r) => r && r.some((c) => norm(c).startsWith('імя учасника')) && r.some((c) => norm(c).startsWith('відбір')));
    if (hi < 0) continue;
    const head = rows[hi].map(norm);
    const col = (prefix) => head.findIndex((c) => c.startsWith(prefix));
    const raw = rows[hi].map((c) => String(c ?? ''));
    const title = [name, ...rows.slice(0, hi).flat().map((c) => String(c ?? ''))].join(' ');
    const ym = title.match(/20\d\d/);
    const year = ym ? Number(ym[0]) : new Date().getFullYear();
    // «Відбір (01.06)» -> start; «КТ 3 (12-16.10)» -> end
    const dateOf = (i, last) => {
      const m = (raw[i] || '').match(/\((\d{1,2})(?:\s*[-–]\s*(\d{1,2}))?\.(\d{1,2})\)/);
      if (!m) return '';
      const d = last && m[2] ? m[2] : m[1];
      return `${year}-${String(m[3]).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    };
    const c = { reg: col('регіон'), store: col('магазин'), name: col('імя учасника'), sel: col('відбір'),
      kt1: col('кт 1'), kt2: col('кт 2'), kt3: col('кт 3'), fin: col('фінальний статус') };
    const cell = (r, i) => (i >= 0 ? r[i] : '');
    const participants = rows.slice(hi + 1).filter((r) => r && String(cell(r, c.name)).trim()).map((r) => ({
      program: 'LH3', year, name: String(cell(r, c.name)).trim(), region: cell(r, c.reg), store: cell(r, c.store),
      status: String(cell(r, c.fin) || '').replace(/^[—–-]$/, ''),
      stages: { sel: cell(r, c.sel), kt1: cell(r, c.kt1), kt2: cell(r, c.kt2), kt3: cell(r, c.kt3) },
    }));
    const streams = [{ program: 'LH3', year, dateStart: dateOf(c.sel, false), dateEnd: dateOf(c.kt3, true) }];
    return { participants, streams, year };
  }
  return null;
}

// «Leader Hub КЦ» file: the application form (Google Forms) with the selection /
// training columns added — a header row with «…ПІБ…» and «Табельний». Columns
// are found by name, not position (the file is being reworked). The stream
// year: a «Потік» / «Рік» column, else 20xx in the sheet name, else the year of
// «Позначка часу».
function findKcLhSheet(wb) {
  const norm = (c) => String(c ?? '').trim().toLowerCase().replace(/\s+/g, ' ').replace(/[:*]+$/, '').trim();
  for (const name of wb.SheetNames) {
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: true, defval: '' });
    const hi = rows.slice(0, 10).findIndex((r) => r && r.some((c) => norm(c).includes('піб')) && r.some((c) => norm(c).startsWith('табельн')));
    if (hi < 0) continue;
    const head = rows[hi].map(norm);
    const find = (test) => head.findIndex(test);
    const c = {
      name: find((h) => h.includes('піб')), tab: find((h) => h.startsWith('табельн')),
      direction: find((h) => h.includes('напрям')), position: find((h) => h.includes('посад')),
      manager: find((h) => h.startsWith('керівник')),
      category: find((h) => h === 'категорія факт') >= 0 ? find((h) => h === 'категорія факт') : find((h) => h.includes('категорія')),
      quality: find((h) => h.includes('контроль якості')), selection: find((h) => h === 'статус' || h === 'статус відбору' || h === 'відбір'),
      status: find((h) => h.startsWith('статус навчання') || h === 'статус у програмі'),
      comment: find((h) => h === 'коментар'), comment2: find((h) => h === 'коментар 2' || h === 'причина'),
      practical: find((h) => h.startsWith('практичн')), applied: find((h) => h.startsWith('позначка часу')),
      year: find((h) => h === 'потік' || h === 'рік'),
    };
    const cell = (r, i) => (i >= 0 && r[i] !== undefined && r[i] !== null ? r[i] : '');
    const sheetYear = (name.match(/20\d\d/) || [])[0];
    const participants = rows.slice(hi + 1).filter((r) => r && String(cell(r, c.name)).trim()).map((r) => {
      const applied = excelIsoDate(cell(r, c.applied)) || '';
      const yRaw = String(cell(r, c.year) || '').match(/20\d\d/);
      return {
        year: yRaw ? yRaw[0] : sheetYear || applied.slice(0, 4) || '', name: String(cell(r, c.name)).trim(),
        tab: String(cell(r, c.tab)), direction: cell(r, c.direction), position: cell(r, c.position), manager: cell(r, c.manager),
        category: String(cell(r, c.category)), quality: cell(r, c.quality), selection: cell(r, c.selection), status: cell(r, c.status),
        comment: cell(r, c.comment), comment2: cell(r, c.comment2), practical: cell(r, c.practical), appliedAt: applied,
      };
    });
    return { participants };
  }
  return null;
}

// split rows into request bodies under the proxy's size limit (413 otherwise):
// by bytes, not by a fixed number of rows — company rows are much longer
function sizeChunks(rows, maxBytes = 500000) {
  const enc = new TextEncoder();
  const out = []; let cur = []; let bytes = 0;
  rows.forEach((r) => {
    const b = enc.encode(JSON.stringify(r)).length + 1;
    if (cur.length && bytes + b > maxBytes) { out.push(cur); cur = []; bytes = 0; }
    cur.push(r); bytes += b;
  });
  if (cur.length) out.push(cur);
  return out;
}

async function handleReserveUpload() {
  const files = Array.from(document.getElementById('up-reserve').files || []);
  const statusEl = document.getElementById('up-reserve-status');
  const btn = document.getElementById('up-reserve-go');
  if (!files.length) { statusEl.textContent = 'Оберіть файл.'; return; }
  btn.disabled = true;
  try {
    for (const file of files) {
      statusEl.textContent = `Читаю «${file.name}»…`;
      const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
      const history = sheetRowsByHeader(wb.Sheets[wb.SheetNames[0]], ['Таб номер', 'ПІБ', 'Посада', 'Магазин', 'Дата початку', 'Дата кінця']);
      // the whole-company export (office, regions, IT…): a second history
      const company = history ? null : sheetRowsByHeader(wb.Sheets[wb.SheetNames[0]], ['ПІБ', 'Посада', 'Tabn', 'DateFrom', 'DateTo']);
      const partSheet = wb.Sheets['Учасники'] || wb.Sheets[wb.SheetNames[0]];
      const parts = sheetRowsByHeader(partSheet, ['Програма', 'Потік', 'ПІБ', 'Статус']);
      const lh3 = history || parts || company ? null : findLh3Sheet(wb);
      const kcLh = history || parts || company || lh3 ? null : findKcLhSheet(wb);
      if (kcLh) {
        if (!kcLh.participants.length) throw new Error(`«${file.name}»: у файлі Leader Hub КЦ немає учасників.`);
        const resp = await api('/api/upload-kc-lh', { method: 'POST', body: JSON.stringify({ participants: kcLh.participants }) });
        showToast(`Leader Hub КЦ · ${resp.years.join(', ')}: завантажено ${resp.participants} учасників.`);
      } else if (company) {
        const i = company.idx;
        const rows = company.rows.filter((r) => r[i('Tabn')] !== undefined && r[i('Tabn')] !== '' && r[i('ПІБ')]).map((r) => [
          String(r[i('Tabn')]).trim(), r[i('ПІБ')], r[i('Посада')], r[i('Департамент')], r[i('Підрозділ')], r[i('Статус')],
          excelIsoDate(r[i('DateFrom')]), excelIsoDate(r[i('DateTo')]),
        ]);
        const chunks = sizeChunks(rows);
        for (let p = 0; p < chunks.length; p++) {
          statusEl.textContent = `Історія працівника (компанія): ${Math.round((p / chunks.length) * 100)}%…`;
          await api('/api/upload-company-history', { method: 'POST', body: JSON.stringify({ rows: chunks[p], part: p, parts: chunks.length }) });
        }
        showToast(`Історію працівника (компанія) завантажено: ${fmtNum(rows.length)} рядків.`);
      } else if (lh3) {
        if (!lh3.participants.length) throw new Error(`«${file.name}»: у таблиці Leader Hub 3.0 немає учасників.`);
        const resp = await api('/api/upload-lh-participants', { method: 'POST', body: JSON.stringify({ participants: lh3.participants, stores: [], streams: lh3.streams }) });
        showToast(`Leader Hub 3.0 · ${lh3.year}: завантажено ${resp.participants} учасників.`);
      } else if (history) {
        const i = history.idx;
        const rows = history.rows.filter((r) => r[i('Таб номер')] !== undefined && r[i('Таб номер')] !== '').map((r) => [
          String(r[i('Таб номер')]).trim(), r[i('ПІБ')], r[i('Посада')], r[i('Магазин')], r[i('Статус')],
          excelIsoDate(r[i('Дата початку')]), excelIsoDate(r[i('Дата кінця')]),
        ]);
        const chunks = sizeChunks(rows);
        for (let p = 0; p < chunks.length; p++) {
          statusEl.textContent = `Історія працівника: ${Math.round((p / chunks.length) * 100)}%…`;
          await api('/api/upload-employee-history', { method: 'POST', body: JSON.stringify({ rows: chunks[p], part: p, parts: chunks.length }) });
        }
        showToast(`Історію працівника завантажено: ${fmtNum(rows.length)} рядків.`);
      } else if (parts) {
        const i = parts.idx;
        const participants = parts.rows.filter((r) => r[i('ПІБ')]).map((r) => ({
          program: r[i('Програма')], year: r[i('Потік')], tab: r[i('Таб. номер')], name: r[i('ПІБ')],
          region: r[i('Регіон')], store: r[i('Магазин')], position: r[i('Стартова посада')],
          test: r[i('Тест %')], dz: r[i('ДЗ %')], status: r[i('Статус')], passed1: r[i('Пройшов 1 етап')],
        }));
        const st = wb.Sheets['Магазини'] ? sheetRowsByHeader(wb.Sheets['Магазини'], ['Регіон', 'Магазин']) : null;
        const stores = st ? st.rows.map((r) => [r[st.idx('Регіон')], r[st.idx('Магазин')]]) : [];
        // optional sheet «Потоки»: Програма, Потік, Старт, Завершення
        const sp = wb.Sheets['Потоки'] ? sheetRowsByHeader(wb.Sheets['Потоки'], ['Програма', 'Потік']) : null;
        const streams = sp ? sp.rows.filter((r) => r[sp.idx('Потік')]).map((r) => ({
          program: r[sp.idx('Програма')], year: r[sp.idx('Потік')], dateStart: excelIsoDate(r[sp.idx('Старт')]), dateEnd: excelIsoDate(r[sp.idx('Завершення')]),
        })) : [];
        const resp = await api('/api/upload-lh-participants', { method: 'POST', body: JSON.stringify({ participants, stores, streams }) });
        showToast(`Учасників Leader Hub завантажено: ${resp.participants}${resp.stores ? `, магазинів: ${resp.stores}` : ''}.`);
      } else {
        throw new Error(`«${file.name}»: не схожий ні на файл учасників Leader Hub, ні на «Історію працівника».`);
      }
    }
    if (state.reserve) state.reserve.data = null;
    closeModal();
    await loadStreams();
    await refreshAll();
  } catch (e) {
    statusEl.textContent = e.message;
  } finally {
    btn.disabled = false;
  }
}

function updateProjectLastUpdatedHint(value) {
  const hintEl = document.getElementById('up-project-last-updated');
  if (!hintEl) return;
  if (!value || value === '__new__') {
    hintEl.textContent = '';
  } else {
    const d = lastUpdatedFor('project', value);
    hintEl.textContent = d ? `Востаннє оновлено: ${d}` : 'Ще не завантажувалось';
  }
}

function selectedProjectName() {
  const select = document.getElementById('up-project-select');
  if (!select) return '';
  return select.value === '__new__'
    ? document.getElementById('up-project-name-new').value.trim()
    : select.value;
}

function closeModal() {
  document.getElementById('modal-root').innerHTML = '';
}

// kind: only the files of the section whose button was pressed ('lms' | 'aep')
async function handleParseFiles(kind) {
  const lms = kind === 'lms';
  const errorEl = document.getElementById(lms ? 'up-lms-status' : 'up-aepsec-status');
  errorEl.textContent = '';
  const upQuarter = document.getElementById('up-quarter').value;
  const upYear = document.getElementById('up-year').value.trim();
  const label = upQuarter && upYear ? `${upQuarter} квартал ${upYear}` : '';
  const overallFile = lms ? document.getElementById('up-overall').files[0] : null;
  const attFiles = lms ? Array.from(document.getElementById('up-attestation').files || []) : [];
  const projectName = selectedProjectName();
  const projectFiles = lms && document.getElementById('up-project-select').value ? Array.from(document.getElementById('up-project').files || []) : [];
  const aepFile = lms ? null : document.getElementById('up-aep').files[0];
  const aepRosterFile = lms ? null : document.getElementById('up-aep-roster').files[0];

  if (!overallFile && !attFiles.length && !projectFiles.length && !aepFile && !aepRosterFile) { errorEl.textContent = 'Оберіть хоча б один файл.'; return; }
  if ((overallFile || attFiles.length || projectFiles.length) && !label) { errorEl.textContent = 'Вкажіть період.'; return; }
  if (projectFiles.length && !projectName) { errorEl.textContent = 'Вкажіть назву проєкту.'; return; }

  const pending = [];
  try {
    if (overallFile) {
      const rows = await readWorkbookRows(overallFile);
      pending.push({ kind: 'overall', streamKey: 'overall', fileName: overallFile.name, rows });
    }
    for (const file of attFiles) {
      const rows = await readWorkbookRows(file);
      const { canonical, raw } = detectAttestationPositionClient(rows);
      pending.push({ kind: 'attestation', streamKey: canonical, detectedRaw: raw, fileName: file.name, rows, error: canonical ? null : `Не вдалося розпізнати посаду (зустрілось «${raw || '—'}»)` });
    }
    if (projectFiles.length) {
      const fileSummaries = [];
      const allRows = [];
      for (const file of projectFiles) {
        const rows = await readProjectWorkbookRows(file);
        const position = detectProjectPositionClient(rows);
        fileSummaries.push({ fileName: file.name, rowCount: rows.length, position });
        allRows.push(...rows);
      }
      // One project = one merged period (all groups/positions together), so
      // "Посада" works as a normal filter and the unfiltered view is the
      // overall summary across every position — same model as "Все навчання".
      pending.push({ kind: 'project', projectName, fileSummaries, rows: allRows });
    }
    if (aepFile) {
      const { rows, attendance } = await readAepWorkbookRows(aepFile);
      const byQuarter = {};
      rows.forEach((r) => {
        const key = `${r.year} Q${r.quarter}`;
        byQuarter[key] = (byQuarter[key] || 0) + 1;
      });
      const quarterSummaries = Object.entries(byQuarter)
        .map(([key, count]) => ({ key, count }))
        .sort((a, b) => a.key.localeCompare(b.key));
      pending.push({ kind: 'aep', fileName: aepFile.name, rows, attendance, quarterSummaries });
    }
    if (aepRosterFile) {
      const rosterRows = await readAepRosterWorkbookRows(aepRosterFile);
      pending.push({ kind: 'aep-roster', fileName: aepRosterFile.name, rosterRows });
    }
  } catch (e) {
    errorEl.textContent = `Помилка читання файлу: ${e.message}`;
    return;
  }

  state._pendingUpload = { label: lms ? label : '', pending };
  renderUploadPreview();
}

function renderUploadPreview() {
  const { pending } = state._pendingUpload;
  const knownPositions = new Set(state.positionsConfig.filter((p) => !p.needs_classification).map((p) => p.position));
  const allPositions = new Set();
  // AEP rows carry training TOPICS in the "position" slot (reused field), not
  // job positions — they (and the roster file, which has no "position" field
  // at all) must never feed the position-classification flow.
  pending.filter((p) => p.kind !== 'aep' && p.kind !== 'aep-roster').forEach((p) => p.rows.forEach((r) => { if (r.position) allPositions.add(r.position); }));
  const unclassified = [...allPositions].filter((p) => !knownPositions.has(p));
  state._pendingUpload.unclassified = unclassified;

  const filesHtml = pending.map((p) => {
    if (p.kind === 'overall') {
      return `<div class="upload-summary">Загальний звіт «${escapeHtml(p.fileName)}»: ${p.rows.length} рядків.</div>`;
    }
    if (p.kind === 'project') {
      const lines = p.fileSummaries.map((f) => f.position
        ? `«${escapeHtml(f.fileName)}»: посада <b>${escapeHtml(f.position)}</b>, ${f.rowCount} рядків`
        : `«${escapeHtml(f.fileName)}»: <span style="color:var(--color-red)">не вдалося визначити посаду</span>`).join('<br>');
      return `<div class="upload-summary">Проєкт «${escapeHtml(p.projectName)}» — усього ${p.rows.length} рядків:<br>${lines}</div>`;
    }
    if (p.kind === 'aep') {
      if (p.fromQuarterKey === undefined) p.fromQuarterKey = Number(p.quarterSummaries[0]?.key.match(/(\d+) Q(\d)/).slice(1).reverse().join('')) || 0;
      const lines = p.quarterSummaries.map((q) => `${escapeHtml(q.key)}: ${q.count} сесій`).join('<br>');
      // A 0-record result usually means the "Apple_Certified_-_Attendance" sheet
      // wasn't found (e.g. a renamed tab) — flag it instead of saving silently
      // with no attendance data, which is very easy to miss otherwise.
      const attLine = p.attendance.length
        ? `<br>Відвідуваність: ${p.attendance.length} записів учасників.`
        : `<br><span style="color:var(--color-red)">Відвідуваність: 0 записів — лист «Apple_Certified_-_Attendance» не знайдено у файлі чи він порожній. Дані відвідуваності НЕ оновляться.</span>`;
      const quarterOptions = p.quarterSummaries.map((q) => {
        const m = q.key.match(/(\d+) Q(\d)/);
        const key = Number(`${m[1]}${m[2]}`);
        return `<option value="${key}" ${key === p.fromQuarterKey ? 'selected' : ''}>${escapeHtml(q.key)}</option>`;
      }).join('');
      return `<div class="upload-summary">AEP «${escapeHtml(p.fileName)}» — усього ${p.rows.length} сесій, буде оновлено квартали:<br>${lines}${attLine}
        <div class="field-group" style="margin-top:10px;">
          <label>Завантажити починаючи з кварталу</label>
          <select id="aep-from-quarter">${quarterOptions}</select>
          <div class="field-hint" id="aep-cutoff-summary"></div>
        </div>
      </div>`;
    }
    if (p.kind === 'aep-roster') {
      const champions = p.rosterRows.filter((r) => /чемпіон/i.test(r.status) && !/^не /i.test(r.status.trim())).length;
      const reservists = p.rosterRows.filter((r) => /резерв/i.test(r.status)).length;
      return `<div class="upload-summary">Ростер AEP «${escapeHtml(p.fileName)}» — ${p.rosterRows.length} записів (~${champions} чемпіонів, ~${reservists} резервістів). Повністю замінить поточний ростер.</div>`;
    }
    if (p.error) {
      return `<div class="upload-summary error">Файл «${escapeHtml(p.fileName)}»: ${escapeHtml(p.error)}. Цей файл не буде збережено.</div>`;
    }
    return `<div class="upload-summary">Атестація «${escapeHtml(p.fileName)}»: розпізнано посаду <b>${escapeHtml(p.streamKey)}</b>, ${p.rows.length} рядків.</div>`;
  }).join('');

  const classifyHtml = unclassified.length ? `
    <h3 style="margin-top:16px;">Нові посади — потребують класифікації</h3>
    <p class="field-hint">Ці посади ще не класифіковані як «Фронт»/«Бек». Перевірте перед збереженням (типове значення можна змінити пізніше у «Класифікація посад»).</p>
    <div class="classify-list">
      ${unclassified.map((pos) => `
        <div class="classify-row" data-pos="${escapeHtml(pos)}">
          <div class="pos-name">${escapeHtml(pos)}</div>
          <select class="cls-segment">
            <option value="back" selected>Бек</option>
            <option value="front">Фронт</option>
          </select>
          <label class="inline"><input type="checkbox" class="cls-firstline"> Перша лінія</label>
        </div>
      `).join('')}
    </div>
  ` : '';

  const hasSavable = pending.some((p) => !p.error);

  document.getElementById('upload-preview').innerHTML = `
    ${filesHtml}
    ${classifyHtml}
  `;
  const aepPending = pending.find((p) => p.kind === 'aep' && !p.error);
  const aepSelect = document.getElementById('aep-from-quarter');
  if (aepSelect) {
    const updateCutoffSummary = () => {
      const cutoff = Number(aepSelect.value);
      aepPending.fromQuarterKey = cutoff;
      const sessionsKept = aepPending.rows.filter((r) => r.year * 10 + r.quarter >= cutoff).length;
      const attendanceKept = aepPending.attendance.filter((r) => r.year * 10 + r.quarter >= cutoff).length;
      document.getElementById('aep-cutoff-summary').textContent =
        cutoff === Number(`${aepPending.quarterSummaries[0].key.match(/(\d+) Q(\d)/)[1]}${aepPending.quarterSummaries[0].key.match(/(\d+) Q(\d)/)[2]}`)
          ? `Буде завантажено все: ${sessionsKept} сесій, ${attendanceKept} записів відвідуваності.`
          : `Буде завантажено ${sessionsKept} з ${aepPending.rows.length} сесій, ${attendanceKept} з ${aepPending.attendance.length} записів відвідуваності.`;
    };
    aepSelect.addEventListener('change', updateCutoffSummary);
    updateCutoffSummary();
  }
  // the check is a step of its own: the sections come back with «Назад»
  document.getElementById('up-sections').hidden = true;
  const sub = document.getElementById('up-sub'), subText = sub.textContent;
  sub.textContent = 'Перевірте, чи все розпізнано правильно, і збережіть.';
  const actions = document.getElementById('up-actions');
  actions.hidden = false;
  actions.innerHTML = `
    <button class="btn btn-secondary" id="up-back">Назад</button>
    <button class="btn btn-primary" id="up-save" ${hasSavable ? '' : 'disabled'}>Зберегти</button>
  `;
  document.getElementById('up-back').onclick = () => {
    document.getElementById('upload-preview').innerHTML = '';
    document.getElementById('upload-error').textContent = '';
    actions.hidden = true;
    sub.textContent = subText;
    document.getElementById('up-sections').hidden = false;
  };
  document.getElementById('up-save').onclick = handleSaveUpload;
}

async function handleSaveUpload() {
  const btn = document.getElementById('up-save');
  btn.disabled = true;
  btn.innerHTML = '<span class="spinner"></span> Збереження…';
  const errorEl = document.getElementById('upload-error');
  errorEl.textContent = '';

  try {
    const rowsEls = document.querySelectorAll('.classify-row');
    for (const row of rowsEls) {
      const position = row.dataset.pos;
      const segment = row.querySelector('.cls-segment').value;
      const firstLine = row.querySelector('.cls-firstline').checked;
      await api('/api/config/position', { method: 'POST', body: JSON.stringify({ position, segment, firstLine }) });
    }

    const { label, pending } = state._pendingUpload;
    let savedCount = 0;
    let aepQuartersMsg = '';
    for (const p of pending) {
      if (p.error) continue;
      if (p.kind === 'aep') {
        const cutoff = p.fromQuarterKey || 0;
        const rows = p.rows.filter((r) => r.year * 10 + r.quarter >= cutoff);
        const attendance = p.attendance.filter((r) => r.year * 10 + r.quarter >= cutoff);
        const resp = await api('/api/upload-aep', { method: 'POST', body: JSON.stringify({ rows, attendance }) });
        savedCount += resp.quarters.length;
        aepQuartersMsg = ` AEP: ${resp.quarters.map((q) => q.label).join(', ')}.`;
        continue;
      }
      if (p.kind === 'aep-roster') {
        const resp = await api('/api/upload-aep-roster', { method: 'POST', body: JSON.stringify({ rows: p.rosterRows }) });
        savedCount++;
        aepQuartersMsg += ` Ростер: ${resp.champions} чемпіонів, ${resp.reservists} резервістів.`;
        state._aepRosterDuplicates = resp.duplicates || [];
        continue;
      }
      const body = { streamType: p.kind, label, rows: p.rows };
      if (p.kind === 'project') body.projectName = p.projectName;
      await api('/api/upload', { method: 'POST', body: JSON.stringify(body) });
      savedCount++;
    }

    await loadPositionsConfig();
    await loadStreams();
    closeModal();
    showToast(`Збережено: ${savedCount} звіт(ів)${label ? ` за період «${label}».` : '.'}${aepQuartersMsg}`);
    if (state._aepRosterDuplicates && state._aepRosterDuplicates.length) {
      const list = state._aepRosterDuplicates.map((d) => `«${d.a}» / «${d.b}»`).join(', ');
      // Toast already faded/will fade — this is a separate, slower-dismissing
      // notice so a real data issue in the roster file doesn't go unnoticed.
      setTimeout(() => showToast(
        `Схожі записи в ростері (можливо, одна й та сама людина двічі): ${list}. Варто прибрати дублікат у файлі перед наступним завантаженням.`,
        true, 9000,
      ), 4200);
      state._aepRosterDuplicates = null;
    }
    renderPositionSwitch();
    state.selectedPeriodId = null;
    await refreshAll();
  } catch (e) {
    errorEl.textContent = e.message;
    btn.disabled = false;
    btn.textContent = 'Зберегти';
  }
}

/* ===================== Feed sync modal ===================== */

// Pulls attestation / "Все навчання" reports straight from Comfy Feed with the operator's own
// Feed login (see /api/feed-sync). The password goes to our server for that
// one request only — nothing here stores it (no localStorage, no state).
const FEED_ATT_TYPE_LABELS = {
  dir: 'Директори', tv: 'Товарознавці', klad: 'Комірники', kass: 'Касири', sm: 'Сервіс-менеджери', prod: 'Продавці', sellers: 'Продавці',
};

function openFeedSyncModal() {
  const root = document.getElementById('modal-root');
  const now = new Date();
  const currentQuarter = Math.floor(now.getMonth() / 3) + 1;
  const currentYear = now.getFullYear();
  root.innerHTML = `
    <div class="modal-backdrop" id="feed-backdrop">
      <div class="modal" style="max-width:480px;">
        <button class="modal-close" id="feed-close">✕</button>
        <h2>Оновити з Feed</h2>
        <p class="modal-subtitle">Звіти підтягнуться напряму з Feed — ті самі дані, що й «Звіт по заняттях» в Excel. Пароль використовується лише для цього оновлення й ніде не зберігається.</p>
        <form id="feed-form" autocomplete="on">
          <div class="field-group">
            <label for="feed-login">Логін Feed</label>
            <input type="text" id="feed-login" name="username" autocomplete="username" required>
          </div>
          <div class="field-group">
            <label for="feed-password">Пароль Feed</label>
            <input type="password" id="feed-password" name="password" autocomplete="current-password" required>
          </div>
          <div class="field-group">
            <label>Що оновити</label>
            ${isKcTeam() ? '' : `<label style="display:flex; gap:8px; align-items:center; font-weight:normal;"><input type="checkbox" id="feed-r-attestation" checked> Атестація (директори, товарознавці, комірники, касири, СМ)</label>
            <label style="display:flex; gap:8px; align-items:center; font-weight:normal;"><input type="checkbox" id="feed-r-sellers" checked> Атестація продавців («Звіт з АТТ»)</label>
            <label style="display:flex; gap:8px; align-items:center; font-weight:normal;"><input type="checkbox" id="feed-r-overall" checked> Все навчання</label>
            <label style="display:flex; gap:8px; align-items:center; font-weight:normal;"><input type="checkbox" id="feed-r-trainees"> Стажери («Премія за наставництво», 3 місяці кварталу)</label>`}
            ${canEditKc() ? `<label style="display:flex; gap:8px; align-items:center; font-weight:normal;"><input type="checkbox" id="feed-r-kc" checked> КЦ: Все навчання й атестація контакт-центру</label>` : ''}
            <div class="field-hint">${isKcTeam() ? 'Звіти КЦ Feed віддає лише за поточний або попередній квартал.' : `«Все навчання» й продавців Feed віддає лише за поточний або попередній квартал. Все навчання: ${lastUpdatedFor('overall', 'overall') || 'немає даних'}.`}</div>
          </div>
          <div class="field-group">
            <label>Період</label>
            <div style="display:flex; gap:8px;">
              <select id="feed-quarter">
                ${[1, 2, 3, 4].map((q) => `<option value="${q}" ${q === currentQuarter ? 'selected' : ''}>${q} квартал</option>`).join('')}
              </select>
              <input type="number" id="feed-year" value="${currentYear}" style="width:100px;">
            </div>
            <div class="field-hint">Дані за цей квартал ЗАМІНЯТЬ уже завантажені (як і при ручному завантаженні). Атестація — ${ATTESTATION_STREAMS.map((p) => `${escapeHtml(p)}: ${lastUpdatedFor('attestation', p) || 'немає даних'}`).join(' · ')}</div>
          </div>
          <div id="feed-result"></div>
          <div id="feed-error" class="error-text"></div>
          <div class="modal-actions">
            <button type="button" class="btn btn-secondary" id="feed-cancel">Скасувати</button>
            <button type="submit" class="btn btn-primary" id="feed-submit">Оновити</button>
          </div>
        </form>
      </div>
    </div>
  `;
  document.getElementById('feed-close').onclick = closeModal;
  document.getElementById('feed-cancel').onclick = closeModal;
  document.getElementById('feed-backdrop').addEventListener('click', (e) => {
    if (e.target.id === 'feed-backdrop') closeModal();
  });
  document.getElementById('feed-form').addEventListener('submit', (e) => { e.preventDefault(); handleFeedSync(); });
  document.getElementById('feed-login').focus();
  if (myFeedJobId) followFeedJob(myFeedJobId);
  else if (lastFeedResult) renderFeedResult(lastFeedResult, 'Останнє оновлення');
}

function renderFeedResult(resp, title) {
  const resultEl = document.getElementById('feed-result');
  if (!resultEl) return;
  const savedHtml = resp.saved.map((s) => `<li>${escapeHtml(feedReportName(s))} — ${fmtNum(s.rowsCount)} співробітників</li>`).join('');
  const skippedHtml = resp.skipped.map((s) => `<li class="error-text">${escapeHtml(feedReportName(s))}: ${escapeHtml(s.reason)}</li>`).join('');
  const unclassified = [...new Set(resp.saved.flatMap((s) => s.unclassifiedPositions))];
  resultEl.innerHTML = `
    <div class="field-hint" style="margin-bottom:8px;">${escapeHtml(title)} «${escapeHtml(resp.label)}»:</div>
    <ul style="margin:0 0 8px 18px;">${savedHtml}${skippedHtml}</ul>
    ${unclassified.length ? `<div class="field-hint">Нові посади для класифікації: ${unclassified.map(escapeHtml).join(', ')} — перевірте «Класифікацію посад».</div>` : ''}
  `;
}

// Follow a manual job while the window is open; closing the window hands it
// over to the note next to the name (watchFeedAuto), which toasts the result.
async function followFeedJob(jobId) {
  const btn = document.getElementById('feed-submit');
  const errorEl = document.getElementById('feed-error');
  const resultEl = document.getElementById('feed-result');
  btn.disabled = true;
  btn.innerHTML = '<span class="spinner"></span> Оновлюю у фоні…';
  resultEl.innerHTML = '<div class="field-hint">Звіти завантажуються з Feed кілька хвилин. Вікно можна закрити й працювати далі — коли завершиться, з\'явиться повідомлення.</div>';
  document.getElementById('feed-cancel').textContent = 'Закрити';
  feedModalJob = jobId;
  let job;
  try {
    for (;;) {
      await new Promise((r) => setTimeout(r, 3000));
      if (!document.getElementById('feed-form')) return; // closed — the note next to the name takes over
      try { job = await api(`/api/feed-job/${jobId}`); } catch { continue; } // a network blip: keep waiting
      if (job.status !== 'running') break;
    }
  } finally {
    feedModalJob = null;
  }
  setMyFeedJob(null);
  watchFeedAuto(); // the job is over: hide the note, no second reload/toast
  btn.disabled = false;
  if (job.status === 'error' || !job.result || job.result.error) {
    resultEl.innerHTML = '';
    errorEl.textContent = (job.result && job.result.error) || 'Не вдалося оновити з Feed';
    btn.textContent = 'Оновити';
    return;
  }
  lastFeedResult = job.result;
  await reloadAfterFeed();
  if (!document.getElementById('feed-form')) { feedJobToast(job); return; }
  renderFeedResult(job.result, 'Оновлено');
  btn.textContent = 'Оновити ще раз';
  showToast(`Оновлено з Feed: ${job.result.saved.length} звіт(ів) за «${job.result.label}».`);
}

async function handleFeedSync() {
  const btn = document.getElementById('feed-submit');
  const errorEl = document.getElementById('feed-error');
  const resultEl = document.getElementById('feed-result');
  const passwordEl = document.getElementById('feed-password');
  errorEl.textContent = '';
  resultEl.innerHTML = '';
  const login = document.getElementById('feed-login').value.trim();
  const year = document.getElementById('feed-year').value.trim();
  const quarter = document.getElementById('feed-quarter').value;
  if (!login || !passwordEl.value) { errorEl.textContent = 'Вкажіть логін і пароль Feed.'; return; }
  if (!/^\d{4}$/.test(year)) { errorEl.textContent = 'Вкажіть рік.'; return; }
  const reports = [
    document.getElementById('feed-r-attestation')?.checked && 'attestation',
    document.getElementById('feed-r-sellers')?.checked && 'sellers',
    document.getElementById('feed-r-overall')?.checked && 'overall',
    document.getElementById('feed-r-trainees')?.checked && 'trainees',
    document.getElementById('feed-r-kc') && document.getElementById('feed-r-kc').checked && 'kc',
  ].filter(Boolean);
  if (!reports.length) { errorEl.textContent = 'Оберіть, які звіти оновити.'; return; }

  btn.disabled = true;
  btn.innerHTML = '<span class="spinner"></span> Завантаження з Feed…';
  try {
    const start = await api('/api/feed-sync', {
      method: 'POST',
      body: JSON.stringify({ login, password: passwordEl.value, attPeriod: `${year}-${quarter}`, reports }),
    });
    passwordEl.value = '';
    setMyFeedJob(start.jobId);
    watchFeedAuto(true); // the note next to the name, in case the window is closed
  } catch (e) {
    errorEl.textContent = e.message;
    btn.disabled = false;
    btn.textContent = 'Оновити';
    return;
  }
  await followFeedJob(myFeedJobId);
}

/* ===================== trainees ("Стажери") ===================== */

// Internship success from Feed's "Премія за наставництво" (see /api/trainees
// and feed_sync.trainee_success): sellers — met both sales-per-hour norms in
// their main shop; back-office — Feed's verdict on that position's criteria.
// Trainees dismissed during the internship count as not successful (agreed
// 2026-12-22); ones still mid-internship are shown but kept out of the rate.
const TRAINEE_MONTHS = ['Січ', 'Лют', 'Бер', 'Кві', 'Тра', 'Чер', 'Лип', 'Сер', 'Вер', 'Жов', 'Лис', 'Гру'];
const TRAINEE_STATUS = {
  success: { label: 'Успішно', cls: 'success' },
  fail: { label: 'Неуспішно', cls: 'fail' },
  pending: { label: 'Ще стажується', cls: 'pending' },
  dismissed: { label: 'Звільнений під час стажування', cls: 'dismissed' },
};

function traineePeriodOptions(rows) {
  const months = [...new Set(rows.map((r) => r.year * 100 + r.month))].sort((a, b) => b - a);
  const years = [...new Set(months.map((m) => Math.floor(m / 100)))];
  const opts = [];
  years.forEach((y) => {
    const ym = months.filter((m) => Math.floor(m / 100) === y).map((m) => m % 100);
    [4, 3, 2, 1].forEach((q) => {
      if (ym.some((m) => Math.ceil(m / 3) === q)) opts.push({ value: `${y}-Q${q}`, label: `${q} квартал ${y}` });
    });
    ym.forEach((m) => opts.push({ value: `${y}-M${m}`, label: `${TRAINEE_MONTHS[m - 1]} ${y}` }));
  });
  return opts;
}

function traineeInPeriod(r, period) {
  const [y, p] = period.split('-');
  if (r.year !== Number(y)) return false;
  if (p === 'Y') return true; // «Увесь рік»
  const n = Number(p.slice(1));
  if (p[0] === 'Q') return Math.ceil(r.month / 3) === n;
  return r.month === n;
}

// Default: the latest quarter whose every month is already over — an
// in-progress quarter would read low (internships not judged yet).
function defaultTraineePeriod(rows) {
  const now = new Date();
  const curKey = now.getFullYear() * 10 + Math.ceil((now.getMonth() + 1) / 3);
  const quarters = [...new Set(rows.map((r) => r.year * 10 + Math.ceil(r.month / 3)))].sort((a, b) => b - a);
  const done = quarters.find((q) => q <= curKey) ?? quarters[0]; // the current quarter (agreed 2026-12-23)
  return done ? `${Math.floor(done / 10)}-Q${done % 10}` : '';
}

function traineeRate(rows) {
  // dismissed during the internship = not successful (agreed 2026-12-22)
  const judged = rows.filter((r) => ['success', 'fail', 'dismissed'].includes(r.status));
  const ok = judged.filter((r) => r.status === 'success').length;
  return { ok, judged: judged.length, pct: judged.length ? (ok * 100) / judged.length : null };
}

// COMFY START: the tab's and «Огляд»'s headline numbers for a set of trainees
const traineeDays = (a, b) => Math.round((new Date(b) - new Date(a)) / 86400000);
const meanOf = (xs) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null);
function traineeStats(L) {
  const tests = L.map((r) => r.examMark).filter((v) => v != null && v > 0);
  const prog = L.map((r) => r.progress).filter((v) => v != null);
  const sales = L.filter((r) => r.type === 'prod' && r.salesStart && r.dateStart).map((r) => traineeDays(r.dateStart, r.salesStart)).filter((d) => d >= 0);
  const gone = L.filter((r) => r.status === 'dismissed').length;
  return {
    n: L.length, all: traineeRate(L), prod: traineeRate(L.filter((r) => r.type === 'prod')), back: traineeRate(L.filter((r) => r.type !== 'prod')),
    pending: L.filter((r) => r.status === 'pending').length, done: L.filter((r) => r.status === 'success' || r.status === 'fail').length, gone, goneR: L.length ? (gone * 100) / L.length : null,
    test: meanOf(tests), tests: tests.length, prog: meanOf(prog), progN: prog.length, sales: meanOf(sales), salesN: sales.length,
  };
}
const fmtDays = (v) => (v == null ? '—' : `${Math.round(v)} дн.`);

function traineeRateCell(rate) {
  return rate.judged ? `${badgeHtml(rate.pct)} <span class="muted">${rate.ok} з ${rate.judged}</span>` : '<span class="muted">—</span>';
}

async function renderTraineesView() {
  const area = document.getElementById('content-area');
  const tr = state.trainees || (state.trainees = { period: '', region: '', store: '', position: '', status: '', search: '' });
  if (!tr.data || !tr.now) {
    area.innerHTML = '<div class="card"><span class="spinner"></span> Завантаження…</div>';
    const [data, now] = await Promise.all([tr.data || api('/api/trainees'), api('/api/trainees-now')]);
    tr.data = data; tr.now = now;
    if (state.tab !== 'trainees' || isKc()) return; // the user moved on
  }
  // «Стажуються зараз» (static/js/trainees-now.js) | results of finished internships
  const hasNow = tr.now.rows.length > 0, view = hasNow ? tr.view || 'now' : 'results';
  const viewSwitch = hasNow ? `<div class="position-switch" id="tr-view">${[['now', '🌱 Стажуються зараз'], ['results', '📊 Результати стажування']]
    .map(([k, l]) => `<button type="button" class="position-chip ${k === view ? 'active' : ''}" data-view="${k}">${l}</button>`).join('')}</div>` : '';
  const wireView = () => area.querySelectorAll('[data-view]').forEach((b) => { b.onclick = () => { tr.view = b.dataset.view; renderTraineesView(); }; });
  if (view === 'now') {
    area.innerHTML = `${viewSwitch}<div id="tr-now"></div>`;
    renderTraineesNow(document.getElementById('tr-now'), tr.now);
    wireView();
    return;
  }
  // "nodata" (internship over, 0 hours worked in the evaluation period —
  // nothing to judge) is left out of the view entirely
  const rows = tr.data.trainees.filter((r) => r.status !== 'nodata');
  if (!rows.length) {
    area.innerHTML = `
      <div class="empty-state">
        <h2>Ще немає даних</h2>
        <p>Стажери підтягуються з Feed: «Оновити з Feed» → галочка «Стажери».</p>
      </div>`;
    return;
  }
  const years = [...new Set(rows.map((r) => String(r.year)))].sort().reverse();
  const periods = traineePeriodOptions(rows).concat(years.map((y) => ({ value: `${y}-Y`, label: 'Увесь рік' })));
  if (!tr.period || !periods.some((p) => p.value === tr.period)) tr.period = defaultTraineePeriod(rows);
  const year = tr.period.split('-')[0];
  const yearPeriods = [{ value: `${year}-Y`, label: 'Увесь рік' }, ...periods.filter((p) => p.value.startsWith(`${year}-`) && p.value !== `${year}-Y`)
    .map((p) => ({ value: p.value, label: p.label.replace(` ${year}`, '') }))];
  const inPeriod = rows.filter((r) => traineeInPeriod(r, tr.period));
  if (tr.region && !inPeriod.some((r) => r.region === tr.region)) tr.region = ''; // nobody there in this period
  const regions = [...new Set(inPeriod.map((r) => r.region).filter(Boolean))].sort();
  const stores = [...new Set(inPeriod.filter((r) => !tr.region || r.region === tr.region).map((r) => r.store).filter(Boolean))].sort();
  const sel = (id, label, options, value, allLabel) => `
    <div class="filter-field">
      <label>${label}</label>
      <select id="${id}">${allLabel !== null ? `<option value="">${allLabel}</option>` : ''}${options.map((o) => `<option value="${escapeHtml(o.value)}" ${o.value === value ? 'selected' : ''}>${escapeHtml(o.label)}</option>`).join('')}</select>
    </div>`;
  const positionOptions = [
    { value: 'prod', label: 'Продавці' }, { value: 'back', label: 'Бек-посади (усі)' },
    ...['kass', 'klad', 'sm', 'tv'].map((t) => ({ value: t, label: { kass: 'Касир', klad: 'Комірник', sm: 'Сервіс менеджер', tv: 'Товарознавець' }[t] })),
  ];

  const matchPosition = (r) => !tr.position || (tr.position === 'back' ? r.type !== 'prod' : r.type === tr.position);
  const matchPlace = (r) => (!tr.region || r.region === tr.region) && (!tr.store || r.store === tr.store);
  const scoped = inPeriod.filter((r) => matchPlace(r) && matchPosition(r));
  const st = traineeStats(scoped), ok = st.all.ok, fail = st.done - ok;
  // the same filters a period earlier: quarter -> quarter, month -> month, year -> year
  const prevPeriod = (() => {
    const [y, p] = tr.period.split('-'), n = Number(p.slice(1));
    if (p === 'Y') return `${y - 1}-Y`;
    return n > 1 ? `${y}-${p[0]}${n - 1}` : `${y - 1}-${p[0]}${p[0] === 'Q' ? 4 : 12}`;
  })();
  const prev = traineeStats(rows.filter((r) => traineeInPeriod(r, prevPeriod) && matchPlace(r) && matchPosition(r))).all;
  const delta = st.all.pct != null && prev.pct != null ? st.all.pct - prev.pct : null;
  const periodName = (v) => { const [y, p] = v.split('-'), n = Number(p.slice(1)); return p === 'Y' ? `${y} рік` : p[0] === 'Q' ? `${n} квартал ${y}` : `${TRAINEE_MONTHS[n - 1]} ${y}`; };
  const facts = [
    ['Продавці', fmtPct(st.prod.pct)], ['Бек-посади', fmtPct(st.back.pct)], ['Підсумковий тест ППС', st.tests ? `${fmtPct(st.test)} (${fmtNum(st.tests)} тестів)` : '—'],
    ['Прогрес ППС', fmtPct(st.prog)], ['Старт продажів', st.sales == null ? '—' : `на ${Math.round(st.sales)}-й день`],
  ];
  const bar = (n, c) => `<div class="cell"><div class="bar" style="width:${st.n ? (n / st.n) * 80 : 0}%;background:${c}"></div><b>${fmtNum(n)}</b></div>`;
  tr.by = tr.by || 'region';

  area.innerHTML = `${viewSwitch}
    <div class="last-updated-note">Дані з Feed «Премія за наставництво»${tr.data.syncedAt ? `, оновлено: ${fmtUploadedAt(tr.data.syncedAt)}` : ''}</div>
    <div class="filters">
      ${sel('tr-year', 'Рік', years.map((y) => ({ value: y, label: y })), year, null)}
      ${sel('tr-period', 'Період (планове завершення)', yearPeriods, tr.period, null)}
      ${sel('tr-region', 'Регіон', regions.map((r) => ({ value: r, label: r })), tr.region, 'Усі регіони')}
      ${sel('tr-store', 'Магазин', stores.map((r) => ({ value: r, label: r })), tr.store, 'Усі магазини')}
      ${sel('tr-position', 'Посада', positionOptions, tr.position, 'Усі посади')}
      <button class="btn btn-secondary btn-sm filter-reset" id="tr-reset">Скинути</button>
    </div>
    <div class="card st-head" id="tr-head">
      ${st.n ? `<p class="muted st-sub" style="margin:0 0 4px">${hintTitle('Успішність стажування', ['<b>Продавець успішний</b>, якщо в основному магазині виконав обидві норми: товарообіг/год і асс + сервіси/год (норма 2-ї кат. −20%).', '<b>Бек-посади</b> – за критеріями посади у Feed (іспит, помилки, CSI тощо).', 'Звільнені під час стажування – як неуспішні. Хто ще стажується, не враховується.', 'Тут лише стажери з наставником: інших Feed у цей звіт не передає.'])} · ${periodName(tr.period)}</p>
      <div class="st-big"><b class="accent-text-${accentOf(st.all.pct)}">${fmtPct(st.all.pct)}</b><span>${st.all.judged ? `${fmtNum(ok)} з ${fmtNum(st.all.judged)} стажерів успішні` : 'ще ніхто не завершив'}${delta == null ? '' : ` · <span class="${delta >= 0 ? 'delta-up' : 'delta-down'}">${delta >= 0 ? '▲' : '▼'} ${num1(Math.abs(delta))} п.</span> до ${periodName(prevPeriod)}`}</span></div>
      <div class="st-facts">${facts.map(([l, v]) => `<span>${l}: <b>${v}</b></span>`).join('')}</div>` : '<p class="muted">Немає стажерів для обраних фільтрів</p>'}
    </div>
    <div class="grid-2">
      <div class="card"><h3>🧭 Де втрачаємо стажерів</h3>${st.n ? `<div class="st-funnel" id="tr-funnel">
        <span>У програмі</span>${bar(st.n, '#dadada')}
        <span class="loss">звільнились під час стажування: ${fmtNum(st.gone)} (${fmtPct(st.goneR)})${st.pending ? ` · ще стажуються: ${fmtNum(st.pending)}` : ''}</span>
        <span>Завершили</span>${bar(st.done, '#5f6666')}
        <span class="loss">не виконали норму: ${fmtNum(fail)}${st.done ? ` (${fmtPct((fail * 100) / st.done)} тих, хто завершив)` : ''}</span>
        <span>Успішні</span>${bar(ok, STATUS_COLORS.good)}
      </div>` : '<p class="muted">Немає даних</p>'}</div>
      <div class="card"><h3>📈 По місяцях ${year}</h3><div class="chart-wrap"><canvas id="chart-trainees-months" height="220"></canvas></div></div>
    </div>
    <div class="card">
      <div class="table-toolbar"><h3 class="mt-0">📍 Де проблема</h3><div class="position-switch st-by">${[['region', 'Регіони'], ['store', 'Магазини'], ['position', 'Посади'], ['mentor', 'Наставники']].map(([k, l]) => `<button type="button" class="position-chip ${tr.by === k ? 'active' : ''}" data-by="${k}">${l}</button>`).join('')}</div></div>
      <div class="table-scroll"><table class="data-table" id="tr-places"></table></div><div id="tr-places-pages"></div>
      <div class="table-note" id="tr-places-note"></div>
    </div>
    <div class="card">
      <div class="table-toolbar">
        <h3 class="mt-0">🌱 Стажери</h3>
        <div class="filters-inline" style="margin:0;">
          <div class="filter-field"><label for="tr-status">Результат</label><select id="tr-status">
            <option value="">Усі результати</option>
            ${Object.entries(TRAINEE_STATUS).map(([k, v]) => `<option value="${k}" ${k === tr.status ? 'selected' : ''}>${v.label}</option>`).join('')}
          </select></div>
          <div class="filter-field wide"><label for="tr-search">ПІБ або наставник</label><input type="text" class="search-input" id="tr-search" placeholder="Пошук за ПІБ або наставником…" value="${escapeHtml(tr.search)}"></div>
        </div>
      </div>
      <div class="table-scroll"><table class="data-table" id="tr-list"></table></div>
      <div id="tr-list-pages"></div>
    </div>
  `;
  wireView();

  const rerender = async () => {
    ['tr-places', 'tr-list'].forEach(resetPageState); // other filters — from the first page
    const y = window.scrollY;
    await renderTraineesView();
    window.scrollTo(0, y); // a click in a table keeps its place on the screen
  };
  document.getElementById('tr-year').onchange = (e) => {
    const y = e.target.value;
    tr.period = tr.period.endsWith('-Y') ? `${y}-Y` : defaultTraineePeriod(rows.filter((r) => String(r.year) === y));
    tr.store = ''; rerender();
  };
  document.getElementById('tr-period').onchange = (e) => { tr.period = e.target.value; tr.store = ''; rerender(); };
  document.getElementById('tr-region').onchange = (e) => { tr.region = e.target.value; tr.store = ''; rerender(); };
  document.getElementById('tr-store').onchange = (e) => { tr.store = e.target.value; rerender(); };
  document.getElementById('tr-position').onchange = (e) => { tr.position = e.target.value; rerender(); };
  document.getElementById('tr-status').onchange = (e) => { tr.status = e.target.value; resetPageState('tr-list'); renderTraineeList(scoped); };
  document.getElementById('tr-search').addEventListener('input', debounce((e) => { tr.search = e.target.value; resetPageState('tr-list'); renderTraineeList(scoped); }, 250));
  document.getElementById('tr-reset').onclick = () => { Object.assign(tr, { region: '', store: '', position: '', status: '', search: '' }); rerender(); };
  area.querySelectorAll('[data-by]').forEach((b) => { b.onclick = () => { tr.by = b.dataset.by; rerender(); }; });

  // by month chart
  const inYear = rows.filter((r) => String(r.year) === String(year) && matchPlace(r) && matchPosition(r)); // the whole year: one month or quarter alone shows no trend
  const monthKeys = [...new Set(inYear.map((r) => r.year * 100 + r.month))].sort((a, b) => a - b);
  destroyChart('traineesMonths');
  const inMonth = (key) => inYear.filter((r) => r.year * 100 + r.month === key);
  state.charts.traineesMonths = new Chart(document.getElementById('chart-trainees-months'), {
    type: 'bar',
    data: {
      labels: monthKeys.map((k) => TRAINEE_MONTHS[(k % 100) - 1]),
      datasets: [
        { label: 'Успішність', data: monthKeys.map((k) => traineeRate(inMonth(k)).pct), backgroundColor: STATUS_COLORS.good, maxBarThickness: 64, order: 1 },
        { type: 'line', label: 'Звільнились під час стажування', data: monthKeys.map((k) => traineeStats(inMonth(k)).goneR),
          borderColor: STATUS_COLORS.red, backgroundColor: STATUS_COLORS.red, tension: 0.3, pointRadius: 3, order: 0 },
      ],
    },
    options: {
      responsive: true, maintainAspectRatio: false,
      scales: { y: { min: 0, max: 100, ticks: { callback: (v) => `${v}%` } } },
      plugins: {
        legend: { position: 'bottom', labels: { boxWidth: 12, font: { size: 11 } } },
        tooltip: { callbacks: { label: (c) => `${c.dataset.label}: ${fmtPct(c.raw)}` } },
      },
    },
  });

  // one table, four cuts; each ignores its own filter, so the picked row stays among
  // the others for comparison; a click on a row = that filter, again — clears it
  const few = 3; // stores and mentors with fewer judged trainees go last: one person is not a trend
  const small = tr.by === 'store' || tr.by === 'mentor';
  const src = inPeriod.filter((r) => (tr.by === 'region' || ((!tr.region || r.region === tr.region) && (tr.by === 'store' || !tr.store || r.store === tr.store))) && (tr.by === 'position' || matchPosition(r)));
  const groups = {};
  src.forEach((r) => { if (r[tr.by]) (groups[r[tr.by]] = groups[r[tr.by]] || []).push(r); });
  const picked = { region: tr.region, store: tr.store, mentor: tr.search }[tr.by] || '';
  const isOn = (g) => (tr.by === 'position' ? !!tr.position && matchPosition(g.first) : !!picked && g.k === picked);
  const list = Object.entries(groups).map(([k, rs]) => ({ k, first: rs[0], s: traineeStats(rs) }))
    .sort((a, b) => (small ? (b.s.all.judged >= few) - (a.s.all.judged >= few) : 0) || (a.s.all.pct ?? 101) - (b.s.all.pct ?? 101) || b.s.all.judged - a.s.all.judged || a.k.localeCompare(b.k, 'uk'));
  const any = list.some(isOn);
  if (any) getPageState('tr-places').page = Math.floor(list.findIndex(isOn) / PAGE_SIZE); // the page with the picked one
  document.getElementById('tr-places-note').textContent = `Від найгіршої успішності.${small ? ` Де завершили менше ${few} стажерів – у кінці списку.` : ''}`;
  const drawPlaces = () => {
    const shown = pageSlice('tr-places', list), el = document.getElementById('tr-places');
    el.innerHTML = `
      <thead><tr><th>${{ region: 'Регіон', store: 'Магазин', position: 'Посада', mentor: 'Наставник' }[tr.by]}</th><th>Стажерів</th><th>Успішність</th><th>Звільнились</th><th>Тест ППС</th><th>Прогрес ППС</th></tr></thead>
      <tbody>${shown.map((g, i) => { const on = isOn(g); const sub = tr.by === 'store' ? g.first.region : tr.by === 'mentor' ? [g.first.mentorPosition, g.first.store].filter(Boolean).join(' · ') : '';
        return `<tr class="clickable-row${any ? (on ? ' selected-row' : ' faded-row') : ''}" data-i="${i}"><td>${on ? '▶ ' : ''}${escapeHtml(g.k)}${sub ? `<div class="p-sub">${escapeHtml(sub)}</div>` : ''}</td><td>${fmtNum(g.s.n)}</td><td class="st-rate">${traineeRateCell(g.s.all)}</td><td>${g.s.gone ? `${fmtNum(g.s.gone)} <span class="muted">· ${fmtPct(g.s.goneR)}</span>` : '<span class="muted">—</span>'}</td><td>${fmtPct(g.s.test)}</td><td>${fmtPct(g.s.prog)}</td></tr>`; }).join('') || '<tr><td colspan="6" class="muted">Немає стажерів для обраних фільтрів</td></tr>'}</tbody>`;
    el.querySelectorAll('tr[data-i]').forEach((row) => { row.onclick = () => {
      const r = shown[row.dataset.i].first;
      if (tr.by === 'region') { tr.region = tr.region === r.region ? '' : r.region; tr.store = ''; }
      else if (tr.by === 'store') tr.store = tr.store === r.store ? '' : r.store;
      else if (tr.by === 'position') tr.position = tr.position === r.type ? '' : r.type;
      else tr.search = tr.search === r.mentor ? '' : r.mentor; // the list below: this mentor's trainees
      rerender();
    }; });
    const pages = document.getElementById('tr-places-pages');
    pages.innerHTML = paginationBarHtml('tr-places', list.length);
    wirePagination(pages, 'tr-places', drawPlaces);
  };
  drawPlaces();

  renderTraineeList(scoped);
}

function renderTraineeList(scoped) {
  const tr = state.trainees;
  const q = tr.search.trim().toLowerCase();
  const order = { fail: 0, success: 1, pending: 2, dismissed: 3 };
  const rows = scoped
    .filter((r) => !tr.status || r.status === tr.status)
    .filter((r) => !q || (r.name || '').toLowerCase().includes(q) || (r.mentor || '').toLowerCase().includes(q))
    .sort((a, b) => order[a.status] - order[b.status] || (a.region || '').localeCompare(b.region || '', 'uk') || (a.name || '').localeCompare(b.name || '', 'uk'));
  const shown = pageSlice('tr-list', rows);
  document.getElementById('tr-list').innerHTML = `
    <thead><tr><th>ПІБ</th><th>Регіон</th><th>Наставник</th><th>Стажування</th><th>Тест ППС</th><th>Прогрес ППС</th><th>Результат</th><th>Чого не вистачило</th></tr></thead>
    <tbody>${shown.map((r) => `
      <tr>
        <td>${personCellHtml(r)}</td>
        <td>${escapeHtml(r.region)}</td>
        <td>${escapeHtml(r.mentor || '—')}<div class="p-sub">${escapeHtml(r.mentorPosition || '')}</div></td>
        <td>${fmtFeedDate(r.dateStart)} – ${fmtFeedDate(r.dateEndPlan)}</td>
        <td>${r.examMark > 0 ? badgeHtml(r.examMark) : '<span class="muted">—</span>'}</td>
        <td>${r.progress == null ? '<span class="muted">—</span>' : fmtPct(r.progress)}</td>
        <td><span class="status-pill ${TRAINEE_STATUS[r.status].cls}">${TRAINEE_STATUS[r.status].label}</span></td>
        <td>${r.reasons.map((x) => escapeHtml(x.replace(/(\d)\.(\d+%)/g, '$1,$2'))).join('<br>') || '<span class="muted">—</span>'}</td>
      </tr>`).join('') || '<tr><td colspan="8" class="muted">Немає стажерів для обраних фільтрів</td></tr>'}</tbody>`;
  const pages = document.getElementById('tr-list-pages');
  pages.innerHTML = paginationBarHtml('tr-list', rows.length);
  wirePagination(pages, 'tr-list', () => renderTraineeList(scoped));
}

/* ===================== Кадровий резерв (Leader Hub) ===================== */

// The tab itself lives in static/js/reserve.js (LeaderHub.mount — tabs
// Кадровий резерв / Leader Hub 1.0 / 2.0, built on the team's prototype);
// here: loading /api/reserve and the editing actions it calls back into.
const LH_PROGRAMS = { LH1: 'LH 1.0', LH2: 'LH 2.0', TZ: 'LH БЕК', LH3: 'LH 3.0' };

// the training team's data.json: only what the dashboard shows leaves the
// browser (the file holds more personal data than that)
async function importTeamJson(file) {
  let d;
  try { d = JSON.parse(await file.text()); } catch { throw new Error(`«${file.name}» – не файл data.json`); }
  const of = (a, progs) => (Array.isArray(a) ? a : []).filter((x) => x && progs.includes(x.prog));
  const skills = ((d.skills || {}).rows || []).map(({ y, name, tab, reg, store, pos, seg, t, dz, status }) => ({ y, name, tab, reg, store, pos, seg, t, dz, status }));
  let kc = null; // past streams of Leader Hub КЦ: only for those who edit the КЦ
  if (d.kc && canEditKc()) {
    const P = d.kc.people || {};
    kc = { start: d.kc.start, finish: d.kc.finish, apps: (d.kc.apps || []).map(({ y, dep }) => ({ y, dep })),
      parts: (d.kc.parts || []).map((x) => ({ year: x.year, name: (P[x.pid] || {}).name, tabs: (P[x.pid] || {}).tabs, napr: x.napr, pos_in: x.pos_in, dep: x.dep, status: x.status, test: x.test, dzp: x.dzp, note: x.note })) };
  }
  const r = await api('/api/upload-lh-feedback', { method: 'POST', body: JSON.stringify({ lhapps: of(d.lhapps, ['LH1', 'LH2']), csat: of(d.csat, ['LH1', 'LH2', 'SK', ...(kc ? ['KC'] : [])]), skills, kc }) });
  if (state.reserve) state.reserve.data = null;
  state.skills = null;
  showToast(`Завантажено: заявок ${r.apps}, анкет ${r.csat}, учасників Skills HUB ${r.skills}${r.kc ? `, учасників Leader Hub КЦ ${r.kc}` : ''}`);
}

// «Skills HUB» (FEED +): the view itself — reserve.js, LeaderHub.skills
async function renderSkillsView() {
  const area = document.getElementById('content-area');
  if (!state.skills) {
    area.innerHTML = '<div class="card"><span class="spinner"></span> Завантаження…</div>';
    state.skills = await api('/api/skills');
  }
  const up = state.skills.uploadedAt;
  area.innerHTML = `<div class="last-updated-note">${up ? `Дані відділу навчання: ${fmtUploadedAt(up)}` : ''}</div><div id="skills-root"></div>`;
  LeaderHub.skills(document.getElementById('skills-root'), state.skills);
}

async function renderReserveView() {
  const area = document.getElementById('content-area');
  const rs = state.reserve || (state.reserve = { data: null });
  if (!rs.data) {
    area.innerHTML = '<div class="card"><span class="spinner"></span> Завантаження…</div>';
    rs.data = await api('/api/reserve');
  }
  const { uploads } = rs.data;
  if (!uploads.lh_participants && !rs.data.streams.length) {
    area.innerHTML = `
      <div class="empty-state">
        <h2>Ще немає даних</h2>
        <p>«Завантажити дані вручну» → «Кадровий резерв»: файл учасників Leader Hub і «Історія працівника» з BI.</p>
      </div>`;
    return;
  }
  const note = () => {
    const ups = rs.data.uploads;
    // the latest of the two sources (participants file, «Історія працівника»); details on hover
    const latest = ['lh_participants', 'employee_history'].map((k) => ups[k] && ups[k].uploadedAt).filter(Boolean).sort().pop();
    const up = (k) => (ups[k] ? `${fmtNum(ups[k].rows)} · ${fmtUploadedAt(ups[k].uploadedAt)}` : 'не завантажено');
    const title = `Учасники: ${up('lh_participants')}\nІсторія працівника (BI): ${up('employee_history')}\nІсторія працівника (компанія): ${up('company_history')}`;
    const unmatched = Object.values(rs.data.people).filter((p) => !p.matchedBy).length;
    return `<span title="${escapeHtml(title)}">${latest ? `Востаннє оновлено: ${fmtUploadedAt(latest)}` : 'Дані ще не завантажено'}</span>${unmatched && state.role === 'admin' ? ` · <span class="error-text">не знайдено в історії: ${unmatched}</span>` : ''}`;
  };
  area.innerHTML = `<div class="last-updated-note" id="lh-note">${note()}</div><div id="lh-mount"></div>`;
  // after an edit: fetch fresh numbers and re-render in place (no spinner,
  // same tab / filters / scroll)
  const reload = async () => {
    rs.data = await api('/api/reserve');
    const n = document.getElementById('lh-note');
    if (n) n.innerHTML = note();
    LeaderHub.update(rs.data);
  };
  LeaderHub.mount(document.getElementById('lh-mount'), rs.data, {
    readOnly: state.role !== 'admin', // HR: only the potentials can be changed
    viewOnly: isKcTeam(), // the КЦ team: nothing
    canEditRegion: (reg) => !isKcTeam() && isMyRegion(reg), // HR: potentials of its own regions only
    userKey: (state.user && state.user.login) || 'admin', // per-viewer «seen» marks
    settings: (prog) => openLhSettingsModal(prog, reload),
    newStream: (prog) => openNewStreamModal(prog),
    addParticipant: (prog, year) => openAddParticipantModal(prog, year),
    deleteStream: async (prog, year) => {
      try { await api(`/api/lh-streams/${prog}/${year}`, { method: 'DELETE' }); await reload(); } catch (err) { showToast(err.message, true); }
    },
    setStatus: async (part, status) => {
      try { await api(`/api/lh-participants/${part.id}`, { method: 'PATCH', body: JSON.stringify({ status }) }); showToast('Статус змінено'); await reload(); } catch (err) { showToast(err.message, true); }
    },
    setReserveStatus: async (entry, status, note) => {
      try {
        await api('/api/reserve-status', { method: 'PUT', body: JSON.stringify({ pid: entry.pid, program: entry.prog, status, note }) });
        showToast(status ? 'Статус резерву збережено' : 'Повернуто автостатус');
        await reload();
      } catch (err) { showToast(err.message, true); }
    },
    setAdminNote: async (part, note) => {
      try {
        await api('/api/admin-note', { method: 'PUT', body: JSON.stringify({ pid: part.pid, program: part.prog, year: part.year, note }) });
        showToast(note ? 'Коментар збережено' : 'Коментар видалено');
        await reload();
      } catch (err) { showToast(err.message, true); }
    },
    setReserveNote: async (entry, note) => {
      try {
        await api('/api/reserve-note', { method: 'PUT', body: JSON.stringify({ pid: entry.pid, program: entry.prog, note }) });
        showToast(note ? 'Коментар збережено' : 'Коментар видалено');
        await reload();
      } catch (err) { showToast(err.message, true); }
    },
    addPotential: (prog) => openAddPotentialModal(prog, reload),
    removeParticipant: async (part, name) => {
      if (!confirm(`Прибрати ${name} з потоку ${LH_PROGRAMS[part.prog]} · ${part.year}?`)) return;
      try { await api(`/api/lh-participants/${part.id}`, { method: 'DELETE' }); await reload(); } catch (err) { showToast(err.message, true); }
    },
  });
}

// ⚙️ Налаштування Leader Hub: pick the project (LH 1.0 / 2.0), then its
// streams — dates, participants (add / remove), new stream, delete empty
function openLhSettingsModal(program, reload, sel = {}) {
  const st = { program: sel.program || program || 'LH1', year: sel.year || null, q: '', changed: !!sel.changed };
  const root = document.getElementById('modal-root');
  const refresh = async () => { state.reserve.data = await api('/api/reserve'); st.changed = true; draw(); };
  const done = async () => { closeModal(); if (st.changed) await reload(); };
  const reopen = (changed) => openLhSettingsModal(program, reload, { program: st.program, year: st.year, changed: st.changed || changed });
  function draw() {
    const data = state.reserve.data;
    const parts = data.parts.filter((x) => x.prog === st.program);
    const count = {};
    parts.forEach((x) => { count[x.year] = (count[x.year] || 0) + 1; });
    const streams = data.streams.filter((s) => s.program === st.program).sort((a, b) => b.year - a.year);
    if (st.year && !streams.some((s) => s.year === st.year)) st.year = null;
    if (!st.year && streams.length) st.year = streams[0].year;
    const people = parts.filter((x) => x.year === st.year)
      .map((x) => Object.assign({}, x, { name: (data.people[x.pid] || {}).name || '', tab: (data.people[x.pid] || {}).tab || '' }))
      .filter((x) => !st.q || x.name.toLowerCase().includes(st.q.toLowerCase()) || x.tab === st.q)
      .sort((a, b) => a.name.localeCompare(b.name, 'uk'));
    const progBtn = (p, label) => `<button class="tab-btn ${st.program === p ? 'active' : ''}" data-prog="${p}">${label}</button>`;
    root.innerHTML = `
      <div class="modal-backdrop" id="ls-backdrop"><div class="modal" style="max-width:900px;">
        <button class="modal-close" id="ls-close">✕</button>
        <h2>⚙️ Налаштування Leader Hub</h2>
        <div class="field-group"><label>1. Проєкт</label>
          <div class="tabs small" id="ls-prog">${progBtn('LH1', 'Leader Hub 1.0 · резерв на Заступника')}${progBtn('LH2', 'Leader Hub 2.0 · резерв на Директора')}${progBtn('TZ', 'Leader Hub БЕК · резерв на Товарознавця')}${progBtn('LH3', 'Leader Hub 3.0 · на Регіонального керівника')}</div></div>
        <div class="field-group"><label>2. Потоки й період проведення</label>
          <p class="modal-subtitle" style="margin:0 0 8px;">Від дати старту рахуються призначення й «Швидкість виходу на посаду». Оберіть потік, щоб керувати учасниками.</p>
          <div class="table-scroll"><table class="data-table">
            <thead><tr><th>Потік</th><th>Старт</th><th>Завершення</th><th class="num">Учасників</th><th></th></tr></thead>
            <tbody>${streams.map((s) => `
              <tr data-year="${s.year}" class="row-clickable ${s.year === st.year ? 'ls-active' : ''}">
                <td><b>${s.year}</b></td>
                <td><input type="date" class="ls-start" value="${s.date_start || ''}"></td>
                <td><input type="date" class="ls-end" value="${s.date_end || ''}"></td>
                <td class="num">${count[s.year] || 0}</td>
                <td style="white-space:nowrap; text-align:right;">${s.year === st.year ? '<span class="muted">обрано ▾</span>' : '<button class="btn btn-secondary btn-sm ls-pick">Учасники</button>'}
                  ${count[s.year] ? '' : '<button class="btn btn-secondary btn-sm ls-del">Видалити</button>'}</td></tr>`).join('')
              || '<tr><td colspan="5" class="muted">Потоків ще немає</td></tr>'}</tbody>
          </table></div>
          <button class="btn btn-secondary btn-sm" id="ls-new" style="margin-top:8px;">+ Новий потік ${LH_PROGRAMS[st.program]}</button>
        </div>
        ${st.year ? `
        <div class="field-group"><label>3. Учасники потоку ${LH_PROGRAMS[st.program]} · ${st.year} — ${count[st.year] || 0}</label>
          <div style="display:flex; gap:10px; align-items:center; margin-bottom:8px;">
            <input type="search" class="search-input" id="ls-q" placeholder="ПІБ або таб. номер" value="${escapeHtml(st.q)}" style="flex:1;">
            <button class="btn btn-primary btn-sm" id="ls-add">+ Додати учасників</button></div>
          <div class="table-scroll" style="max-height:320px;"><table class="data-table">
            <thead><tr><th>ПІБ</th><th>Таб. №</th><th>Стартова посада</th><th>Магазин</th><th>Статус</th><th></th></tr></thead>
            <tbody>${people.map((x) => `<tr data-id="${x.id}" data-name="${escapeHtml(x.name)}">
              <td>${escapeHtml(x.name)}</td><td>${escapeHtml(x.tab || '—')}</td><td>${escapeHtml(x.pos_in || '')}</td>
              <td>${escapeHtml(x.store || '')}</td><td>${escapeHtml(x.status)}</td>
              <td><button class="btn btn-secondary btn-sm ls-rm" title="Прибрати з потоку">✕</button></td></tr>`).join('')
              || `<tr><td colspan="6" class="muted">${st.q ? 'Нікого не знайдено' : 'Учасників ще немає — «+ Додати учасників»'}</td></tr>`}</tbody>
          </table></div>
        </div>` : ''}
        <div id="ls-error" class="error-text"></div>
        <div class="modal-actions"><button class="btn btn-secondary" id="ls-done">Готово</button></div>
      </div></div>`;
    const $id = (id) => document.getElementById(id);
    const err = (e) => { $id('ls-error').textContent = e.message; };
    $id('ls-close').onclick = done;
    $id('ls-done').onclick = done;
    root.querySelectorAll('#ls-prog .tab-btn').forEach((b) => b.addEventListener('click', () => { st.program = b.dataset.prog; st.year = null; st.q = ''; draw(); }));
    $id('ls-new').onclick = () => openNewStreamModal(st.program);
    root.querySelectorAll('tbody tr[data-year]').forEach((tr) => {
      const year = Number(tr.dataset.year);
      const save = async () => {
        try {
          await api('/api/lh-streams', { method: 'POST', body: JSON.stringify({ program: st.program, year, dateStart: tr.querySelector('.ls-start').value, dateEnd: tr.querySelector('.ls-end').value }) });
          showToast(`Дати потоку ${LH_PROGRAMS[st.program]} · ${year} збережено`);
          const keep = $id('ls-q') ? $id('ls-q').value : '';
          st.q = keep; await refresh();
        } catch (e) { err(e); }
      };
      tr.querySelector('.ls-start').addEventListener('change', save);
      tr.querySelector('.ls-end').addEventListener('change', save);
      tr.querySelectorAll('input').forEach((i) => i.addEventListener('click', (e) => e.stopPropagation()));
      tr.addEventListener('click', (e) => { if (e.target.closest('.ls-del')) return; st.year = year; st.q = ''; draw(); });
      const del = tr.querySelector('.ls-del');
      if (del) del.onclick = async (e) => {
        e.stopPropagation();
        if (!confirm(`Видалити порожній потік ${LH_PROGRAMS[st.program]} · ${year}?`)) return;
        try { await api(`/api/lh-streams/${st.program}/${year}`, { method: 'DELETE' }); showToast('Потік видалено'); await refresh(); } catch (e2) { err(e2); }
      };
    });
    if (!st.year) return;
    const q = $id('ls-q');
    q.addEventListener('input', debounce(() => { st.q = q.value.trim(); draw(); const n = $id('ls-q'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); }, 250));
    $id('ls-add').onclick = () => openAddParticipantModal(st.program, st.year, reopen);
    root.querySelectorAll('.ls-rm').forEach((b) => b.addEventListener('click', async () => {
      const tr = b.closest('tr');
      if (!confirm(`Прибрати ${tr.dataset.name} з потоку ${LH_PROGRAMS[st.program]} · ${st.year}?`)) return;
      try { await api(`/api/lh-participants/${tr.dataset.id}`, { method: 'DELETE' }); showToast('Прибрано з потоку'); await refresh(); } catch (e) { err(e); }
    }));
  }
  draw();
}

function openNewStreamModal(program = 'LH1') {
  const root = document.getElementById('modal-root');
  root.innerHTML = `
    <div class="modal-backdrop" id="ns-backdrop"><div class="modal" style="max-width:720px;">
      <button class="modal-close" id="ns-close">✕</button>
      <h2>Новий потік Leader Hub</h2>
      <div style="display:flex; gap:16px; flex-wrap:wrap;">
        <div class="field-group"><label>Програма</label>
          <select id="ns-program"><option value="LH2" ${program === 'LH2' ? 'selected' : ''}>LH 2.0 — резерв на директора</option><option value="LH1" ${program === 'LH1' ? 'selected' : ''}>LH 1.0 — резерв на заступника</option><option value="TZ" ${program === 'TZ' ? 'selected' : ''}>LH БЕК — резерв на товарознавця</option></select></div>
        <div class="field-group"><label>Рік потоку</label><input type="number" id="ns-year" value="${new Date().getFullYear()}" style="width:110px;"></div>
        <div class="field-group"><label>Дати (необов'язково)</label>
          <div style="display:flex; gap:8px;"><input type="date" id="ns-start"><input type="date" id="ns-end"></div></div>
      </div>
      <div class="field-group"><label>Учасники <span class="muted" id="ns-count"></span></label>
        <div id="ns-selected" class="ns-selected"></div>
        <div class="tabs small" role="group" id="ns-mode" style="margin-bottom:8px;">
          <button type="button" class="tab-btn active" data-m="search" aria-pressed="true">🔍 Пошук</button>
          <button type="button" class="tab-btn" data-m="pot" aria-pressed="false">🌱 Додати з потенційних <span id="ns-pot-n"></span></button>
        </div>
        <input type="text" class="search-input" id="ns-q" placeholder="Пошук в «Історії працівника»: прізвище або таб. номер…" style="width:100%;">
        <div id="ns-pot-tools" class="pp-find" hidden><div class="filter-field"><label for="ns-pot-reg">Регіон</label><select id="ns-pot-reg"></select></div><button type="button" class="btn btn-secondary btn-sm" id="ns-pot-all">Обрати всіх у списку</button></div>
        <div class="table-scroll" style="margin-top:10px; max-height:300px;"><table class="data-table" id="ns-results"></table></div>
      </div>
      <div id="ns-error" class="error-text"></div>
      <div class="modal-actions"><button class="btn btn-secondary" id="ns-cancel">Скасувати</button><button class="btn btn-primary" id="ns-save">Створити</button></div>
    </div></div>`;
  const $id = (id) => document.getElementById(id);
  const picked = new Map(); // tab -> employee
  let found = [], mode = 'search', searched = [];
  // «Додати з потенційних»: people marked as potentials toward this programme
  const potList = () => LeaderHub.potentials($id('ns-program').value);
  const showPot = () => {
    const all = potList(), reg = $id('ns-pot-reg').value;
    found = reg ? all.filter((e) => e.region === reg) : all;
    renderFound();
  };
  const fillPotRegions = () => {
    const all = potList(), cur = $id('ns-pot-reg').value;
    $id('ns-pot-n').textContent = `· ${all.length}`;
    const regs = [...new Set(all.map((e) => e.region).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'uk'));
    $id('ns-pot-reg').innerHTML = `<option value="">Усі регіони · ${all.length}</option>` + regs.map((r) => `<option value="${escapeHtml(r)}" ${r === cur ? 'selected' : ''}>${escapeHtml(r)} · ${all.filter((e) => e.region === r).length}</option>`).join('');
  };
  const setMode = (m) => {
    mode = m;
    $id('ns-mode').querySelectorAll('.tab-btn').forEach((b) => { const on = b.dataset.m === m; b.classList.toggle('active', on); b.setAttribute('aria-pressed', String(on)); });
    $id('ns-q').hidden = m !== 'search';
    $id('ns-pot-tools').hidden = m !== 'pot';
    if (m === 'pot') { fillPotRegions(); showPot(); } else { found = searched; renderFound(); }
  };
  const empLine = (e) => `${escapeHtml(e.position)}<div class="muted">${escapeHtml(e.store || '')}${e.region ? ` · ${escapeHtml(e.region)}` : ''}</div>`;
  const renderPicked = () => {
    $id('ns-count').textContent = picked.size ? `· обрано ${picked.size}` : '';
    $id('ns-save').textContent = picked.size ? `Створити потік і додати ${picked.size}` : 'Створити';
    $id('ns-selected').innerHTML = [...picked.values()].map((e) => `
      <span class="ns-chip">${escapeHtml(e.name)} <span class="muted">${escapeHtml(e.position)}</span>
      <button type="button" class="ns-chip-x" data-tab="${escapeHtml(e.tab)}" title="Прибрати">✕</button></span>`).join('');
    $id('ns-selected').querySelectorAll('.ns-chip-x').forEach((b) => b.addEventListener('click', () => { picked.delete(b.dataset.tab); renderPicked(); renderFound(); }));
  };
  const renderFound = () => {
    const q = $id('ns-q').value.trim();
    const t = $id('ns-results');
    t.innerHTML = found.map((e) => {
      const on = picked.has(e.tab);
      return `<tr><td>${escapeHtml(e.name)}<div class="muted">таб. ${escapeHtml(e.tab)}</div></td>
        <td>${empLine(e)}</td>
        <td>${e.why ? `<span class="muted">${escapeHtml(e.why)}</span>` : e.working ? '' : '<span class="muted">не працює</span>'}</td>
        <td><button class="btn ${on ? 'btn-primary' : 'btn-secondary'} btn-sm ns-pick" data-tab="${escapeHtml(e.tab)}">${on ? 'Обрано ✓' : 'Обрати'}</button></td></tr>`;
    }).join('') || (mode === 'pot' ? '<tr><td class="muted">Потенційних на цю програму немає</td></tr>' : q.length >= 2 ? '<tr><td class="muted">Нікого не знайдено</td></tr>' : '');
    t.querySelectorAll('.ns-pick').forEach((b) => b.addEventListener('click', () => {
      const e = found.find((x) => x.tab === b.dataset.tab);
      if (picked.has(e.tab)) picked.delete(e.tab); else picked.set(e.tab, e);
      renderPicked(); renderFound();
    }));
  };
  $id('ns-close').onclick = closeModal;
  $id('ns-cancel').onclick = closeModal;
  $id('ns-q').addEventListener('input', debounce(async () => {
    const q = $id('ns-q').value.trim();
    searched = q.length >= 2 ? (await api(`/api/employees/search?${qs({ q })}`)).employees : [];
    if (mode === 'search') { found = searched; renderFound(); }
  }, 300));
  $id('ns-mode').addEventListener('click', (ev) => { const b = ev.target.closest('.tab-btn'); if (b) setMode(b.dataset.m); });
  $id('ns-pot-reg').addEventListener('change', showPot);
  $id('ns-pot-all').addEventListener('click', () => { found.forEach((e) => picked.set(e.tab, e)); renderPicked(); renderFound(); });
  $id('ns-program').addEventListener('change', () => { if (mode === 'pot') { fillPotRegions(); showPot(); } else fillPotRegions(); });
  fillPotRegions();
  renderPicked();
  $id('ns-save').onclick = async () => {
    const program = $id('ns-program').value;
    const year = $id('ns-year').value;
    const btn = $id('ns-save');
    btn.disabled = true;
    try {
      await api('/api/lh-streams', { method: 'POST', body: JSON.stringify({ program, year, dateStart: $id('ns-start').value, dateEnd: $id('ns-end').value }) });
      const failed = [];
      for (const e of picked.values()) {
        try { await api('/api/lh-participants', { method: 'POST', body: JSON.stringify({ program, year, tab: e.tab }) }); }
        catch (err) { failed.push(`${e.name}: ${err.message}`); }
      }
      closeModal();
      LeaderHub.setYear(year);
      state.reserve.data = null;
      await renderReserveView();
      const ok = picked.size - failed.length;
      showToast(failed.length ? `Потік створено, додано ${ok}; не додано: ${failed.join('; ')}` : ok ? `Потік створено, додано учасників: ${ok}` : 'Потік створено — додайте учасників', failed.length > 0);
    } catch (e) { $id('ns-error').textContent = e.message; btn.disabled = false; }
  };
}

// «Статуси резерву» → mark someone (in or outside the programmes) as
// «Потенційний» — who could be brought into the programme
function openAddPotentialModal(program, reload) {
  const root = document.getElementById('modal-root');
  const data = (state.reserve && state.reserve.data) || {};
  // stores grouped by region, for picking a store's team
  const byReg = {};
  (data.stores || []).forEach(([r, st]) => { if (isMyRegion(r)) (byReg[r || '—'] = byReg[r || '—'] || []).push(st); });
  const storeOpts = Object.keys(byReg).sort((a, b) => a.localeCompare(b, 'uk')).map((r) =>
    `<optgroup label="${escapeHtml(r)}">${byReg[r].map((st) => `<option value="${escapeHtml(st)}">${escapeHtml(st)}</option>`).join('')}</optgroup>`).join('');
  root.innerHTML = `
    <div class="modal-backdrop" id="pp-backdrop"><div class="modal" style="max-width:680px;">
      <button class="modal-close" id="pp-close">✕</button>
      <h2>Додати потенційного</h2>
      <p class="modal-subtitle">Кого можна залучити в програму. Оберіть магазин, щоб побачити всіх, хто там працює, або знайдіть людину за ПІБ / таб. номером (за «Історією працівника»).</p>
      <div class="field-group"><label>Потенційний на</label>
        <select id="pp-program"><option value="LH2" ${program === 'LH2' ? 'selected' : ''}>Директора</option><option value="LH1" ${program === 'LH1' ? 'selected' : ''}>Заступника</option><option value="TZ" ${program === 'TZ' ? 'selected' : ''}>Товарознавця</option></select></div>
      <div class="pp-find">
        <div class="filter-field"><label for="pp-store">Магазин</label><select id="pp-store"><option value="">Усі магазини</option>${storeOpts}</select></div>
        <div class="filter-field"><label for="pp-q">ПІБ працівника</label><input type="text" class="search-input" id="pp-q" placeholder="Прізвище або таб. номер…"></div>
      </div>
      <div class="muted" id="pp-count" style="margin-top:8px;"></div>
      <div class="table-scroll" style="margin-top:6px; max-height:340px;"><table class="data-table" id="pp-results"></table></div>
      <div id="pp-error" class="error-text"></div>
      <div class="modal-actions"><button class="btn btn-secondary" id="pp-done">Готово</button></div>
    </div></div>`;
  const $id = (id) => document.getElementById(id);
  let added = false;
  const done = async () => { closeModal(); if (added) await reload(); };
  $id('pp-close').onclick = done;
  $id('pp-done').onclick = done;
  // only these posts are considered toward each post (the server filters the same way)
  const POT_FROM = { TZ: 'вантажник, комірник, касир, сервіс менеджер, продавець', LH1: 'продавець, ІТ-спеціаліст, товарознавець', LH2: 'заступники, товарознавець' };
  // ІПР / Сертифікований in a programme are potentials automatically
  const auto = new Set((data.parts || []).filter((x) => x.status === 'ІПР' || x.status === 'Сертифікований').map((x) => `${x.pid}|${x.prog}`));
  // marked by hand (this window keeps it in sync: add / remove)
  const manual = new Set(Object.entries(data.rstatus || {}).filter(([, v]) => v.status === 'Потенційний').map(([k]) => k));
  const key = (tab) => `${tab}|${$id('pp-program').value}`;
  const cell = (tab) => (manual.has(key(tab))
    ? `<span class="pp-added">Додано ✓</span> <button class="btn btn-secondary btn-sm pp-del" data-tab="${escapeHtml(tab)}" title="Прибрати з потенційних">Прибрати</button>`
    : auto.has(key(tab)) ? '<span class="muted" title="ІПР / Сертифікований у програмі">вже потенційний</span>'
    : `<button class="btn btn-secondary btn-sm ns-pick" data-tab="${escapeHtml(tab)}">Додати</button>`);
  const search = async () => {
    const q = $id('pp-q').value.trim(), store = $id('pp-store').value;
    const t = $id('pp-results');
    if (q.length < 2 && !store) { t.innerHTML = ''; $id('pp-count').textContent = ''; return; }
    const res = await api(`/api/employees/search?${qs({ q, store, potential: $id('pp-program').value })}`);
    $id('pp-count').textContent = store ? `${store}: можна залучити ${res.employees.length} (${POT_FROM[$id('pp-program').value]})` : '';
    t.innerHTML = res.employees.map((e) => `
      <tr data-name="${escapeHtml(e.name)}"><td>${escapeHtml(e.name)}<div class="muted">таб. ${escapeHtml(e.tab)}</div></td>
      <td>${escapeHtml(e.position)}<div class="muted">${escapeHtml(e.store || '')}${e.region ? ` · ${escapeHtml(e.region)}` : ''}</div></td>
      <td class="pp-act" style="text-align:right; white-space:nowrap;">${cell(e.tab)}</td></tr>`).join('')
      || '<tr><td class="muted">Нікого не знайдено</td></tr>';
  };
  // «Додати» asks for an optional comment in a small window on top
  const askNote = (name) => new Promise((resolve) => {
    const box = document.createElement('div');
    box.className = 'pp-ask-backdrop';
    box.innerHTML = `<div class="pp-ask" role="dialog" aria-modal="true" aria-label="Додати в потенційні">
      <h3>Додати в потенційні</h3>
      <p class="modal-subtitle">${escapeHtml(name)} · на ${escapeHtml($id('pp-program').selectedOptions[0].textContent)}</p>
      <div class="field-group"><label for="pp-note">Коментар (необов'язково)</label><input type="text" id="pp-note" style="width:100%;" placeholder="напр., рекомендація регіону"></div>
      <div class="modal-actions"><button class="btn btn-secondary" data-a="no">Скасувати</button><button class="btn btn-primary" data-a="ok">Додати</button></div></div>`;
    const finish = (v) => { box.remove(); document.removeEventListener('keydown', onKey, true); resolve(v); };
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); finish(null); } else if (e.key === 'Enter') { e.preventDefault(); finish(box.querySelector('#pp-note').value.trim()); } };
    box.addEventListener('click', (e) => { const a = e.target.dataset.a; if (a === 'ok') finish(box.querySelector('#pp-note').value.trim()); else if (a === 'no' || e.target === box) finish(null); });
    document.addEventListener('keydown', onKey, true);
    document.getElementById('modal-root').append(box);
    box.querySelector('#pp-note').focus();
  });
  // add / remove (a slip of the hand can be undone right here)
  $id('pp-results').addEventListener('click', async (ev) => {
    const b = ev.target.closest('.ns-pick, .pp-del');
    if (!b) return;
    const tab = b.dataset.tab, k = key(tab), add = b.classList.contains('ns-pick');
    const note = add ? await askNote(b.closest('tr').dataset.name) : '';
    if (note === null) return;
    b.disabled = true;
    try {
      await api('/api/reserve-status', { method: 'PUT', body: JSON.stringify({ pid: tab, program: $id('pp-program').value, status: add ? 'Потенційний' : '', note, check: add }) });
      if (add) manual.add(k); else manual.delete(k);
      added = true; $id('pp-error').textContent = '';
      b.closest('.pp-act').innerHTML = cell(tab);
    } catch (err) { $id('pp-error').textContent = err.message; b.disabled = false; }
  });
  $id('pp-store').addEventListener('change', search);
  $id('pp-program').addEventListener('change', search);
  $id('pp-q').addEventListener('input', debounce(search, 300));
  $id('pp-store').focus();
}

function openAddParticipantModal(program, year, onDone) {
  const root = document.getElementById('modal-root');
  root.innerHTML = `
    <div class="modal-backdrop" id="ap-backdrop"><div class="modal" style="max-width:640px;">
      <button class="modal-close" id="ap-close">✕</button>
      <h2>Додати учасника · ${LH_PROGRAMS[program]} · ${year}</h2>
      <p class="modal-subtitle">Пошук у «Історії працівника» за ПІБ або табельним номером. Стартові посада й магазин — поточні.</p>
      <input type="text" class="search-input" id="ap-q" placeholder="Прізвище або таб. номер…" style="width:100%;">
      <div class="table-scroll" style="margin-top:10px;"><table class="data-table" id="ap-results"></table></div>
      <div id="ap-error" class="error-text"></div>
      <div class="modal-actions"><button class="btn btn-secondary" id="ap-done">Готово</button></div>
    </div></div>`;
  let added = false;
  const done = async () => {
    if (onDone) { if (added) state.reserve.data = await api('/api/reserve'); onDone(added); return; } // back to ⚙️ Налаштування
    closeModal(); if (added) { state.reserve.data = null; await renderReserveView(); }
  };
  document.getElementById('ap-close').onclick = done;
  document.getElementById('ap-done').onclick = done;
  const input = document.getElementById('ap-q');
  input.focus();
  input.addEventListener('input', debounce(async () => {
    const data = await api(`/api/employees/search?${qs({ q: input.value.trim() })}`);
    const t = document.getElementById('ap-results');
    t.innerHTML = data.employees.map((e) => `
      <tr><td>${escapeHtml(e.name)}<div class="muted">таб. ${escapeHtml(e.tab)}</div></td>
      <td>${escapeHtml(e.position)}<div class="muted">${escapeHtml(e.store || '')}${e.region ? ` · ${escapeHtml(e.region)}` : ''}</div></td>
      <td>${e.working ? '' : '<span class="muted">не працює</span>'}</td>
      <td><button class="btn btn-secondary btn-sm ap-add" data-tab="${escapeHtml(e.tab)}">Додати</button></td></tr>`).join('')
      || (input.value.trim().length >= 2 ? '<tr><td class="muted">Нікого не знайдено</td></tr>' : '');
    t.querySelectorAll('.ap-add').forEach((b) => b.addEventListener('click', async () => {
      try {
        await api('/api/lh-participants', { method: 'POST', body: JSON.stringify({ program, year, tab: b.dataset.tab }) });
        added = true; b.disabled = true; b.textContent = 'Додано';
      } catch (err) { document.getElementById('ap-error').textContent = err.message; }
    }));
  }, 300));
}

/* ===================== KPI 2027 ===================== */

// "KPI відділу навчання Роздрібу 2027": per-role KPIs computed on the
// server (kpi.py) from attestation / "Все навчання" / trainees / AEP, plus
// manual values for KPIs with no source yet, and the bonus index.
const KPI_OWN_STORAGE_KEY = 'kpi-own-positions';

// KPI are measured per quarter
function kpiPeriodOptions() {
  const now = new Date();
  const opts = [];
  [now.getFullYear() + 1, now.getFullYear()].forEach((y) => {
    [4, 3, 2, 1].forEach((q) => opts.push({ value: `${y}-Q${q}`, label: `${q} квартал ${y}` }));
  });
  return opts;
}

function fmtKpiValue(v, unit) {
  if (v === null || v === undefined) return '<span class="muted">—</span>';
  return unit === '%' ? fmtPct(v) : (Math.round(v * 10) / 10).toLocaleString('uk-UA');
}

function kpiAchievementHtml(a) {
  if (a === null || a === undefined) return '<span class="muted">—</span>';
  const pct = a * 100;
  const cls = pct >= 100 ? 'good' : pct >= 95 ? 'yellow' : 'red';
  return `<span class="badge status-${cls}">${fmtPct(pct)}</span>`;
}

async function renderKpiView() {
  const area = document.getElementById('content-area');
  const k = state.kpi || (state.kpi = { period: '', own: null });
  const periods = kpiPeriodOptions();
  if (!k.period) {
    const now = new Date();
    k.period = `${now.getFullYear()}-Q${Math.floor(now.getMonth() / 3) + 1}`;
  }
  if (k.own === null) {
    try { k.own = JSON.parse(localStorage.getItem(KPI_OWN_STORAGE_KEY) || '[]'); } catch { k.own = []; }
  }
  area.innerHTML = '<div class="card"><span class="spinner"></span> Розрахунок KPI…</div>';
  const data = await api(`/api/kpi?${qs({ period: k.period, own: k.own.join(',') })}`);
  if (state.tab !== 'kpi' || isKc()) return; // the user moved on while it loaded

  const canEditKpi = !!(state.sessionData || {}).accessOwner;
  const roleCard = (role) => {
    const verdict = role.index === null
      ? '<span class="status-pill pending">Немає даних</span>'
      : role.complete
        ? `<span class="status-pill ${role.bonus ? 'success' : 'fail'}">${role.bonus ? 'Премія є' : 'Премії немає'}</span>`
        : `<span class="status-pill pending">Неповні дані: ${role.measured} з ${role.kpis.length} KPI</span>`;
    const ownPicker = role.ownPositions ? `
      <div class="kpi-own">Закріплені посади:
        ${data.backPositions.map((p) => `<label><input type="checkbox" class="kpi-own-cb" value="${escapeHtml(p)}" ${k.own.includes(p) ? 'checked' : ''}> ${escapeHtml(p)}</label>`).join('')}
      </div>` : '';
    const rows = role.kpis.map((kp) => {
      const factCell = kp.manual
        ? `<div class="kpi-manual" data-kpi="${kp.key}">
            ${kp.manual.map((m) => `<label>${escapeHtml(m.label)}<input type="text" inputmode="decimal" data-input="${m.key}" value="${m.value ?? ''}" ${canEditKpi ? '' : 'disabled'}></label>`).join('')}
            ${canEditKpi ? '<button class="btn btn-secondary btn-sm kpi-save">Зберегти</button>' : ''}
            ${kp.fact !== null && (kp.manual.length > 1 || kp.factNote) ? `<div class="muted">= ${fmtKpiValue(kp.fact, kp.unit)}${kp.factNote ? ` (${escapeHtml(kp.factNote)}${canEditKpi ? '; поля вище — щоб перевизначити' : ''})` : ''}</div>` : ''}
          </div>`
        : fmtKpiValue(kp.fact, kp.unit);
      return `
        <tr>
          <td><strong>${escapeHtml(kp.name)}</strong><div class="muted">${escapeHtml(kp.how)}</div></td>
          <td>${Math.round(kp.weight * 100)}%</td>
          <td>${fmtKpiValue(kp.base, kp.unit)}<div class="muted">${escapeHtml(kp.baseNote)}</div></td>
          <td>${fmtKpiValue(kp.target, kp.unit)}</td>
          <td>${factCell}</td>
          <td>${kpiAchievementHtml(kp.achievement)}</td>
        </tr>`;
    }).join('');
    return `
      <div class="card">
        <div class="kpi-role-head">
          <h3 class="mt-0">🎯 ${escapeHtml(role.name)}</h3>
          <div class="kpi-role-index">${role.index !== null ? `Індекс <strong>${fmtPct(role.index * 100)}</strong>` : ''} ${verdict}</div>
        </div>
        ${ownPicker}
        <div class="table-scroll"><table class="data-table kpi-table">
          <thead><tr><th>KPI</th><th>Вага</th><th>База 2026</th><th>Ціль</th><th>Факт</th><th>Виконання</th></tr></thead>
          <tbody>${rows}</tbody>
        </table></div>
      </div>`;
  };

  area.innerHTML = `
    <div class="filters">
      <div class="filter-field">
        <label>Період</label>
        <select id="kpi-period">${periods.map((p) => `<option value="${p.value}" ${p.value === k.period ? 'selected' : ''}>${p.label}</option>`).join('')}</select>
      </div>
    </div>
    <div class="table-note" style="margin:0 0 16px;">Ціль = база × 1,04 (якщо в документі KPI не вказана інша). Виконання = факт / ціль, не більше ${Math.round(data.cap * 100)}%. Індекс — зважене виконання за вагами ролі; премія є, якщо індекс ≥ ${Math.round(data.bonusThreshold * 100)}%. Поля для KPI без джерела даних заповнюються вручну за обраний період.</div>
    ${data.roles.map(roleCard).join('')}
  `;

  document.getElementById('kpi-period').onchange = (e) => { k.period = e.target.value; renderKpiView(); };
  area.querySelectorAll('.kpi-own-cb').forEach((cb) => cb.addEventListener('change', () => {
    k.own = [...area.querySelectorAll('.kpi-own-cb:checked')].map((x) => x.value);
    try { localStorage.setItem(KPI_OWN_STORAGE_KEY, JSON.stringify(k.own)); } catch { /* per-viewer convenience only */ }
    renderKpiView();
  }));
  if (canEditKpi) area.querySelectorAll('.kpi-manual').forEach((box) => {
    box.querySelector('.kpi-save').addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      const values = {};
      box.querySelectorAll('input[data-input]').forEach((inp) => { values[inp.dataset.input] = inp.value.trim(); });
      btn.disabled = true;
      try {
        await api('/api/kpi-manual', { method: 'POST', body: JSON.stringify({ period: k.period, kpi: box.dataset.kpi, values }) });
        showToast('Збережено');
        await renderKpiView();
      } catch (err) {
        showToast(err.message, true);
        btn.disabled = false;
      }
    });
  });
}

/* ===================== position classification modal ===================== */

function openClassifyModal() {
  const root = document.getElementById('modal-root');
  const positions = [...state.positionsConfig].sort((a, b) => {
    if (a.needs_classification !== b.needs_classification) return b.needs_classification - a.needs_classification;
    return a.position.localeCompare(b.position, 'uk');
  });
  root.innerHTML = `
    <div class="modal-backdrop" id="classify-backdrop">
      <div class="modal" style="max-width:640px;">
        <button class="modal-close" id="classify-close">✕</button>
        <h2>Класифікація посад</h2>
        <p class="modal-subtitle">Фронт/Бек і «Перша лінія» використовуються для фільтрів дашборда.</p>
        <div class="classify-list" id="classify-full-list" style="max-height:60vh; overflow-y:auto;">
          ${positions.map((p) => `
            <div class="classify-row" data-pos="${escapeHtml(p.position)}">
              <div class="pos-name">${escapeHtml(p.position)} ${p.needs_classification ? '<span class="badge status-orange">нова</span>' : ''}</div>
              <select class="cls-segment">
                <option value="back" ${p.segment === 'back' ? 'selected' : ''}>Бек</option>
                <option value="front" ${p.segment === 'front' ? 'selected' : ''}>Фронт</option>
              </select>
              <label class="inline"><input type="checkbox" class="cls-firstline" ${p.first_line ? 'checked' : ''}> Перша лінія</label>
            </div>
          `).join('') || '<p class="muted">Ще немає жодної посади — завантажте дані.</p>'}
        </div>
        <div class="modal-actions">
          <button class="btn btn-secondary" id="classify-cancel">Закрити</button>
          <button class="btn btn-primary" id="classify-save">Зберегти зміни</button>
        </div>
      </div>
    </div>
  `;
  document.getElementById('classify-close').onclick = closeModal;
  document.getElementById('classify-cancel').onclick = closeModal;
  document.getElementById('classify-backdrop').addEventListener('click', (e) => {
    if (e.target.id === 'classify-backdrop') closeModal();
  });
  document.getElementById('classify-save').onclick = async () => {
    const btn = document.getElementById('classify-save');
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span> Збереження…';
    const rows = document.querySelectorAll('#classify-full-list .classify-row');
    for (const row of rows) {
      const position = row.dataset.pos;
      const segment = row.querySelector('.cls-segment').value;
      const firstLine = row.querySelector('.cls-firstline').checked;
      await api('/api/config/position', { method: 'POST', body: JSON.stringify({ position, segment, firstLine }) });
    }
    await loadPositionsConfig();
    closeModal();
    showToast('Класифікацію посад оновлено.');
    await refreshAll();
  };
}

/* ===================== file helpers (inline assets for downloaded HTML) ===================== */
function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

async function fetchAsDataUrl(path) {
  try {
    const blob = await fetch(path.replace(/^\//, '')).then((r) => r.blob());
    return await blobToDataUrl(blob);
  } catch {
    return '';
  }
}


/* ===================== tab snapshot ("Завантажити HTML") =====================
   Saves what the current tab shows (with its filters) as one self-contained
   HTML file: site CSS with the fonts and logo inlined, charts turned into
   images, form controls into plain text. It's a snapshot — sorting,
   tooltips and drill-down windows don't work in the file. */
async function downloadTabSnapshot() {
  const btn = document.getElementById('btn-snapshot');
  const label = btn.textContent;
  btn.disabled = true; btn.textContent = 'Готую файл…'; // the menu is closed by now
  showToast('Готую файл…');
  try {
    const lvName = (document.querySelector('.tabs .tab-btn.active') || {}).textContent || 'Дашборд';
    const subName = (document.querySelector('#position-switch:not([hidden]) .position-chip.active') || {}).textContent;
    const tabName = subName ? `${lvName} · ${subName}` : lvName;
    const [css, logo, comfySemiBold, ptRegular, ptMedium, ptBold] = await Promise.all([
      fetch('static/css/style.css').then((r) => r.text()).catch(() => ''),
      fetchAsDataUrl('/static/assets/logo_green.png'),
      fetchAsDataUrl('/static/fonts/ComfySemiBold/Comfy-Semi-Bold.woff2'),
      fetchAsDataUrl('/static/fonts/PTRootUI/PT-Root-UI-Regular.woff2'),
      fetchAsDataUrl('/static/fonts/PTRootUI/PT-Root-UI-Medium.woff2'),
      fetchAsDataUrl('/static/fonts/PTRootUI/PT-Root-UI-Bold.woff2'),
    ]);
    const fontCss = `
@font-face { font-family: 'Comfy Semi-Bold'; src: url('${comfySemiBold}') format('woff2'); font-weight: 600; font-style: normal; }
@font-face { font-family: 'PT Root UI'; src: url('${ptRegular}') format('woff2'); font-weight: 400; font-style: normal; }
@font-face { font-family: 'PT Root UI'; src: url('${ptMedium}') format('woff2'); font-weight: 500; font-style: normal; }
@font-face { font-family: 'PT Root UI'; src: url('${ptBold}') format('woff2'); font-weight: 700; font-style: normal; }`;
    const siteCss = fontCss + css.replace(/@font-face\s*\{[^}]*\}/g, '');

    const parts = ['position-switch', 'content-area'].map((id) => document.getElementById(id)).filter((n) => n && !n.hidden);
    const out = document.createElement('div');
    parts.forEach((src) => {
      const copy = src.cloneNode(true);
      // charts: canvas pixels don't survive cloning
      const srcCanvases = src.querySelectorAll('canvas');
      copy.querySelectorAll('canvas').forEach((c, i) => {
        const o = srcCanvases[i];
        const img = document.createElement('img');
        try { img.src = o.toDataURL('image/png'); } catch { return; }
        img.style.width = `${o.clientWidth}px`; img.style.maxWidth = '100%'; img.style.height = 'auto';
        c.replaceWith(img);
      });
      // selects -> the chosen value as text; inputs keep what was typed
      const srcSelects = src.querySelectorAll('select');
      copy.querySelectorAll('select').forEach((sel, i) => {
        const o = srcSelects[i];
        const chip = document.createElement('span');
        chip.className = 'snap-chip';
        chip.textContent = o.selectedOptions[0] ? o.selectedOptions[0].textContent : '';
        sel.replaceWith(chip);
      });
      const srcInputs = src.querySelectorAll('input');
      copy.querySelectorAll('input').forEach((inp, i) => {
        const o = srcInputs[i];
        if (o.type === 'checkbox' || o.type === 'radio') { if (o.checked) inp.setAttribute('checked', ''); else inp.removeAttribute('checked'); inp.disabled = true; return; }
        if (o.type === 'file' || !o.value) { inp.remove(); return; }
        const chip = document.createElement('span');
        chip.className = 'snap-chip';
        chip.textContent = o.value;
        inp.replaceWith(chip);
      });
      // actions don't work in a file: keep only the switches that show the current view
      copy.querySelectorAll('button').forEach((b) => {
        if (b.classList.contains('active') || b.getAttribute('aria-pressed') === 'true' || b.classList.contains('kpi-half')) b.disabled = true;
        else if (b.closest('.tabs, [role="group"]')) b.disabled = true;
        else b.remove();
      });
      copy.querySelectorAll('[hidden]').forEach((n) => n.remove());
      copy.removeAttribute('id');
      out.append(copy);
    });
    const now = new Date();
    const stamp = now.toLocaleDateString('uk-UA');
    const html = `<!doctype html>
<html lang="uk"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(`Навчання COMFY — ${tabName} — ${stamp}`)}</title>
<style>${siteCss}
body { background: var(--color-bg); }
.snap-wrap { max-width: 1400px; margin: 0 auto; padding: 24px 16px; }
.snap-chip { display: inline-block; padding: 6px 12px; border: 1px solid var(--color-border); border-radius: 10px; background: var(--color-card); font-size: 13px; }
.table-scroll, .lh-root .table-scroll.tall { max-height: none !important; }
button:disabled { cursor: default; }
.row-clickable, [style*="cursor: pointer"] { cursor: default !important; }
</style>
</head><body><div class="snap-wrap">
<div class="top-bar" style="margin-bottom:20px;">
  <div class="brand">
    ${logo ? `<img class="logo" src="${logo}" alt="COMFY">` : ''}
    <div><div class="brand-title">Навчання COMFY · ${escapeHtml(tabName)}</div>
    <div class="brand-subtitle">Знято ${escapeHtml(stamp)} ${escapeHtml(now.toLocaleTimeString('uk-UA', { hour: '2-digit', minute: '2-digit' }))} · знімок сторінки: сортування й деталізація не працюють</div></div>
  </div>
</div>
${out.innerHTML.replace(/<script/gi, '&lt;script')}
</div></body></html>`;
    const blob = new Blob([html], { type: 'text/html' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Навчання COMFY - ${tabName.replace(/\p{Extended_Pictographic}\uFE0F?\s*/gu, '')} - ${stamp}.html`.replace(/[\\/:*?"<>|]/g, '_');
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (e) {
    showToast(`Не вдалося зберегти файл: ${e.message}`, true);
  } finally {
    btn.disabled = false; btn.textContent = label;
  }
}

/* ===================== category analysis ("Аналіз категорій") =====================
   Separate full-screen view for per-position quarterly categorization/
   attestation reports (category 1 = meets every condition, category 2 =
   misses at least one). Like lesson reports, each upload is its own
   permanent snapshot (keyed by position+quarter) switchable from a
   selector — but on top of the usual network/region breakdown, people
   who landed in category 2 get checked against that position's
   configured thresholds so "По регіонах" can surface WHICH condition is
   actually blocking people in a given region, not just that fewer of
   them reached category 1. */

async function openCategoryAnalysisView() {
  document.getElementById('app').hidden = true;
  const view = document.getElementById('category-analysis-view');
  view.hidden = false;
  renderCategoryAnalysisShell();
  await loadCategoryReports();
}

function closeCategoryAnalysisView() {
  document.getElementById('category-analysis-view').hidden = true;
  document.getElementById('app').hidden = false;
}

function renderCategoryAnalysisShell() {
  const view = document.getElementById('category-analysis-view');
  view.innerHTML = `
    <div class="top-bar">
      <div class="brand">
        <img class="logo" src="static/assets/logo_green.png" alt="COMFY">
        <div>
          <div class="brand-title">Аналіз категорій</div>
          <div class="brand-subtitle">Атестація та категоризація по посадах</div>
        </div>
      </div>
      <div class="top-actions">
        <button class="btn btn-secondary btn-sm" id="ca-download-html">Завантажити HTML</button>
        <button class="btn btn-primary btn-sm" id="ca-upload">Завантажити звіт</button>
        <button class="btn btn-secondary btn-sm" id="ca-back">← Назад у систему</button>
      </div>
    </div>
    <div id="ca-content-area">
      <!-- filled dynamically -->
    </div>
  `;
  document.getElementById('ca-back').onclick = closeCategoryAnalysisView;
  document.getElementById('ca-upload').onclick = openCategoryReportUploadModal;
  document.getElementById('ca-download-html').onclick = downloadCategoryAnalysisHtml;
}

function openCategoryReportUploadModal() {
  const root = document.getElementById('modal-root');
  root.innerHTML = `
    <div class="modal-backdrop" id="ca-upload-backdrop">
      <div class="modal">
        <button class="modal-close" id="ca-upload-close">✕</button>
        <h2>Завантажити звіт по посаді</h2>
        <p class="modal-subtitle">Один файл — одна посада за один квартал («Аттестация YYYY квартал N Посада» в першому рядку). Повторне завантаження того самого періоду для цієї посади замінює його повністю.</p>
        <div class="field-group">
          <label>Файл</label>
          <input type="file" id="ca-upload-file" accept=".xls,.xlsx">
        </div>
        <div id="ca-upload-preview"></div>
        <div id="ca-upload-error" class="error-text"></div>
        <div class="modal-actions">
          <button class="btn btn-secondary" id="ca-upload-cancel">Скасувати</button>
          <button class="btn btn-primary" id="ca-upload-parse">Перевірити файл</button>
        </div>
      </div>
    </div>
  `;
  document.getElementById('ca-upload-close').onclick = closeModal;
  document.getElementById('ca-upload-cancel').onclick = closeModal;
  document.getElementById('ca-upload-backdrop').addEventListener('click', (e) => {
    if (e.target.id === 'ca-upload-backdrop') closeModal();
  });
  document.getElementById('ca-upload-parse').onclick = handleCategoryReportParse;
}

async function handleCategoryReportParse() {
  const errorEl = document.getElementById('ca-upload-error');
  errorEl.textContent = '';
  const file = document.getElementById('ca-upload-file').files[0];
  if (!file) { errorEl.textContent = 'Оберіть файл.'; return; }

  let parsed;
  try {
    parsed = await readCategoryReportWorkbookRows(file);
  } catch (e) {
    errorEl.textContent = `Помилка читання файлу: ${e.message}`;
    return;
  }
  if (!parsed.rows.length) {
    errorEl.textContent = 'Не знайдено жодного рядка співробітників у файлі.';
    return;
  }

  const existing = state.categoryAnalysis.reports.find(
    (r) => r.position === parsed.position && r.periodLabel === parsed.periodLabel
  );
  document.getElementById('ca-upload-preview').innerHTML = `
    <div class="upload-summary">${escapeHtml(parsed.position)}, ${escapeHtml(parsed.periodLabel)} — ${parsed.rows.length} співробітників.${existing ? ' Цей звіт вже є в базі — буде повністю оновлено.' : ' Новий звіт.'}</div>
  `;
  const actions = document.querySelector('#ca-upload-backdrop .modal-actions');
  actions.innerHTML = `
    <button class="btn btn-secondary" id="ca-upload-cancel2">Скасувати</button>
    <button class="btn btn-primary" id="ca-upload-save">Зберегти</button>
  `;
  document.getElementById('ca-upload-cancel2').onclick = closeModal;
  document.getElementById('ca-upload-save').onclick = async () => {
    const btn = document.getElementById('ca-upload-save');
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span> Збереження…';
    try {
      const resp = await api('/api/upload-category-report', {
        method: 'POST',
        body: JSON.stringify({ position: parsed.position, periodLabel: parsed.periodLabel, rows: parsed.rows }),
      });
      closeModal();
      showToast(`Звіт «${parsed.position}, ${parsed.periodLabel}» збережено: ${resp.rowsCount} співробітників.`);
      await loadCategoryReports(resp.categoryReportId);
    } catch (e) {
      document.getElementById('ca-upload-error').textContent = e.message;
      btn.disabled = false;
      btn.textContent = 'Зберегти';
    }
  };
}

async function loadCategoryReports(selectId) {
  const data = await api('/api/category-reports');
  state.categoryAnalysis.reports = data.reports || [];
  if (!state.categoryAnalysis.reports.length) {
    document.getElementById('ca-content-area').innerHTML = `
      <div class="empty-state">
        <h2>Ще немає звітів</h2>
        <p>Натисніть «Завантажити звіт» вгорі, щоб додати перший звіт по посаді.</p>
      </div>`;
    return;
  }
  const latest = state.categoryAnalysis.reports[state.categoryAnalysis.reports.length - 1];
  const wanted = selectId || state.categoryAnalysis.categoryReportId;
  state.categoryAnalysis.categoryReportId = state.categoryAnalysis.reports.some((r) => r.id === wanted)
    ? wanted
    : latest.id;
  renderCategoryAnalysisContent();
  await refreshCategoryAnalysisData();
}

function renderCategoryAnalysisContent() {
  const { reports, categoryReportId, withApprovals } = state.categoryAnalysis;
  const el = document.getElementById('ca-content-area');
  const sortedReports = [...reports].reverse();
  const mostRecentId = reports[reports.length - 1]?.id;
  el.innerHTML = `
    <div class="filters" id="ca-filters">
      <div class="filter-field" style="min-width:280px;">
        <label>Звіт</label>
        <select id="ca-report">
          ${sortedReports.map((r) => `<option value="${r.id}" ${r.id === categoryReportId ? 'selected' : ''}>${escapeHtml(r.position)} — ${escapeHtml(r.periodLabel)}${r.id === mostRecentId ? ' (останній)' : ''}</option>`).join('')}
        </select>
      </div>
      <div class="filter-field">
        <label>Регіон</label>
        <select id="ca-region"><option value="">Уся мережа</option></select>
      </div>
      <div class="filter-field" style="min-width:260px;">
        <label>Категорія</label>
        <select id="ca-approvals">
          <option value="0" ${!withApprovals ? 'selected' : ''}>Розрахована (без погоджень РК)</option>
          <option value="1" ${withApprovals ? 'selected' : ''}>Фінальна (з погодженими побажаннями РК)</option>
        </select>
      </div>
    </div>
    <div class="grid-2">
      <div class="card" id="ca-criteria-card"></div>
      <div class="card" id="ca-bottlenecks-card"></div>
    </div>
    <div class="kpi-grid" id="ca-kpi-grid"></div>
    <div class="card">
      <h3>🗺 По регіонах</h3>
      <p class="field-hint">Завжди всі регіони, незалежно від фільтра вище. "Проблемні зони" — за якою саме умовою найчастіше не вистачає до 1 категорії серед тих, хто її не отримав за розрахунком (незалежно від погоджень). Клік по регіону — розбивка по магазинах.</p>
      <div class="table-scroll"><table class="data-table" id="ca-regions-table"></table></div>
    </div>
    <div class="card">
      <h3>👥 Співробітники</h3>
      <p class="field-hint" id="ca-count-hint"></p>
      <div class="table-scroll"><table class="data-table" id="ca-people-table"></table></div>
      <div id="ca-people-pagination"></div>
    </div>
  `;
  document.getElementById('ca-report').addEventListener('change', async (e) => {
    state.categoryAnalysis.categoryReportId = Number(e.target.value);
    state.categoryAnalysis.region = '';
    renderCategoryAnalysisContent();
    await refreshCategoryAnalysisData();
  });
  document.getElementById('ca-region').addEventListener('change', async (e) => {
    state.categoryAnalysis.region = e.target.value;
    await refreshCategoryAnalysisData();
  });
  document.getElementById('ca-approvals').addEventListener('change', async (e) => {
    state.categoryAnalysis.withApprovals = e.target.value === '1';
    await refreshCategoryAnalysisData();
  });
}

async function refreshCategoryAnalysisData() {
  const { categoryReportId, region, reports, withApprovals } = state.categoryAnalysis;
  const report = reports.find((r) => r.id === categoryReportId);
  const approvalsParam = withApprovals ? '1' : '0';
  const [filters, summary, byRegion, people, criteriaResp] = await Promise.all([
    api(`/api/category-report-filters?${qs({ categoryReportId })}`),
    api(`/api/category-report-summary?${qs({ categoryReportId, region, withApprovals: approvalsParam })}`),
    api(`/api/category-report-by-region?${qs({ categoryReportId, withApprovals: approvalsParam })}`),
    api(`/api/category-report-people?${qs({ categoryReportId, region, withApprovals: approvalsParam })}`),
    api(`/api/category-criteria?${qs({ position: report.position })}`),
  ]);
  const regionSelect = document.getElementById('ca-region');
  regionSelect.innerHTML = `<option value="">Уся мережа</option>${(filters.regions || []).map((r) => `<option value="${escapeHtml(r)}" ${r === region ? 'selected' : ''}>${escapeHtml(r)}</option>`).join('')}`;

  renderCategoryCriteriaCard(report.position, criteriaResp.criteria);
  renderCategoryAnalysisKpis(summary);
  state._caRegions = byRegion.regions || [];
  state._caHasCriteria = !!criteriaResp.criteria;
  renderCategoryAnalysisByRegion(state._caRegions);
  renderCategoryBottlenecksCard(state._caRegions, region);
  state._caPeople = people.people || [];
  resetPageState('ca-people');
  renderCategoryAnalysisPeopleTable();
}

function renderCategoryBottlenecksCard(regions, selectedRegion) {
  const card = document.getElementById('ca-bottlenecks-card');
  if (!card) return;
  let reasons;
  let scopeLabel;
  if (selectedRegion) {
    const r = regions.find((x) => x.region === selectedRegion);
    reasons = r ? r.failReasons : [];
    scopeLabel = escapeHtml(selectedRegion);
  } else {
    const totals = {};
    regions.forEach((r) => {
      r.failReasons.forEach((f) => { totals[f.reason] = (totals[f.reason] || 0) + f.count; });
    });
    reasons = Object.entries(totals)
      .map(([reason, count]) => ({ reason, count }))
      .sort((a, b) => b.count - a.count);
    scopeLabel = 'уся мережа';
  }
  card.innerHTML = `
    <h3>⚠️ Вузькі місця — ${scopeLabel}</h3>
    <p class="field-hint">За якою умовою найчастіше не вистачає до 1 категорії (незалежно від погоджень РК).</p>
    ${reasons.length ? `<ul class="bottleneck-list">${reasons.slice(0, 6).map((f) => `
      <li><span>${escapeHtml(f.reason)}</span><strong>${fmtNum(f.count)}</strong></li>`).join('')}</ul>`
      : '<p class="muted">Немає даних — або критерії ще не задані, або всі в межах норми.</p>'}
  `;
}

const RULE_OP_LABELS = {
  '>=': 'не менше',
  '<=': 'не більше',
  '>': 'більше',
  '<': 'менше',
  '==': 'дорівнює',
  flagAbsent: 'немає позначки',
  flagPresent: 'є позначка',
};

function ruleOpText(r) {
  const label = RULE_OP_LABELS[r.op] || r.op;
  return (r.op === 'flagAbsent' || r.op === 'flagPresent') ? label : `${label} ${fmtNum(r.value)}`;
}

function renderRulesTableRows(rules) {
  const out = [];
  (rules || []).forEach((entry) => {
    if (entry.or) {
      entry.or.forEach((r, j) => {
        if (j > 0) out.push('<tr><td colspan="2" class="muted" style="text-align:center;">ЧИ</td></tr>');
        out.push(`<tr><td>${escapeHtml(r.label || r.metric)}</td><td>${ruleOpText(r)}</td></tr>`);
      });
    } else {
      out.push(`<tr><td>${escapeHtml(entry.label || entry.metric)}</td><td>${ruleOpText(entry)}</td></tr>`);
    }
  });
  return out.join('');
}

function renderCategoryCriteriaCard(position, criteria) {
  const card = document.getElementById('ca-criteria-card');
  if (!criteria) {
    card.innerHTML = `
      <h3>📋 Умови категоризації — ${escapeHtml(position)}</h3>
      <p class="field-hint">Критерії ще не задані для цієї посади — без них "проблемні зони" по регіонах не показуватимуть причину.</p>
      <button class="btn btn-secondary btn-sm" id="ca-edit-criteria">Додати критерії</button>
    `;
    document.getElementById('ca-edit-criteria').onclick = () => openCategoryCriteriaModal(position, criteria);
    return;
  }
  const expanded = !!state.categoryAnalysis.criteriaExpanded;
  const rulesRows = renderRulesTableRows(criteria.rules);
  const toggleLabel = expanded ? 'Згорнути' : 'Розгорнути';
  card.innerHTML = `
    <h3 style="display:flex; align-items:center; flex-wrap:wrap; gap:10px;">
      <span>📋 Умови категоризації — ${escapeHtml(position)}</span>
      <button class="btn btn-secondary btn-sm" id="ca-edit-criteria">Редагувати</button>
    </h3>
    <div class="criteria-body${expanded ? '' : ' collapsed'}" id="ca-criteria-body">
      <p style="white-space:pre-wrap; margin:0 0 10px;">${escapeHtml(criteria.criteriaText)}</p>
      ${rulesRows ? `<div class="table-scroll"><table class="data-table"><thead><tr><th>Критерій</th><th>Умова</th></tr></thead><tbody>${rulesRows}</tbody></table></div>` : ''}
    </div>
    <button class="btn btn-secondary btn-sm" id="ca-criteria-toggle" style="margin-top:10px;">${toggleLabel}</button>
  `;
  document.getElementById('ca-edit-criteria').onclick = () => openCategoryCriteriaModal(position, criteria);
  document.getElementById('ca-criteria-toggle').onclick = () => {
    state.categoryAnalysis.criteriaExpanded = !expanded;
    renderCategoryCriteriaCard(position, criteria);
  };
}

async function openCategoryCriteriaModal(position, criteria) {
  const root = document.getElementById('modal-root');
  const c = criteria || { criteriaText: '', rules: [] };
  // Flatten saved {or:[...]} groups into a linear row list for the editor —
  // each row after the first in a group is marked rel:'OR', everything
  // else rel:'AND'; re-grouped back on save.
  const workingRules = [];
  (c.rules || []).forEach((entry) => {
    if (entry.or) {
      entry.or.forEach((r, j) => workingRules.push({ ...r, rel: j === 0 ? 'AND' : 'OR' }));
    } else {
      workingRules.push({ ...entry, rel: 'AND' });
    }
  });

  let metricOptions = [];
  try {
    const resp = await api(`/api/category-report-metrics?${qs({ categoryReportId: state.categoryAnalysis.categoryReportId })}`);
    metricOptions = resp.metrics || [];
  } catch (e) { /* non-fatal — metric name still works as free text */ }

  root.innerHTML = `
    <div class="modal-backdrop" id="ca-criteria-backdrop">
      <div class="modal" style="max-width:800px;">
        <button class="modal-close" id="ca-criteria-close">✕</button>
        <h2>Умови категоризації — ${escapeHtml(position)}</h2>
        <p class="modal-subtitle">Текстовий опис показується як підказка на екрані. Умови нижче (не обов'язково всі) живлять автоматичний пошук "проблемних зон": категорія 1 потребує виконання УСІХ умов, а позначені "ЧИ" — альтернативи одна одній (досить виконати одну).</p>
        <div class="field-group">
          <label>Опис умов (підказка на екрані)</label>
          <textarea id="ca-c-text" rows="5" style="width:100%; padding:10px 12px; border:1px solid var(--color-border); border-radius:var(--radius-sm); font-family:inherit;">${escapeHtml(c.criteriaText)}</textarea>
        </div>
        <div class="field-group">
          <label>Умови для автоматичного аналізу причин</label>
          <datalist id="ca-metric-options">${metricOptions.map((m) => `<option value="${escapeHtml(m)}">`).join('')}</datalist>
          <div id="ca-rules-rows"></div>
          <button type="button" class="btn btn-secondary btn-sm" id="ca-rule-add" style="margin-top:8px;">+ Додати умову</button>
        </div>
        <div id="ca-criteria-error" class="error-text"></div>
        <div class="modal-actions">
          <button class="btn btn-secondary" id="ca-criteria-cancel">Скасувати</button>
          <button class="btn btn-primary" id="ca-criteria-save">Зберегти</button>
        </div>
      </div>
    </div>
  `;

  function renderRows() {
    const container = document.getElementById('ca-rules-rows');
    container.innerHTML = workingRules.map((r, i) => `
      <div class="rule-row" data-idx="${i}" style="display:flex; gap:8px; align-items:center; margin-top:8px;">
        ${i === 0 ? '<span style="width:52px; flex-shrink:0;"></span>' : `
          <select class="rule-rel" style="width:70px; flex-shrink:0;">
            <option value="AND" ${r.rel === 'AND' ? 'selected' : ''}>І</option>
            <option value="OR" ${r.rel === 'OR' ? 'selected' : ''}>ЧИ</option>
          </select>`}
        <input class="rule-label" placeholder="Назва (підпис)" value="${escapeHtml(r.label || '')}" style="flex:1; min-width:120px;">
        <input class="rule-metric" list="ca-metric-options" placeholder="Колонка у файлі" value="${escapeHtml(r.metric || '')}" style="flex:1; min-width:120px;">
        <select class="rule-op" style="width:150px; flex-shrink:0;">
          ${Object.entries(RULE_OP_LABELS).map(([op, lbl]) => `<option value="${op}" ${r.op === op ? 'selected' : ''}>${lbl}</option>`).join('')}
        </select>
        <input class="rule-value" type="number" value="${r.value ?? ''}" placeholder="значення" style="width:90px; flex-shrink:0; ${r.op === 'flagAbsent' || r.op === 'flagPresent' ? 'visibility:hidden;' : ''}">
        <button type="button" class="btn btn-secondary btn-sm rule-remove" style="flex-shrink:0;">✕</button>
      </div>
    `).join('') || '<p class="muted" style="margin-top:8px;">Умов ще немає.</p>';

    container.querySelectorAll('.rule-row').forEach((rowEl) => {
      const i = Number(rowEl.dataset.idx);
      const relSel = rowEl.querySelector('.rule-rel');
      if (relSel) relSel.addEventListener('change', (e) => { workingRules[i].rel = e.target.value; });
      rowEl.querySelector('.rule-label').addEventListener('input', (e) => { workingRules[i].label = e.target.value; });
      rowEl.querySelector('.rule-metric').addEventListener('input', (e) => { workingRules[i].metric = e.target.value; });
      const valueInput = rowEl.querySelector('.rule-value');
      rowEl.querySelector('.rule-op').addEventListener('change', (e) => {
        workingRules[i].op = e.target.value;
        valueInput.style.visibility = (e.target.value === 'flagAbsent' || e.target.value === 'flagPresent') ? 'hidden' : 'visible';
      });
      valueInput.addEventListener('input', (e) => { workingRules[i].value = e.target.value; });
      rowEl.querySelector('.rule-remove').addEventListener('click', () => {
        workingRules.splice(i, 1);
        if (workingRules.length && workingRules[0].rel === 'OR') workingRules[0].rel = 'AND';
        renderRows();
      });
    });
  }
  renderRows();

  document.getElementById('ca-rule-add').onclick = () => {
    workingRules.push({ label: '', metric: '', op: '>=', value: '', rel: 'AND' });
    renderRows();
  };

  document.getElementById('ca-criteria-close').onclick = closeModal;
  document.getElementById('ca-criteria-cancel').onclick = closeModal;
  document.getElementById('ca-criteria-backdrop').addEventListener('click', (e) => {
    if (e.target.id === 'ca-criteria-backdrop') closeModal();
  });
  document.getElementById('ca-criteria-save').onclick = async () => {
    const btn = document.getElementById('ca-criteria-save');
    btn.disabled = true;
    try {
      // Re-group the linear row list back into {or:[...]} groups using the rel markers.
      const rules = [];
      workingRules.forEach((r) => {
        if (!r.metric || !r.op) return;
        const cleaned = { metric: r.metric.trim(), op: r.op, label: (r.label || '').trim() || r.metric.trim() };
        if (r.op !== 'flagAbsent' && r.op !== 'flagPresent') cleaned.value = Number(r.value);
        if (r.rel === 'OR' && rules.length) {
          const last = rules[rules.length - 1];
          if (last.or) last.or.push(cleaned);
          else rules[rules.length - 1] = { or: [last, cleaned] };
        } else {
          rules.push(cleaned);
        }
      });
      await api('/api/category-criteria', {
        method: 'POST',
        body: JSON.stringify({
          position,
          criteriaText: document.getElementById('ca-c-text').value,
          rules,
        }),
      });
      closeModal();
      showToast('Критерії збережено.');
      await refreshCategoryAnalysisData();
    } catch (e) {
      document.getElementById('ca-criteria-error').textContent = e.message;
      btn.disabled = false;
    }
  };
}

function renderCategoryAnalysisKpis(summary) {
  const cat1Pct = summary.total ? Math.round((summary.category1 / summary.total) * 1000) / 10 : null;
  const cat2Pct = summary.total ? Math.round((summary.category2 / summary.total) * 1000) / 10 : null;
  const tiles = [
    { label: 'Усього співробітників', value: fmtNum(summary.total), accent: '' },
    { label: 'Категорія 1', value: `${fmtNum(summary.category1)} (${fmtPct(cat1Pct)})`, accent: '' },
    { label: 'Категорія 2', value: `${fmtNum(summary.category2)} (${fmtPct(cat2Pct)})`, accent: '' },
    { label: 'Середній бал тестів', value: fmtPct(summary.avgTests), accent: accentOf(summary.avgTests) },
    { label: 'Новачки цього кварталу', value: `${fmtNum(summary.newcomers)} (${fmtPct(summary.newcomersPct)})`, accent: '' },
  ];
  document.getElementById('ca-kpi-grid').innerHTML = tiles.map((tl) => `
    <div class="kpi-tile ${tl.accent ? `accent-${tl.accent}` : ''}">
      <div class="kpi-value">${tl.value}</div>
      <div class="kpi-label">${escapeHtml(tl.label)}</div>
    </div>`).join('');
}

// Two different reasons a category-2 person can show no fail reason:
// the position has no criteria configured at all ("критерії не
// задані", literally true), or criteria ARE configured but none of
// them are formally violated for these specific people — the real
// cause (a subjective RC call, something outside the tracked columns)
// just isn't one of the conditions we check. Conflating the two used to
// say "критерії не задані" even for positions with criteria filled in,
// which misled you into thinking nothing was set up.
function categoryReasonsText(hasCriteria, category2, failReasons) {
  if (failReasons.length) return failReasons.map((f) => `${escapeHtml(f.reason)} — ${f.count}`).join(', ');
  if (!category2) return '<span class="muted">—</span>';
  return hasCriteria
    ? '<span class="muted" title="Критерії для цієї посади задані, але формально жодну з них не порушено — причина поза списком умов (напр. рішення керівника).">не за заданими критеріями</span>'
    : '<span class="muted">критерії не задані</span>';
}

function renderCategoryAnalysisByRegion(regions) {
  const table = document.getElementById('ca-regions-table');
  const hasCriteria = !!state._caHasCriteria;
  table.innerHTML = `
    <thead><tr><th>Регіон</th><th>Усього</th><th>Категорія 1</th><th>Середній тест</th><th>Проблемні зони (категорія 2)</th></tr></thead>
    <tbody>${regions.map((r, i) => {
      const cat1Pct = r.total ? Math.round((r.category1 / r.total) * 1000) / 10 : null;
      const reasons = categoryReasonsText(hasCriteria, r.category2, r.failReasons);
      return `
      <tr class="row-clickable" data-idx="${i}">
        <td>${escapeHtml(r.region)}</td>
        <td>${fmtNum(r.total)}</td>
        <td>${progressCellHtml(cat1Pct)}</td>
        <td>${progressCellHtml(r.avgTests)}</td>
        <td>${reasons}</td>
      </tr>`;
    }).join('') || `<tr><td colspan="5" class="muted">Немає даних</td></tr>`}</tbody>
  `;
  table.querySelectorAll('tbody tr[data-idx]').forEach((tr) => {
    const r = regions[Number(tr.dataset.idx)];
    tr.addEventListener('click', () => openCategoryRegionStoresModal(r));
  });
}

async function openCategoryRegionStoresModal(region) {
  const { categoryReportId, withApprovals } = state.categoryAnalysis;
  const root = document.getElementById('modal-root');
  root.innerHTML = `
    <div class="modal-backdrop" id="ca-stores-backdrop">
      <div class="modal" style="max-width:1040px;">
        <button class="modal-close" id="ca-stores-close">✕</button>
        <h2>${escapeHtml(region.region)}</h2>
        <p class="modal-subtitle">Усього ${fmtNum(region.total)} · Категорія 1 — ${fmtPct(region.total ? Math.round((region.category1 / region.total) * 1000) / 10 : null)}</p>
        <div class="table-scroll"><table class="data-table" id="ca-stores-table">
          <tbody><tr><td class="muted">Завантаження…</td></tr></tbody>
        </table></div>
      </div>
    </div>
  `;
  document.getElementById('ca-stores-close').onclick = closeModal;
  document.getElementById('ca-stores-backdrop').addEventListener('click', (e) => {
    if (e.target.id === 'ca-stores-backdrop') closeModal();
  });
  const data = await api(`/api/category-report-by-store?${qs({ categoryReportId, region: region.region, withApprovals: withApprovals ? '1' : '0' })}`);
  const stores = data.stores || [];
  const table = document.getElementById('ca-stores-table');
  if (table) {
    table.innerHTML = `
      <thead><tr>
        <th>Магазин</th><th>Усього</th><th>Категорія 1</th><th>Категорія 2</th><th>Середній тест</th>
        <th>Проблемні зони</th>
      </tr></thead>
      <tbody>${stores.map((s) => {
        const cat1Pct = s.total ? Math.round((s.category1 / s.total) * 1000) / 10 : null;
        const reasons = categoryReasonsText(!!state._caHasCriteria, s.category2, s.failReasons);
        return `
        <tr>
          <td>${escapeHtml(s.store)}</td>
          <td>${fmtNum(s.total)}</td>
          <td>${progressCellHtml(cat1Pct)}</td>
          <td>${fmtNum(s.category2)}</td>
          <td>${progressCellHtml(s.avgTests)}</td>
          <td>${reasons}</td>
        </tr>`;
      }).join('') || `<tr><td colspan="6" class="muted">Немає даних</td></tr>`}</tbody>
    `;
  }
}

function renderCategoryAnalysisPeopleTable() {
  const rows = state._caPeople || [];
  const key = 'ca-people';
  const table = document.getElementById('ca-people-table');
  const pageRows = pageSlice(key, rows);
  table.innerHTML = `
    <thead><tr><th>ПІБ</th><th>Регіон</th><th>Магазин</th><th>Розрахована</th><th>Побажання РК</th><th>Погоджено</th><th>Фінальна</th><th>Тести</th><th>Чому не 1 категорія (розрахунок)</th></tr></thead>
    <tbody>${pageRows.map((p) => {
      const confirmedBadge = p.confirmed === 'Так'
        ? '<span class="badge status-good">Так</span>'
        : (p.rkWish ? '<span class="badge status-orange">Ні</span>' : '—');
      const changed = p.effectiveCategory !== p.potentialCategory;
      const newcomerBadge = p.isNewcomer
        ? ` <span class="badge status-yellow" title="${p.hireDate ? `Прийнятий ${escapeHtml(p.hireDate)}` : 'Новачок цього кварталу'}">новачок</span>`
        : '';
      return `
      <tr>
        <td>${escapeHtml(p.name)}${newcomerBadge}</td>
        <td>${escapeHtml(p.region)}</td>
        <td>${escapeHtml(p.store)}</td>
        <td>${fmtNum(p.potentialCategory)}</td>
        <td>${p.rkWish ? escapeHtml(p.rkWish) + (p.rkComment ? ` <span class="muted" title="${escapeHtml(p.rkComment)}">(коментар)</span>` : '') : '—'}</td>
        <td>${confirmedBadge}</td>
        <td>${changed ? `<strong>${fmtNum(p.effectiveCategory)}</strong>` : fmtNum(p.effectiveCategory)}</td>
        <td>${progressCellHtml(p.tests)}</td>
        <td>${p.failedCriteria.length ? p.failedCriteria.map((f) => `<span class="badge status-orange">${escapeHtml(f)}</span>`).join(' ') : '—'}</td>
      </tr>`;
    }).join('') || `<tr><td colspan="9" class="muted">Немає даних за цим фільтром</td></tr>`}</tbody>
  `;
  const hint = document.getElementById('ca-count-hint');
  if (hint) hint.textContent = `Показано ${rows.length} співробітників.`;
  const pager = document.getElementById('ca-people-pagination');
  pager.innerHTML = paginationBarHtml(key, rows.length);
  wirePagination(pager, key, renderCategoryAnalysisPeopleTable);
}

// Same self-contained export pattern as the director/lesson reports, but
// this one also bakes in the position's criteria rules and every raw
// metric per person, plus a JS port of the fail-reason engine — so the
// region filter AND the "з/без погоджень" toggle both keep working fully
// offline, not just a frozen snapshot of today's view.
async function downloadCategoryAnalysisHtml() {
  const { categoryReportId, reports } = state.categoryAnalysis;
  const report = reports.find((r) => r.id === categoryReportId);
  if (!report) return;
  const btn = document.getElementById('ca-download-html');
  if (btn) { btn.disabled = true; btn.textContent = 'Готую файл…'; }
  try {
    const [raw, css, logoDataUrl, comfySemiBold, ptRegular, ptMedium, ptBold] = await Promise.all([
      api(`/api/category-report-raw?${qs({ categoryReportId })}`),
      fetch('static/css/style.css').then((r) => r.text()).catch(() => ''),
      fetchAsDataUrl('/static/assets/logo_green.png'),
      fetchAsDataUrl('/static/fonts/ComfySemiBold/Comfy-Semi-Bold.woff2'),
      fetchAsDataUrl('/static/fonts/PTRootUI/PT-Root-UI-Regular.woff2'),
      fetchAsDataUrl('/static/fonts/PTRootUI/PT-Root-UI-Medium.woff2'),
      fetchAsDataUrl('/static/fonts/PTRootUI/PT-Root-UI-Bold.woff2'),
    ]);
    const fontCss = `
@font-face { font-family: 'Comfy Semi-Bold'; src: url('${comfySemiBold}') format('woff2'); font-weight: 600; font-style: normal; }
@font-face { font-family: 'PT Root UI'; src: url('${ptRegular}') format('woff2'); font-weight: 400; font-style: normal; }
@font-face { font-family: 'PT Root UI'; src: url('${ptMedium}') format('woff2'); font-weight: 500; font-style: normal; }
@font-face { font-family: 'PT Root UI'; src: url('${ptBold}') format('woff2'); font-weight: 700; font-style: normal; }
`;
    const inlinedCss = fontCss + css.replace(/@font-face\s*\{[^}]*\}/g, '');
    const title = `Аналіз категорій — ${report.position}, ${report.periodLabel}`;
    const dataJson = JSON.stringify(raw).replace(/<\/script/gi, '<\\/script');
    const html = buildCategoryAnalysisExportHtml({ title, css: inlinedCss, logoDataUrl, dataJson });
    const blob = new Blob([html], { type: 'text/html' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Аналіз категорій - ${report.position} (${report.periodLabel}).html`.replace(/[\\/:*?"<>|]/g, '_');
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  } catch (e) {
    showToast(`Не вдалося згенерувати файл: ${e.message}`, true);
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = 'Завантажити HTML'; }
  }
}

function buildCategoryAnalysisExportHtml({ title, css, logoDataUrl, dataJson }) {
  return `<!doctype html>
<html lang="uk"><head><meta charset="utf-8">
<title>${escapeHtml(title)}</title>
<style>${css}
body { background: var(--color-bg); padding: 24px; }
</style>
</head><body>
<noscript><p style="padding:20px;background:#fff2f0;color:#b42318;border-radius:8px;">Цей файл показує дані лише з увімкненим JavaScript — відкрийте його у звичайному браузері (Chrome, Edge, Safari) з дозволеним виконанням скриптів.</p></noscript>
<div class="top-bar" style="margin-bottom:20px;">
  <div class="brand">
    ${logoDataUrl ? `<img class="logo" src="${logoDataUrl}" alt="COMFY">` : ''}
    <div>
      <div class="brand-title">${escapeHtml(title)}</div>
      <div class="brand-subtitle">Знято ${new Date().toLocaleDateString('uk-UA')} · офлайн-знімок, фільтри працюють без інтернету</div>
    </div>
  </div>
</div>
<div class="filters" id="x-filters">
  <div class="filter-field">
    <label>Регіон</label>
    <select id="x-region"><option value="">Уся мережа</option></select>
  </div>
  <div class="filter-field" style="min-width:260px;">
    <label>Категорія</label>
    <select id="x-approvals">
      <option value="0" selected>Розрахована (без погоджень РК)</option>
      <option value="1">Фінальна (з погодженими побажаннями РК)</option>
    </select>
  </div>
</div>
<div class="grid-2">
  <div class="card" id="x-criteria-card"></div>
  <div class="card" id="x-bottlenecks-card"></div>
</div>
<div class="kpi-grid" id="x-kpi"></div>
<div class="card">
  <h3>🗺 По регіонах</h3>
  <p class="field-hint">Завжди всі регіони, незалежно від фільтра вище. Клік по регіону — розбивка по магазинах.</p>
  <div class="table-scroll"><table class="data-table" id="x-regions"></table></div>
</div>
<div class="card">
  <h3>👥 Співробітники</h3>
  <p class="field-hint" id="x-count-hint"></p>
  <div class="table-scroll"><table class="data-table" id="x-people"></table></div>
</div>
<div id="x-modal-root"></div>
<script>
'use strict';
const DATA = ${dataJson};
const PEOPLE = DATA.people;
const RULES = DATA.rules || [];

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}
function fmtNum(v) { return v === null || v === undefined || Number.isNaN(v) ? '—' : String(v); }
function fmtPct(v) { return v === null || v === undefined || Number.isNaN(v) ? '—' : (Math.round(v * 10) / 10).toFixed(1).replace('.', ',') + '%'; }
function bucket(v) {
  if (v === null || v === undefined || Number.isNaN(v)) return 'none';
  if (v >= 80) return 'good'; if (v >= 60) return 'yellow'; return 'red';
}
function progressCell(v) {
  const pct = Math.max(0, Math.min(100, v || 0));
  return '<div class="progress-cell"><div class="progress-bar-track"><div class="progress-bar-fill fill-' + bucket(v) + '" style="width:' + pct + '%"></div></div><div class="value">' + fmtPct(v) + '</div></div>';
}

const RULE_OP_LABELS = { '>=': 'не менше', '<=': 'не більше', '>': 'більше', '<': 'менше', '==': 'дорівнює', flagAbsent: 'немає позначки', flagPresent: 'є позначка' };
function ruleOpText(r) {
  const label = RULE_OP_LABELS[r.op] || r.op;
  return (r.op === 'flagAbsent' || r.op === 'flagPresent') ? label : label + ' ' + r.value;
}
function ruleLabel(r) { return r.label || r.metric || ''; }
function categoryReasonsText(category2, failReasons) {
  if (failReasons.length) return failReasons.map((f) => esc(f.reason) + ' \\u2014 ' + f.count).join(', ');
  if (!category2) return '<span class="muted">\\u2014</span>';
  return RULES.length
    ? '<span class="muted" title="Критерії для цієї посади задані, але формально жодну з них не порушено \\u2014 причина поза списком умов (напр. рішення керівника).">не за заданими критеріями</span>'
    : '<span class="muted">критерії не задані</span>';
}

function metricOf(person, metricKey) {
  if (metricKey === 'Тести') return { raw: person.tests == null ? '' : String(person.tests), value: person.tests };
  return (person.metrics && person.metrics[metricKey]) || { raw: '', value: null };
}
function rulePasses(rule, person) {
  const m = metricOf(person, rule.metric);
  if (rule.op === 'flagAbsent' || rule.op === 'flagPresent') {
    const present = (m.value !== null && m.value !== undefined) ? (m.value !== 0) : !!m.raw;
    return rule.op === 'flagAbsent' ? !present : present;
  }
  const val = m.value;
  if (val === null || val === undefined) return true;
  const t = rule.value;
  switch (rule.op) {
    case '>=': return val >= t;
    case '<=': return val <= t;
    case '>': return val > t;
    case '<': return val < t;
    case '==': return val === t;
    default: return true;
  }
}
function failedCriteria(person) {
  const failed = [];
  RULES.forEach((entry) => {
    if (entry.or) {
      if (!entry.or.some((r) => rulePasses(r, person))) failed.push(entry.or.map(ruleLabel).join(' ЧИ '));
    } else if (!rulePasses(entry, person)) {
      failed.push(ruleLabel(entry));
    }
  });
  return failed;
}
function effectiveCategory(person, withApprovals) {
  if (withApprovals && person.confirmed === 'Так' && person.rkWish) {
    const n = parseFloat(person.rkWish);
    if (!Number.isNaN(n)) return n;
  }
  return person.potentialCategory;
}

function renderCriteriaCard() {
  const el = document.getElementById('x-criteria-card');
  const rulesRows = [];
  RULES.forEach((entry) => {
    if (entry.or) {
      entry.or.forEach((r, j) => {
        if (j > 0) rulesRows.push('<tr><td colspan="2" class="muted" style="text-align:center;">ЧИ</td></tr>');
        rulesRows.push('<tr><td>' + esc(ruleLabel(r)) + '</td><td>' + esc(ruleOpText(r)) + '</td></tr>');
      });
    } else {
      rulesRows.push('<tr><td>' + esc(ruleLabel(entry)) + '</td><td>' + esc(ruleOpText(entry)) + '</td></tr>');
    }
  });
  el.innerHTML =
    '<h3>📋 Умови категоризації — ' + esc(DATA.position) + '</h3>' +
    '<p style="white-space:pre-wrap; margin:0;">' + esc(DATA.criteriaText) + '</p>' +
    (rulesRows.length ? '<div class="table-scroll"><table class="data-table" style="margin-top:12px;"><thead><tr><th>Критерій</th><th>Умова</th></tr></thead><tbody>' + rulesRows.join('') + '</tbody></table></div>' : '');
}

function regionStats(rows, withApprovals) {
  const map = {};
  rows.forEach((p) => {
    if (!p.region) return;
    const b = map[p.region] || (map[p.region] = { region: p.region, total: 0, category1: 0, category2: 0, testsSum: 0, testsCount: 0, failReasons: {} });
    b.total++;
    const eff = effectiveCategory(p, withApprovals);
    if (eff === 1) b.category1++; else if (eff === 2) b.category2++;
    b.testsSum += (p.tests || 0); b.testsCount++;
    if (p.potentialCategory === 2) {
      failedCriteria(p).forEach((reason) => { b.failReasons[reason] = (b.failReasons[reason] || 0) + 1; });
    }
  });
  return Object.values(map).map((b) => ({
    region: b.region, total: b.total, category1: b.category1, category2: b.category2,
    avgTests: b.testsCount ? Math.round(b.testsSum / b.testsCount * 10) / 10 : null,
    failReasons: Object.entries(b.failReasons).map(([reason, count]) => ({ reason, count })).sort((a, b2) => b2.count - a.count),
  })).sort((a, b) => (b.total ? b.category2 / b.total : 0) - (a.total ? a.category2 / a.total : 0));
}

function storeStats(region, withApprovals) {
  const map = {};
  PEOPLE.filter((p) => p.region === region && p.store).forEach((p) => {
    const b = map[p.store] || (map[p.store] = { store: p.store, total: 0, category1: 0, category2: 0, testsSum: 0, testsCount: 0, failReasons: {} });
    b.total++;
    const eff = effectiveCategory(p, withApprovals);
    if (eff === 1) b.category1++; else if (eff === 2) b.category2++;
    b.testsSum += (p.tests || 0); b.testsCount++;
    if (p.potentialCategory === 2) {
      failedCriteria(p).forEach((reason) => { b.failReasons[reason] = (b.failReasons[reason] || 0) + 1; });
    }
  });
  return Object.values(map).map((b) => ({
    store: b.store, total: b.total, category1: b.category1, category2: b.category2,
    avgTests: b.testsCount ? Math.round(b.testsSum / b.testsCount * 10) / 10 : null,
    failReasons: Object.entries(b.failReasons).map(([reason, count]) => ({ reason, count })).sort((a, b2) => b2.count - a.count),
  })).sort((a, b) => (b.total ? b.category2 / b.total : 0) - (a.total ? a.category2 / a.total : 0));
}

function closeXModal() { document.getElementById('x-modal-root').innerHTML = ''; }
function openStoreModal(regionRow, withApprovals) {
  const stores = storeStats(regionRow.region, withApprovals);
  const cat1Pct = regionRow.total ? Math.round(regionRow.category1 / regionRow.total * 1000) / 10 : null;
  document.getElementById('x-modal-root').innerHTML =
    '<div class="modal-backdrop" id="x-store-backdrop"><div class="modal" style="max-width:860px;">' +
    '<button class="modal-close" id="x-store-close">\\u2715</button>' +
    '<h2>' + esc(regionRow.region) + '</h2>' +
    '<p class="modal-subtitle">Усього ' + fmtNum(regionRow.total) + ' \\u00b7 Категорія 1 \\u2014 ' + fmtPct(cat1Pct) + '</p>' +
    '<div class="table-scroll"><table class="data-table"><thead><tr><th>Магазин</th><th>Усього</th><th>Категорія 1</th><th>Категорія 2</th><th>Середній тест</th><th>Проблемні зони</th></tr></thead><tbody>' +
    (stores.map((s) => {
      const p1 = s.total ? Math.round(s.category1 / s.total * 1000) / 10 : null;
      const reasons = categoryReasonsText(s.category2, s.failReasons);
      return '<tr><td>' + esc(s.store) + '</td><td>' + fmtNum(s.total) + '</td><td>' + progressCell(p1) + '</td><td>' + fmtNum(s.category2) + '</td><td>' + progressCell(s.avgTests) + '</td><td>' + reasons + '</td></tr>';
    }).join('') || '<tr><td colspan="6" class="muted">Немає даних</td></tr>') +
    '</tbody></table></div></div></div>';
  document.getElementById('x-store-close').onclick = closeXModal;
  document.getElementById('x-store-backdrop').addEventListener('click', (e) => { if (e.target.id === 'x-store-backdrop') closeXModal(); });
}

function renderBottlenecks(regions, selectedRegion) {
  const el = document.getElementById('x-bottlenecks-card');
  let reasons, scopeLabel;
  if (selectedRegion) {
    const r = regions.find((x) => x.region === selectedRegion);
    reasons = r ? r.failReasons : [];
    scopeLabel = esc(selectedRegion);
  } else {
    const totals = {};
    regions.forEach((r) => { r.failReasons.forEach((f) => { totals[f.reason] = (totals[f.reason] || 0) + f.count; }); });
    reasons = Object.entries(totals).map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count);
    scopeLabel = 'уся мережа';
  }
  el.innerHTML = '<h3>⚠️ Вузькі місця \\u2014 ' + scopeLabel + '</h3>' +
    '<p class="field-hint">За якою умовою найчастіше не вистачає до 1 категорії (незалежно від погоджень РК).</p>' +
    (reasons.length ? '<ul class="bottleneck-list">' + reasons.slice(0, 6).map((f) => '<li><span>' + esc(f.reason) + '</span><strong>' + fmtNum(f.count) + '</strong></li>').join('') + '</ul>'
      : '<p class="muted">Немає даних.</p>');
}

function renderRegions(regions, withApprovals) {
  document.getElementById('x-regions').innerHTML =
    '<thead><tr><th>Регіон</th><th>Усього</th><th>Категорія 1</th><th>Середній тест</th><th>Проблемні зони (категорія 2)</th></tr></thead><tbody>' +
    (regions.map((r, i) => {
      const cat1Pct = r.total ? Math.round(r.category1 / r.total * 1000) / 10 : null;
      const reasonsText = categoryReasonsText(r.category2, r.failReasons);
      return '<tr class="row-clickable" data-idx="' + i + '"><td>' + esc(r.region) + '</td><td>' + fmtNum(r.total) + '</td><td>' + progressCell(cat1Pct) + '</td><td>' + progressCell(r.avgTests) + '</td><td>' + reasonsText + '</td></tr>';
    }).join('') || '<tr><td colspan="5" class="muted">Немає даних</td></tr>') + '</tbody>';
  document.querySelectorAll('#x-regions tbody tr[data-idx]').forEach((tr) => {
    const r = regions[Number(tr.dataset.idx)];
    tr.addEventListener('click', () => openStoreModal(r, withApprovals));
  });
}

function renderPeople(rows) {
  const sorted = [...rows].sort((a, b) => (b.potentialCategory - a.potentialCategory) || ((a.tests || 0) - (b.tests || 0)));
  document.getElementById('x-people').innerHTML =
    '<thead><tr><th>ПІБ</th><th>Регіон</th><th>Магазин</th><th>Розрахована</th><th>Побажання РК</th><th>Погоджено</th><th>Фінальна</th><th>Тести</th><th>Чому не 1 категорія (розрахунок)</th></tr></thead><tbody>' +
    (sorted.map((p) => {
      const confirmedBadge = p.confirmed === 'Так' ? '<span class="badge status-good">Так</span>' : (p.rkWish ? '<span class="badge status-orange">Ні</span>' : '\\u2014');
      const changed = p._eff !== p.potentialCategory;
      const newcomerBadge = p.isNewcomer ? ' <span class="badge status-yellow" title="' + (p.hireDate ? 'Прийнятий ' + esc(p.hireDate) : 'Новачок цього кварталу') + '">новачок</span>' : '';
      const reasons = p._failed.length ? p._failed.map((f) => '<span class="badge status-orange">' + esc(f) + '</span>').join(' ') : '\\u2014';
      return '<tr><td>' + esc(p.name) + newcomerBadge + '</td><td>' + esc(p.region) + '</td><td>' + esc(p.store) + '</td><td>' + fmtNum(p.potentialCategory) + '</td>' +
        '<td>' + (p.rkWish ? esc(p.rkWish) + (p.rkComment ? ' <span class="muted" title="' + esc(p.rkComment) + '">(коментар)</span>' : '') : '\\u2014') + '</td>' +
        '<td>' + confirmedBadge + '</td><td>' + (changed ? '<strong>' + fmtNum(p._eff) + '</strong>' : fmtNum(p._eff)) + '</td>' +
        '<td>' + progressCell(p.tests) + '</td><td>' + reasons + '</td></tr>';
    }).join('') || '<tr><td colspan="9" class="muted">Немає даних за цим фільтром</td></tr>') + '</tbody>';
  document.getElementById('x-count-hint').textContent = 'Показано ' + sorted.length + ' співробітників.';
}

function renderKpi(rows, withApprovals) {
  const total = rows.length;
  const cat1 = rows.filter((p) => p._eff === 1).length;
  const cat2 = rows.filter((p) => p._eff === 2).length;
  const testsArr = rows.map((p) => p.tests).filter((v) => v !== null && v !== undefined);
  const avgTests = testsArr.length ? testsArr.reduce((a, b) => a + b, 0) / testsArr.length : null;
  const newcomers = rows.filter((p) => p.isNewcomer).length;
  const cat1Pct = total ? Math.round(cat1 / total * 1000) / 10 : null;
  const cat2Pct = total ? Math.round(cat2 / total * 1000) / 10 : null;
  const newcomersPct = total ? Math.round(newcomers / total * 1000) / 10 : null;
  const tiles = [
    ['Усього співробітників', fmtNum(total), ''],
    ['Категорія 1', fmtNum(cat1) + ' (' + fmtPct(cat1Pct) + ')', ''],
    ['Категорія 2', fmtNum(cat2) + ' (' + fmtPct(cat2Pct) + ')', ''],
    ['Середній бал тестів', fmtPct(avgTests), avgTests === null ? 'accent-muted' : 'accent-' + (bucket(avgTests) === 'good' ? 'green' : bucket(avgTests))],
    ['Новачки цього кварталу', fmtNum(newcomers) + ' (' + fmtPct(newcomersPct) + ')', ''],
  ];
  document.getElementById('x-kpi').innerHTML = tiles.map((t) =>
    '<div class="kpi-tile ' + t[2] + '"><div class="kpi-value">' + t[1] + '</div><div class="kpi-label">' + esc(t[0]) + '</div></div>'
  ).join('');
}

function render() {
  const region = document.getElementById('x-region').value;
  const withApprovals = document.getElementById('x-approvals').value === '1';
  PEOPLE.forEach((p) => { p._eff = effectiveCategory(p, withApprovals); p._failed = p.potentialCategory === 2 ? failedCriteria(p) : []; });
  const filtered = region ? PEOPLE.filter((p) => p.region === region) : PEOPLE;
  const regions = regionStats(PEOPLE, withApprovals);
  renderKpi(filtered, withApprovals);
  renderBottlenecks(regions, region);
  renderRegions(regions, withApprovals);
  renderPeople(filtered);
  closeXModal();
}

function populateFilters() {
  const regionSelect = document.getElementById('x-region');
  const regions = [...new Set(PEOPLE.map((p) => p.region).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'uk'));
  regionSelect.innerHTML = '<option value="">Уся мережа</option>' + regions.map((r) => '<option value="' + esc(r) + '">' + esc(r) + '</option>').join('');
  regionSelect.addEventListener('change', render);
  document.getElementById('x-approvals').addEventListener('change', render);
}

renderCriteriaCard();
populateFilters();
render();
</script>
</body></html>`;
}

/* ===================== «Доступ»: who gets in through Feed ===================== */
const ACCESS_FIELDS = { mag: 'Відділ', reg: 'Управління', position: 'Посада', tab: 'Таб. №', login: 'Логін Feed' };
const ACCESS_ROLES = { admin_all: 'Адмін усіх напрямів', admin: 'Адмін', hr: 'Регіональна команда', kc_lead: 'Керівник навчання КЦ', kc: 'Навчання КЦ', hr_kc: 'HR КЦ', none: 'Без доступу' }; // 'hr' — the role code
// «Журнал» (see AUDIT in app.py): every change on the dashboard, filterable
// by person, section and period.
let accessTab = 'rules';
const auditFilter = { who: '', section: '', days: '30' };
async function renderAuditLog() {
  const box = document.getElementById('ac-pane-log');
  if (!box) return;
  const q = new URLSearchParams(Object.entries(auditFilter).filter(([, v]) => v));
  let data;
  try { data = await api(`/api/access-audit?${q}`); } catch (e) { box.innerHTML = `<div class="error-text">${escapeHtml(e.message)}</div>`; return; }
  const fmtAt = (v) => new Date(v).toLocaleString('uk-UA', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const sel = (id, label, opts) => `<div class="filter-field"><label for="${id}">${label}</label><select id="${id}">${opts}</select></div>`;
  const o = (v, t, cur) => `<option value="${escapeHtml(v)}" ${v === cur ? 'selected' : ''}>${escapeHtml(t)}</option>`;
  box.innerHTML = `
    <div class="filters" style="margin:0 0 12px;">
      ${sel('au-who', 'Співробітник', o('', 'Усі', auditFilter.who) + data.people.map((p) => o(p.key, `${p.fio || p.key}${p.position ? ' · ' + p.position : ''} (${p.n})`, auditFilter.who)).join(''))}
      ${sel('au-section', 'Розділ', o('', 'Усі', auditFilter.section) + data.sections.map((x) => o(x, x, auditFilter.section)).join(''))}
      ${sel('au-days', 'Період', [['1', 'Сьогодні'], ['7', '7 днів'], ['30', '30 днів'], ['', 'Усе']].map(([v, t]) => o(v, t, auditFilter.days)).join(''))}
    </div>
    <div class="table-scroll" style="max-height:460px;"><table class="data-table audit-table"><thead><tr><th>Коли</th><th style="min-width:280px;">Хто</th><th>Розділ</th><th>Дія</th><th>Деталі</th></tr></thead>
      <tbody>${data.rows.map((r) => `<tr><td style="white-space:nowrap;">${fmtAt(r.at)}</td>
        <td>${escapeHtml(r.fio || r.login || '')}<div class="muted">${escapeHtml(r.position || '')}</div>${r.login || r.tab ? `<div class="muted" style="font-size:12px;">${[r.login ? `логін ${escapeHtml(r.login)}` : '', r.tab ? `таб. № ${escapeHtml(r.tab)}` : ''].filter(Boolean).join(' · ')}</div>` : ''}${r.mag || r.reg ? `<div class="muted" style="font-size:12px;">${[r.mag, r.reg].filter(Boolean).map(escapeHtml).join(' · ')}</div>` : ''}</td>
        <td>${escapeHtml(r.section)}</td>
        <td class="${/Немає доступу|Невдала/.test(r.action) ? 'error-text' : ''}"><b>${escapeHtml(r.action)}</b></td>
        <td>${escapeHtml(r.details || '')}</td></tr>`).join('') || '<tr><td class="muted" colspan="5">За цими фільтрами записів немає</td></tr>'}</tbody></table></div>
    <div class="field-hint">Показано ${data.rows.length}${data.rows.length >= 500 ? ' останніх' : ''} записів. Записуються лише зміни: входи, оновлення з Feed, завантаження, кадровий резерв і потенційні, налаштування LH, доступ.</div>`;
  [['au-who', 'who'], ['au-section', 'section'], ['au-days', 'days']].forEach(([id, k]) => {
    document.getElementById(id).onchange = (e) => { auditFilter[k] = e.target.value; renderAuditLog(); };
  });
}

async function openAccessModal() {
  const root = document.getElementById('modal-root');
  let data;
  try { data = await api('/api/access'); } catch (e) { showToast(e.message, true); return; }
  const fmtAt = (s) => (s ? new Date(s).toLocaleString('uk-UA', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');
  const opt = (dict, cur) => Object.entries(dict).map(([k, v]) => `<option value="${k}" ${k === cur ? 'selected' : ''}>${v}</option>`).join('');
  const ruleRow = (r) => `<tr data-id="${r.id || ''}">
      <td><select class="ac-role">${opt(ACCESS_ROLES, r.role || 'hr')}</select></td>
      <td><select class="ac-field">${opt(ACCESS_FIELDS, r.field || 'position')}</select></td>
      <td><select class="ac-op"><option value="contains" ${r.op !== 'equals' ? 'selected' : ''}>містить</option><option value="equals" ${r.op === 'equals' ? 'selected' : ''}>дорівнює</option></select></td>
      <td><input type="text" class="ac-val" value="${escapeHtml(r.value || '')}" style="width:100%;"></td>
      <td><input type="text" class="ac-label" value="${escapeHtml(r.label || '')}" placeholder="підпис" style="width:100%;"></td>
      <td style="white-space:nowrap;"><button class="btn btn-secondary btn-sm ac-save" disabled>Зберегти</button> ${r.id ? '<button class="btn btn-secondary btn-sm ac-del" title="Видалити правило">✕</button>' : ''}</td></tr>`;
  root.innerHTML = `
    <div class="modal-backdrop"><div class="modal" style="max-width:1100px;">
      <button class="modal-close" id="ac-close">✕</button>
      <h2>👥 Доступ</h2>
      <div class="position-switch" id="ac-tabs">
        <button class="position-chip ${accessTab === 'rules' ? 'active' : ''}" data-pane="rules">Правила</button>
        <button class="position-chip ${accessTab === 'log' ? 'active' : ''}" data-pane="log">Журнал</button>
      </div>
      <div id="ac-pane-rules">
      <p class="modal-subtitle">Вхід — логіном і паролем Feed. Роль визначають правила за профілем Feed: відділ, управління, посада, таб. № або логін. Якщо людина підходить під кілька правил: «Без доступу» сильніше за все (так можна закрити вхід окремій людині за таб. №), далі Адмін усіх напрямів (змінює і роздріб, і КЦ; KPI – лише перегляд), далі Адмін (роздріб; КЦ – лише перегляд, без KPI КЦ), далі Керівник навчання КЦ і Навчання КЦ (КЦ; роздріб – лише перегляд, без KPI роздрібу; цілі KPI КЦ змінює лише керівник), далі HR КЦ (звіти КЦ без KPI, потенційні й коментарі в резерві КЦ), далі Регіональна команда. Не підійшло жодне — доступу немає. Правила перевіряються при кожному вході.</p>
      <h3>Правила</h3>
      <div class="table-scroll"><table class="data-table" id="ac-rules"><thead><tr><th>Роль</th><th>Поле Feed</th><th>Умова</th><th>Значення</th><th>Підпис</th><th></th></tr></thead>
        <tbody>${data.rules.map(ruleRow).join('')}${ruleRow({})}</tbody></table></div>
      <div id="ac-error" class="error-text"></div>
      </div>
      <div id="ac-pane-log" hidden></div>
    </div></div>`;
  document.getElementById('ac-close').onclick = closeModal;
  const showPane = (pane) => {
    accessTab = pane;
    document.querySelectorAll('#ac-tabs .position-chip').forEach((b) => b.classList.toggle('active', b.dataset.pane === pane));
    document.getElementById('ac-pane-rules').hidden = pane !== 'rules';
    document.getElementById('ac-pane-log').hidden = pane !== 'log';
    if (pane === 'log') renderAuditLog();
  };
  document.getElementById('ac-tabs').onclick = (e) => { const b = e.target.closest('[data-pane]'); if (b) showPane(b.dataset.pane); };
  showPane(accessTab);
  // «Зберегти» wakes up only in the row that was changed
  document.getElementById('ac-rules').addEventListener('input', (ev) => {
    const b = ev.target.closest('tr').querySelector('.ac-save');
    b.disabled = false; b.classList.replace('btn-secondary', 'btn-primary');
  });
  document.getElementById('ac-rules').addEventListener('click', async (ev) => {
    const tr = ev.target.closest('tr');
    try {
      if (ev.target.closest('.ac-save')) {
        await api('/api/access-rules', { method: 'POST', body: JSON.stringify({ id: tr.dataset.id || null,
          role: tr.querySelector('.ac-role').value, field: tr.querySelector('.ac-field').value, op: tr.querySelector('.ac-op').value,
          value: tr.querySelector('.ac-val').value, label: tr.querySelector('.ac-label').value }) });
        showToast('Правило збережено'); await openAccessModal();
      } else if (ev.target.closest('.ac-del')) {
        if (!confirm('Видалити правило?')) return;
        await api(`/api/access-rules/${tr.dataset.id}`, { method: 'DELETE' });
        await openAccessModal();
      }
    } catch (e) { document.getElementById('ac-error').textContent = e.message; }
  });
}

/* ===================== init ===================== */

function bindTopActions() {
  document.getElementById('login-submit').addEventListener('click', doLogin);
  document.getElementById('login-password').addEventListener('keydown', (e) => { if (e.key === 'Enter') doLogin(); });
  document.getElementById('login-user').addEventListener('keydown', (e) => { if (e.key === 'Enter') document.getElementById('login-password').focus(); });
  document.getElementById('login-mode').addEventListener('click', toggleLoginMode);
  document.getElementById('btn-access').addEventListener('click', openAccessModal);
  // «Дані» and the user menu: one open at a time, closed by a choice, a click outside or Esc
  const menus = [...document.querySelectorAll('.top-menu')];
  document.addEventListener('click', (e) => menus.forEach((m) => { if (m.open && (!m.contains(e.target) || e.target.closest('.top-menu-list button'))) m.open = false; }));
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') menus.forEach((m) => { if (m.open) { m.open = false; m.querySelector('summary').focus(); } }); });
  document.getElementById('btn-logout').addEventListener('click', doLogout);
  document.getElementById('btn-upload').addEventListener('click', openUploadModal);
  document.getElementById('btn-feed-sync').addEventListener('click', openFeedSyncModal);
  document.getElementById('btn-classify').addEventListener('click', openClassifyModal);
  document.getElementById('btn-snapshot').addEventListener('click', downloadTabSnapshot);
  document.getElementById('btn-category-analysis').addEventListener('click', openCategoryAnalysisView);
}

// phone: the tab strips scroll sideways – keep the picked tab in view
function showActiveTabs() {
  document.querySelectorAll('.tabs, .unit-switch, .position-switch, .kcs-seg').forEach((s) => {
    const a = s.scrollWidth > s.clientWidth && s.querySelector('.active');
    if (a) s.scrollLeft += a.getBoundingClientRect().left - s.getBoundingClientRect().left - (s.clientWidth - a.offsetWidth) / 2;
  });
}
document.addEventListener('click', (e) => {
  if (e.target.closest('.tab-btn, .position-chip, .unit-btn')) [0, 500].forEach((ms) => setTimeout(showActiveTabs, ms));
});

bindTabs();
bindUnitSwitch();
bindTopActions();
checkSession();
