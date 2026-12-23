import sqlite3
import os
import json

from paths import DATA_DIR

DB_PATH = os.path.join(DATA_DIR, "dashboard.db")

SCHEMA = """
CREATE TABLE IF NOT EXISTS periods (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    stream_type TEXT NOT NULL,
    stream_key TEXT NOT NULL,
    label TEXT NOT NULL,
    uploaded_at TEXT NOT NULL,
    has_details INTEGER NOT NULL DEFAULT 0,
    totals_json TEXT NOT NULL,
    by_region_json TEXT NOT NULL,
    by_store_json TEXT NOT NULL,
    by_position_json TEXT NOT NULL,
    distribution_json TEXT,
    period_year INTEGER,
    period_quarter INTEGER,
    aep_goal INTEGER
);

CREATE TABLE IF NOT EXISTS details (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    period_id INTEGER NOT NULL REFERENCES periods(id) ON DELETE CASCADE,
    region TEXT,
    store TEXT,
    position TEXT,
    name TEXT,
    assigned REAL,
    completed REAL,
    progress REAL,
    score REAL,
    tests_percent REAL,
    homework_score REAL,
    homework_max REAL,
    homework_percent REAL,
    tests_assigned_count REAL,
    tests_completed_count REAL,
    event_date TEXT,
    actual_entered INTEGER
);
CREATE INDEX IF NOT EXISTS idx_details_period ON details(period_id);

-- Per-topic breakdown of an LMS period ("Звіт по заняттях" pulled from
-- Feed — the .xls export only has per-person totals, so manually uploaded
-- periods have no rows here). One row per person per topic (training);
-- region/store/position/name mirror the person's details row so the same
-- filters apply. mark is NULL for a topic without a test (or not taken);
-- done_at is when Feed recorded it as passed.
CREATE TABLE IF NOT EXISTS detail_topics (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    period_id INTEGER NOT NULL REFERENCES periods(id) ON DELETE CASCADE,
    region TEXT,
    store TEXT,
    position TEXT,
    name TEXT,
    topic TEXT NOT NULL,
    schedule_id INTEGER,
    dt_start TEXT,
    dt_end TEXT,
    threshold REAL,
    mark REAL,
    done_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_detail_topics_period ON detail_topics(period_id, topic);

-- Trainees from Feed's "Премія за наставництво" (see feed_sync.fetch_trainees),
-- one row per trainee per month of planned internship end. raw_json keeps the
-- full Feed record so new fields (e.g. sales norms) can be read later without
-- a re-sync; the columns are just the ones queried directly.
CREATE TABLE IF NOT EXISTS trainees (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    year INTEGER NOT NULL,
    month INTEGER NOT NULL,
    feed_user_id INTEGER,
    name TEXT,
    region TEXT,
    store TEXT,
    newbie_type TEXT,
    position TEXT,
    dismissed INTEGER NOT NULL DEFAULT 0,  -- during the internship (feed_sync.dismissed_during_internship)
    date_start TEXT,
    date_end_plan TEXT,
    date_end_fact TEXT,
    bonus INTEGER,
    success INTEGER,  -- feed_sync.trainee_success: 1/0, NULL = not judged (dismissed / no targets yet)
    raw_json TEXT,
    synced_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_trainees_month ON trainees(year, month);

-- Everyone in an internship right now, mentor or not (see trainees_now.py).
-- «Now» = seen_at of the last sync; older rows = left the list, last known state.
-- marks = [[category_id, topics, passed, mark, date]]
CREATE TABLE IF NOT EXISTS trainees_now (
    user_id INTEGER PRIMARY KEY, name TEXT NOT NULL, region TEXT, store TEXT, type TEXT, position TEXT, pps_id INTEGER,
    assigned TEXT, eval_start TEXT, eval_end TEXT, mentor_id INTEGER, mentor TEXT,
    progress REAL, done INTEGER, going INTEGER, todo INTEGER, mark REAL, exam REAL, finished TEXT, hours REAL,
    ok INTEGER, reasons TEXT, marks TEXT, first_seen TEXT, seen_at TEXT
);
CREATE TABLE IF NOT EXISTS trainees_now_days (
    day TEXT NOT NULL, region TEXT, position TEXT, n INTEGER, no_mentor INTEGER
);
CREATE INDEX IF NOT EXISTS idx_trainees_now_days ON trainees_now_days(day);
CREATE TABLE IF NOT EXISTS pps_categories (id INTEGER PRIMARY KEY, name TEXT NOT NULL);

-- "Кадровий резерв" (Leader Hub): participants file (one row per person per
-- stream, replaced as a whole on upload), store -> region map (the employee
-- history has no region), and the employee position history from BI
-- "Аналітика. Роздріб" -> "Історія працівника" (replaced as a whole; loaded
-- in chunks into the staging table, then swapped in — see app.py).
CREATE TABLE IF NOT EXISTS lh_participants (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    program TEXT NOT NULL,          -- LH1 / LH2 / TZ / LH3
    year INTEGER NOT NULL,
    tab TEXT,
    name TEXT NOT NULL,
    region TEXT,
    store TEXT,
    position TEXT,
    test REAL,
    dz REAL,
    status TEXT,
    passed1 INTEGER
);
-- Leader Hub streams (programme + year), created from a participants file
-- or by hand on the site; participants can be added from the employee history.
CREATE TABLE IF NOT EXISTS lh_streams (
    program TEXT NOT NULL,
    year INTEGER NOT NULL,
    date_start TEXT,
    date_end TEXT,
    PRIMARY KEY (program, year)
);
-- Leader Hub 1.0 / 2.0 (see lh_feedback.py): applications to the programme and
-- the participants' CSAT answers (texts — JSON lists), without names.
CREATE TABLE IF NOT EXISTS lh_applications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    program TEXT NOT NULL,
    year INTEGER NOT NULL,
    region TEXT
);
CREATE TABLE IF NOT EXISTS lh_csat (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    program TEXT NOT NULL,
    year INTEGER NOT NULL,
    region TEXT,
    score REAL,
    likes TEXT NOT NULL DEFAULT '[]',
    suggestions TEXT NOT NULL DEFAULT '[]',
    best TEXT NOT NULL DEFAULT '[]',
    worst TEXT NOT NULL DEFAULT '[]'
);
-- «Навчання керівників» КЦ (see kc_managers.py): topics and person × topic results
CREATE TABLE IF NOT EXISTS kc_manager_topics (
    year INTEGER NOT NULL, topic INTEGER NOT NULL, title TEXT NOT NULL, period TEXT, PRIMARY KEY (year, topic)
);
CREATE TABLE IF NOT EXISTS kc_manager_results (
    year INTEGER NOT NULL, topic INTEGER NOT NULL, name TEXT NOT NULL, tab TEXT, dept TEXT, unit TEXT, position TEXT,
    late TEXT, material REAL, score REAL, workshop INTEGER NOT NULL DEFAULT 0, format TEXT, PRIMARY KEY (year, topic, name)
);
-- «Skills HUB» (see skills.py): people of each stream, tests (0–1) and
-- homework marks (0–10) of the 7 modules as JSON lists.
CREATE TABLE IF NOT EXISTS skills_participants (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    year INTEGER NOT NULL,
    name TEXT NOT NULL,
    tab TEXT,
    region TEXT,
    store TEXT,
    position TEXT,
    segment TEXT,
    tests TEXT NOT NULL,
    homework TEXT NOT NULL,
    status TEXT
);
-- reserve status set by hand ("Статуси резерву"), per person and programme;
-- pid = tab number (or p<participant id> when not found in the history).
-- Kept apart from lh_participants so re-uploading the participants file
-- does not wipe it.
CREATE TABLE IF NOT EXISTS reserve_status (
    pid TEXT NOT NULL,
    program TEXT NOT NULL,
    status TEXT NOT NULL,
    note TEXT,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (pid, program)
);
-- access through the Feed login: rules (first match by priority wins) and a login log
CREATE TABLE IF NOT EXISTS access_rules (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    priority INTEGER NOT NULL DEFAULT 100,
    role TEXT NOT NULL,            -- admin | hr | none
    field TEXT NOT NULL,           -- mag | reg | position | tab | login
    op TEXT NOT NULL DEFAULT 'contains',  -- contains | equals
    value TEXT NOT NULL,
    label TEXT
);
CREATE TABLE IF NOT EXISTS login_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at TEXT NOT NULL,
    login TEXT,
    tab TEXT,
    fio TEXT,
    position TEXT,
    mag TEXT,
    reg TEXT,
    role TEXT,
    result TEXT
);
-- «Журнал»: every change made on the dashboard (logins, Feed syncs, uploads,
-- reserve/potentials, LH settings, access rules...) — who, when, what.
CREATE TABLE IF NOT EXISTS audit_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at TEXT NOT NULL,
    login TEXT,
    tab TEXT,
    fio TEXT,
    position TEXT,
    mag TEXT,
    reg TEXT,
    section TEXT NOT NULL,
    action TEXT NOT NULL,
    details TEXT
);
CREATE INDEX IF NOT EXISTS idx_audit_at ON audit_log(at);
-- comments on people in the reserve (anyone with access may leave one;
-- the manual status itself is admin-only, see reserve_status)
CREATE TABLE IF NOT EXISTS reserve_notes (
    pid TEXT NOT NULL,
    program TEXT NOT NULL,
    note TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    updated_by TEXT,
    PRIMARY KEY (pid, program)
);
-- admin-only comment on a programme participant (pid|program|year) — never
-- sent to the regional team
CREATE TABLE IF NOT EXISTS admin_notes (
    key TEXT PRIMARY KEY,
    note TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    updated_by TEXT
);
-- small shared counters (e.g. «data_ver»: bumped on every change so each
-- gunicorn worker knows its cached reserve dataset is stale)
CREATE TABLE IF NOT EXISTS app_meta (
    key TEXT PRIMARY KEY,
    value INTEGER NOT NULL DEFAULT 0
);
-- Feed sync jobs (manual and on login) run in the background; their state is
-- here so every gunicorn worker can answer «is it running / what came out»
CREATE TABLE IF NOT EXISTS feed_jobs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL,            -- auto | manual
    status TEXT NOT NULL,          -- running | done | error
    started_at TEXT NOT NULL,
    finished_at TEXT,
    by_login TEXT,
    result TEXT,                   -- JSON
    beat_at TEXT                   -- last sign of life of the running thread
);
CREATE TABLE IF NOT EXISTS store_regions (
    store TEXT PRIMARY KEY,
    region TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS employee_history (
    tab TEXT NOT NULL,
    name TEXT,
    position TEXT,
    store TEXT,
    status TEXT,
    date_start TEXT,
    date_end TEXT
);
CREATE INDEX IF NOT EXISTS idx_employee_history_tab ON employee_history(tab);
CREATE TABLE IF NOT EXISTS employee_history_staging (
    tab TEXT NOT NULL, name TEXT, position TEXT, store TEXT, status TEXT, date_start TEXT, date_end TEXT
);
-- «Історія працівника (компанія)»: the whole company (office, regions, IT…);
-- only fills in what the store history lacks (posts outside the stores)
CREATE TABLE IF NOT EXISTS company_history (
    tab TEXT NOT NULL, name TEXT, position TEXT, dept TEXT, unit TEXT, status TEXT, date_start TEXT, date_end TEXT
);
CREATE INDEX IF NOT EXISTS idx_company_history_tab ON company_history(tab);
CREATE TABLE IF NOT EXISTS company_history_staging (
    tab TEXT NOT NULL, name TEXT, position TEXT, dept TEXT, unit TEXT, status TEXT, date_start TEXT, date_end TEXT
);
-- «Leader Hub КЦ»: the contact-centre programme toward «старша зміна» — the
-- application form with the selection / training columns (see kc_reserve.py)
CREATE TABLE IF NOT EXISTS kc_lh_participants (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    year INTEGER NOT NULL,
    name TEXT NOT NULL,
    tabs TEXT,
    direction TEXT, position TEXT, manager TEXT, category TEXT, quality REAL,
    selection TEXT, status TEXT, comment TEXT, comment2 TEXT, practical TEXT, applied_at TEXT
);
CREATE TABLE IF NOT EXISTS kc_lh_streams (
    year INTEGER PRIMARY KEY, date_start TEXT, date_end TEXT
);
-- statuses set by hand (pid = tab number in «Історія працівника (компанія)»):
-- «Потенційний» for anyone in the КЦ, «Не в резерві» to take someone out
CREATE TABLE IF NOT EXISTS kc_reserve_status (
    pid TEXT PRIMARY KEY, status TEXT NOT NULL, note TEXT, updated_at TEXT, updated_by TEXT
);
-- comments on people in the КЦ reserve (the КЦ team and HR КЦ)
CREATE TABLE IF NOT EXISTS kc_reserve_notes (
    pid TEXT PRIMARY KEY, note TEXT NOT NULL, updated_at TEXT, updated_by TEXT
);
-- «Стартове навчання» КЦ (see kc_start.py). Trainees: Feed «Наставництво
-- Контакт-Центр» (cc-tutoring) collected sync by sync — Feed only lists who is
-- in a programme right now — plus the customer's own list imported once.
-- key = the name normalised (kc_start.name_key)
CREATE TABLE IF NOT EXISTS kc_trainees (
    key TEXT PRIMARY KEY, name TEXT NOT NULL, user_id INTEGER, prog TEXT, start TEXT, active INTEGER,
    dept TEXT, grp TEXT, pos TEXT, fs TEXT, steps_done INTEGER, steps_cnt INTEGER,
    mentor TEXT, fmt TEXT, hist_st TEXT, hist_reason TEXT, hist_init TEXT,
    source TEXT, seen_at TEXT
);
-- CSAT of the newcomers: the 1–5 answer to «навчальний матеріал…» in the
-- programme's last eNPS form; key = Feed user id, or "import:N" for the
-- answers taken over from the customer's dashboard
CREATE TABLE IF NOT EXISTS kc_csat (
    key TEXT PRIMARY KEY, name TEXT, score INTEGER NOT NULL, answered_at TEXT
);
-- training groups 2022–… («Групи навчання»), replaced by year on import
CREATE TABLE IF NOT EXISTS kc_groups (
    id INTEGER PRIMARY KEY AUTOINCREMENT, y TEXT NOT NULL, set_date TEXT, name TEXT, dir TEXT, grp TEXT,
    mentor TEXT, score REAL, st TEXT, reason TEXT, reason_d TEXT, fmt TEXT, init TEXT, src TEXT
);
-- adaptation statuses set by the КЦ training team (key = kc_trainees.key)
CREATE TABLE IF NOT EXISTS kc_trainee_status (
    key TEXT PRIMARY KEY, status TEXT, why TEXT, mgr TEXT, hr TEXT, updated_at TEXT, updated_by TEXT
);
-- small values entered by hand: "bi" (BI «Ефективність стажерів КЦ»), "csat_meta"
CREATE TABLE IF NOT EXISTS kc_values (
    k TEXT PRIMARY KEY, v TEXT NOT NULL, updated_at TEXT, updated_by TEXT
);
-- КЦ KPI by half-year (kc_kpi.py): targets / weights, focuses, manual values
CREATE TABLE IF NOT EXISTS kc_kpi (
    period TEXT NOT NULL, k TEXT NOT NULL, v TEXT NOT NULL, updated_at TEXT, updated_by TEXT,
    PRIMARY KEY (period, k)
);
-- КЦ trainings journal («Щоденне навчання» → «Тренінги»), fields in data (JSON)
CREATE TABLE IF NOT EXISTS kc_trainings (
    id INTEGER PRIMARY KEY AUTOINCREMENT, data TEXT NOT NULL, created_by TEXT, created_login TEXT,
    created_at TEXT, updated_at TEXT, updated_by TEXT
);
CREATE TABLE IF NOT EXISTS data_uploads (
    kind TEXT PRIMARY KEY,
    rows INTEGER,
    uploaded_at TEXT NOT NULL
);

-- KPI page: values for KPIs with no data source yet (retail plan, internal
-- appointments, 2nd category, knowledge by category), per period ("2027-H1").
CREATE TABLE IF NOT EXISTS kpi_manual (
    period TEXT NOT NULL,
    kpi_key TEXT NOT NULL,
    values_json TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (period, kpi_key)
);
CREATE INDEX IF NOT EXISTS idx_periods_stream ON periods(stream_type, stream_key);

CREATE TABLE IF NOT EXISTS positions_config (
    position TEXT PRIMARY KEY,
    segment TEXT NOT NULL DEFAULT 'back',
    first_line INTEGER NOT NULL DEFAULT 0,
    needs_classification INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS aep_roster (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    name_norm TEXT NOT NULL,
    store TEXT,
    tier TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_aep_roster_norm ON aep_roster(name_norm);

CREATE TABLE IF NOT EXISTS aep_attendance (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    period_year INTEGER NOT NULL,
    period_quarter INTEGER NOT NULL,
    event_name TEXT NOT NULL,
    event_date TEXT NOT NULL,
    status TEXT NOT NULL,
    first_name TEXT,
    last_name TEXT,
    name_norm TEXT,
    store TEXT
);
CREATE INDEX IF NOT EXISTS idx_aep_attendance_quarter ON aep_attendance(period_year, period_quarter);
CREATE INDEX IF NOT EXISTS idx_aep_attendance_event ON aep_attendance(event_name, event_date);

CREATE TABLE IF NOT EXISTS aep_name_aliases (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    raw_name TEXT NOT NULL,
    raw_name_norm TEXT NOT NULL UNIQUE,
    target_name TEXT NOT NULL,
    target_name_norm TEXT NOT NULL,
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_aep_aliases_raw ON aep_name_aliases(raw_name_norm);

CREATE TABLE IF NOT EXISTS aep_name_dismissals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    raw_name TEXT NOT NULL,
    raw_name_norm TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_aep_dismissals_raw ON aep_name_dismissals(raw_name_norm);

CREATE TABLE IF NOT EXISTS aep_roster_dup_dismissals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name_a TEXT NOT NULL,
    name_norm_a TEXT NOT NULL,
    name_b TEXT NOT NULL,
    name_norm_b TEXT NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE(name_norm_a, name_norm_b)
);

-- "Звіт для РК" — per-topic training rows for directors (АТТ +
-- "Додаткове навчання" modules), one row per topic per person per
-- quarter. Doesn't fit the periods/details shared schema (one row per
-- employee per period) any more than AEP's per-session data did — same
-- "growing file, quarter from row date" shape as aep_attendance.
CREATE TABLE IF NOT EXISTS director_report_details (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    period_year INTEGER NOT NULL,
    period_quarter INTEGER NOT NULL,
    topic TEXT NOT NULL,
    training_type TEXT NOT NULL,
    region TEXT,
    store TEXT,
    position TEXT,
    name TEXT,
    score REAL,
    uploaded_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_director_report_quarter ON director_report_details(period_year, period_quarter);

-- "Звіт по заняттям" — per-person results for ONE specific training
-- session (e.g. "Звіт по заняттю #1732: ..."), unlike periods/details
-- (which are per-quarter across all trainings for a stream). Each
-- lesson_reports row is one uploaded lesson, keyed by the lesson number
-- parsed from the file so re-uploading the same lesson replaces it
-- (same upsert shape as director_report/AEP) instead of piling up.
CREATE TABLE IF NOT EXISTS lesson_reports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    lesson_key TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL,
    uploaded_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS lesson_report_details (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    lesson_report_id INTEGER NOT NULL REFERENCES lesson_reports(id) ON DELETE CASCADE,
    region TEXT,
    store TEXT,
    position TEXT,
    tab_number TEXT,
    name TEXT,
    material REAL,
    test REAL,
    test_date TEXT
);
CREATE INDEX IF NOT EXISTS idx_lesson_report_details_report ON lesson_report_details(lesson_report_id);

-- "Аналіз категорій" — quarterly attestation/categorization reports, one
-- upload per position (category_reports), keyed by (position, period)
-- so re-uploading the same position+quarter replaces it (growing-file
-- upsert, same shape as AEP/director report) while past quarters stay
-- browsable. category_report_details holds one row per person with the
-- raw attestation metrics the category is computed from (tests, process
-- errors, returns, unaccounted goods, pickup speed) plus the RC's
-- override request/comment — the same column set the source file uses,
-- since every position's export follows this one standardized shape.
-- category_criteria is a free-text per-position reference (what the
-- category thresholds actually are) shown on screen as a hint, entered
-- once per position and reused thereafter.
CREATE TABLE IF NOT EXISTS category_reports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    position TEXT NOT NULL,
    period_label TEXT NOT NULL,
    uploaded_at TEXT NOT NULL,
    UNIQUE(position, period_label)
);

CREATE TABLE IF NOT EXISTS category_report_details (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    category_report_id INTEGER NOT NULL REFERENCES category_reports(id) ON DELETE CASCADE,
    region TEXT,
    store TEXT,
    store_category TEXT,
    complexity_level REAL,
    name TEXT,
    login TEXT,
    prev_category REAL,
    potential_category REAL,
    rk_wish TEXT,
    rk_comment TEXT,
    tests REAL,
    open_questions TEXT,
    process_errors REAL,
    returns_flag TEXT,
    unaccounted_flag TEXT,
    pickup_speed_min REAL,
    confirmed TEXT,
    hire_date TEXT,
    metrics_json TEXT
);
CREATE INDEX IF NOT EXISTS idx_category_report_details_report ON category_report_details(category_report_id);

-- Every position has its own criteria shape (different metrics entirely —
-- a storekeeper's "pickup speed" has no equivalent for a merchandiser),
-- so thresholds aren't fixed columns. rules_json holds an ordered list of
-- requirements; each is either a single rule or an "ЧИ" (OR) group of
-- rules, and ALL top-level entries must pass for category 1. A rule
-- references a metric by the exact column header it came from in that
-- position's uploaded file (category_report_details.metrics_json), so
-- the same engine works for any position without code changes — only
-- "Тести" is special-cased since it's a fixed, universal column.
CREATE TABLE IF NOT EXISTS category_criteria (
    position TEXT PRIMARY KEY,
    criteria_text TEXT NOT NULL,
    rules_json TEXT,
    updated_at TEXT NOT NULL
);
"""

DEFAULT_POSITIONS = [
    # position, segment, first_line
    # Raw LMS titles are normalized to these short names before storage
    # (see aggregate.POSITION_ALIASES), so only canonical names live here.
    ("Продавець", "front", 0),
    ("ІТ фахівець", "front", 0),
    ("ІТ лідер", "front", 1),
    ("Заступник з ТП", "front", 1),
    ("Керуючий магазином", "front", 1),  # includes "В/о керуючого магазином"
    ("Касир", "back", 0),
    ("Товарознавець", "back", 1),
    ("Комірник", "back", 0),
    ("Вантажник", "back", 0),
    ("Сервіс менеджер", "back", 0),
    # Feed's current titles
    ("Продавець непродовольчих товарів", "front", 0),
    ("Фахівець по роботі з комп`ютерними системами", "front", 0),
]


def get_db():
    os.makedirs(os.path.dirname(DB_PATH), exist_ok=True)
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    return conn


def init_db():
    conn = get_db()
    conn.executescript(SCHEMA)
    # migration for DBs created before distribution_json existed
    cols = [r["name"] for r in conn.execute("PRAGMA table_info(periods)").fetchall()]
    if "distribution_json" not in cols:
        conn.execute("ALTER TABLE periods ADD COLUMN distribution_json TEXT")
    # migration for DBs created before project (tests/homework) columns existed
    detail_cols = [r["name"] for r in conn.execute("PRAGMA table_info(details)").fetchall()]
    for col in ("tests_percent", "homework_score", "homework_max", "homework_percent",
                "tests_assigned_count", "tests_completed_count"):
        if col not in detail_cols:
            conn.execute(f"ALTER TABLE details ADD COLUMN {col} REAL")
    if "event_date" not in detail_cols:
        conn.execute("ALTER TABLE details ADD COLUMN event_date TEXT")
    if "actual_entered" not in detail_cols:
        conn.execute("ALTER TABLE details ADD COLUMN actual_entered INTEGER")
    # migration for DBs created before AEP (quarter-goal tracking) columns existed
    for col, coltype in (("period_year", "INTEGER"), ("period_quarter", "INTEGER"), ("aep_goal", "INTEGER")):
        if col not in cols:
            conn.execute(f"ALTER TABLE periods ADD COLUMN {col} {coltype}")
    # migration for DBs created before category_report_details.hire_date/metrics_json existed
    cat_detail_cols = [r["name"] for r in conn.execute("PRAGMA table_info(category_report_details)").fetchall()]
    if cat_detail_cols and "hire_date" not in cat_detail_cols:
        conn.execute("ALTER TABLE category_report_details ADD COLUMN hire_date TEXT")
    if cat_detail_cols and "metrics_json" not in cat_detail_cols:
        conn.execute("ALTER TABLE category_report_details ADD COLUMN metrics_json TEXT")
    # migration for DBs created before category_criteria switched from fixed
    # threshold columns to a flexible rules_json (per-position rule list)
    crit_cols = [r["name"] for r in conn.execute("PRAGMA table_info(category_criteria)").fetchall()]
    if crit_cols and "rules_json" not in crit_cols:
        conn.execute("ALTER TABLE category_criteria ADD COLUMN rules_json TEXT")
    # Leader Hub 3.0: selection / check-point results per participant (JSON)
    lh_cols = [r["name"] for r in conn.execute("PRAGMA table_info(lh_participants)").fetchall()]
    if lh_cols and "stages" not in lh_cols:
        conn.execute("ALTER TABLE lh_participants ADD COLUMN stages TEXT")
    # Leader Hub КЦ 2024–2025 (the training team's data.json): test and homework, %,
    # the department on the start date; source = 'team' — not the КЦ department's own file
    kclh_cols = [r["name"] for r in conn.execute("PRAGMA table_info(kc_lh_participants)").fetchall()]
    for col, coltype in (("test", "REAL"), ("homework", "REAL"), ("dept_start", "TEXT"), ("source", "TEXT")):
        if kclh_cols and col not in kclh_cols:
            conn.execute(f"ALTER TABLE kc_lh_participants ADD COLUMN {col} {coltype}")
    job_cols = [r["name"] for r in conn.execute("PRAGMA table_info(feed_jobs)").fetchall()]
    if job_cols and "beat_at" not in job_cols:
        conn.execute("ALTER TABLE feed_jobs ADD COLUMN beat_at TEXT")
    trainee_cols = [r["name"] for r in conn.execute("PRAGMA table_info(trainees)").fetchall()]
    if trainee_cols and "success" not in trainee_cols:
        conn.execute("ALTER TABLE trainees ADD COLUMN success INTEGER")
    # 2026-12-02: «Leader Hub 2.0» left «Проєкти» (it lives in «Кадровий резерв»);
    # its periods are deleted once (details go with them, ON DELETE CASCADE)
    if not conn.execute("SELECT 1 FROM app_meta WHERE key = 'drop_project_lh2'").fetchone():
        conn.execute("DELETE FROM periods WHERE stream_type = 'project' "
                     "AND REPLACE(LOWER(TRIM(stream_key)), ' ', '') = 'leaderhub2.0'")
        conn.execute("INSERT OR IGNORE INTO app_meta (key, value) VALUES ('drop_project_lh2', 1)")
    rs_cols = [r["name"] for r in conn.execute("PRAGMA table_info(reserve_status)").fetchall()]
    if rs_cols and "updated_by" not in rs_cols:
        conn.execute("ALTER TABLE reserve_status ADD COLUMN updated_by TEXT")
    # the login log became part of the audit log («Вхід» / «Feed»)
    if not conn.execute("SELECT 1 FROM audit_log LIMIT 1").fetchone():
        roles = {"admin": "Адмін", "hr": "Регіональна команда"}
        for r in conn.execute("SELECT * FROM login_log ORDER BY id").fetchall():
            if r["role"] == "feed":
                sec, act, det = "Feed", "Автооновлення", (r["result"] or "").removeprefix("автооновлення ")
            elif r["role"]:
                sec, act, det = "Вхід", "Вхід", f"{roles.get(r['role'], r['role'])} · {r['result'] or ''}"
            else:
                sec, act, det = "Вхід", "Немає доступу", r["result"]
            conn.execute("INSERT INTO audit_log (at, login, tab, fio, position, mag, reg, section, action, details) "
                         "VALUES (?,?,?,?,?,?,?,?,?,?)",
                         (r["at"], r["login"], r["tab"], r["fio"], r["position"], r["mag"], r["reg"], sec, act, det))
    # default access rules (agreed 2026-11-25); edited later on the «Доступ» page
    if not conn.execute("SELECT 1 FROM access_rules LIMIT 1").fetchone():
        conn.executemany(
            "INSERT INTO access_rules (priority, role, field, op, value, label) VALUES (?,?,?,?,?,?)",
            [(10, "admin", "mag", "equals", "Відділ навчання роздрібу", "Відділ навчання роздрібу"),
             (20, "hr", "reg", "contains", "розвитку персоналу та бренду роботодавця", "Управління персоналом"),
             (30, "hr", "position", "contains", "менеджер з персоналу", "Регіональна команда · HR"),
             (31, "hr", "position", "contains", "начальник регіонального управління продажу", "Регіональна команда · Регіонал"),
             (32, "hr", "position", "contains", "керівник групи ІТ", "Регіональна команда · Тім лід")])
    # the КЦ training team (agreed 2026-12-07), added once — a rule deleted
    # on the «Доступ» page stays deleted
    if not conn.execute("SELECT 1 FROM data_uploads WHERE kind = 'seed_kc_roles'").fetchone():
        conn.executemany(
            "INSERT INTO access_rules (priority, role, field, op, value, label) VALUES (?,?,?,?,?,?)",
            [(40, "kc_lead", "position", "contains", "керівник відділу навчання КЦ", "Керівник відділу навчання КЦ"),
             (41, "kc", "position", "contains", "навчання КЦ", "Фахівець з навчання КЦ")])
        conn.execute("INSERT INTO data_uploads (kind, rows, uploaded_at) VALUES ('seed_kc_roles', 2, datetime('now'))")
    _renormalize_aep_names(conn)
    # Feed's current titles of the sellers / IT specialists got into «Бек» by
    # default; only while nobody has classified them by hand
    conn.execute("UPDATE positions_config SET segment = 'front', needs_classification = 0 WHERE needs_classification = 1 "
                 "AND position IN ('Продавець непродовольчих товарів', 'Фахівець по роботі з комп`ютерними системами')")
    for position, segment, first_line in DEFAULT_POSITIONS:
        conn.execute(
            "INSERT OR IGNORE INTO positions_config (position, segment, first_line, needs_classification) "
            "VALUES (?, ?, ?, 0)",
            (position, segment, first_line),
        )
    conn.commit()
    conn.close()


def _renormalize_aep_names(conn):
    """Stored AEP name_norm values are computed once, at upload/merge time.
    Whenever normalize_person_name changes (e.g. Latin→Cyrillic
    transliteration, ё→е), older rows keep the old form while new uploads
    and new merges use the new one — so a confirmed merge silently stops
    applying and the person "comes back" as unmatched. Recompute every
    stored norm from its original text on startup; a no-op once in sync."""
    from aggregate import normalize_person_name

    for r in conn.execute("SELECT id, first_name, last_name, name_norm FROM aep_attendance").fetchall():
        norm = normalize_person_name(f"{r['first_name'] or ''} {r['last_name'] or ''}")
        if norm != r["name_norm"]:
            conn.execute("UPDATE aep_attendance SET name_norm=? WHERE id=?", (norm, r["id"]))
    for r in conn.execute("SELECT id, name, name_norm FROM aep_roster").fetchall():
        norm = normalize_person_name(r["name"])
        if norm != r["name_norm"]:
            conn.execute("UPDATE aep_roster SET name_norm=? WHERE id=?", (norm, r["id"]))
    # raw_name_norm is UNIQUE — two old spellings can collapse into one new
    # norm; keep the first and drop the now-redundant duplicate.
    for table, cols in (("aep_name_aliases", ("raw", "target")), ("aep_name_dismissals", ("raw",))):
        select = ", ".join(f"{c}_name, {c}_name_norm" for c in cols)
        for r in conn.execute(f"SELECT id, {select} FROM {table} ORDER BY id").fetchall():
            updates = {f"{c}_name_norm": normalize_person_name(r[f"{c}_name"]) for c in cols}
            if all(updates[k] == r[k] for k in updates):
                continue
            try:
                conn.execute(
                    f"UPDATE {table} SET " + ", ".join(f"{k}=?" for k in updates) + " WHERE id=?",
                    (*updates.values(), r["id"]),
                )
            except sqlite3.IntegrityError:
                conn.execute(f"DELETE FROM {table} WHERE id=?", (r["id"],))
    for r in conn.execute(
        "SELECT id, name_a, name_norm_a, name_b, name_norm_b FROM aep_roster_dup_dismissals ORDER BY id"
    ).fetchall():
        pair = sorted([(normalize_person_name(r["name_a"]), r["name_a"]), (normalize_person_name(r["name_b"]), r["name_b"])])
        if (pair[0][0], pair[1][0]) == (r["name_norm_a"], r["name_norm_b"]):
            continue
        try:
            conn.execute(
                "UPDATE aep_roster_dup_dismissals SET name_a=?, name_norm_a=?, name_b=?, name_norm_b=? WHERE id=?",
                (pair[0][1], pair[0][0], pair[1][1], pair[1][0], r["id"]),
            )
        except sqlite3.IntegrityError:
            conn.execute("DELETE FROM aep_roster_dup_dismissals WHERE id=?", (r["id"],))


def row_to_dict(row):
    return {k: row[k] for k in row.keys()}
