"""KPI of the КЦ training department (the customer's «KPI і метрики»), by
half-year: department metrics, per-role KPI tables (target, weight,
achievement, index) and focuses — which department / position pairs count
in a metric's fact.

Rules (from the customer's dashboard):
  achievement = fact / target, capped at 100%; index = Σ weight × achievement;
  default focus = Групи продажу, СПП, Чат і соц. медіа without managers
  (coordinators and senior sellers are in; knowledge counts the attested only);
  from 1 півр. 2027 «Відділ підтримки» joins knowledge and engagement.
Targets, weights, focuses and the manual values are stored per half-year in
kc_kpi (k = "t:<role>:<metric>" -> {t, w} | "focus:<role>:<metric>" ->
[dept|pos, …] | "manual:<key>" -> number); only the head of КЦ training
(kc_lead) and the owner change them.
"""

import datetime
import json
import re

import kc_start
from feed_sync import cc_level

HALVES = [("2026-H2", "2 півр. 2026"), ("2027-H1", "1 півр. 2027"), ("2027-H2", "2 півр. 2027")]
ROLES = [
    {"id": "head", "title": "Керівник відділу навчання КЦ",
     "goal": "Забезпечити, щоб оператори всіх напрямів КЦ мали знання для якісного обслуговування і продажів, "
             "а навчання вимірно впливало на результативність і утримання сильних співробітників.",
     "items": [("know", "% Рівень знань", 25), ("eng", "% Залученість", 20), ("csat", "CSAT навчання", 15),
               ("succNew", "% Успішність новачків", 25), ("hiper", "% HiPer", 15)]},
    {"id": "spec", "title": "Фахівець з розвитку персоналу КЦ",
     "goal": "Вивести кожного новачка на самостійну роботу з потрібним рівнем знань і в найкоротший строк, "
             "щоб він успішно пройшов адаптацію і залишився в компанії.",
     "items": [("knowNew", "% Рівень знань (новачків)", 35), ("csatNew", "CSAT навчання (новачків)", 25),
               ("succNew", "% Успішність новачків", 40)]},
]
ROLE_IDS = {r["id"] for r in ROLES}
FOCUS_METRICS = {"know": "% Рівень знань", "eng": "% Залученість", "knowNew": "% Рівень знань новачків",
                 "succNew": "% Успішність новачків"}
ALL_METRICS = {"know", "eng", "csat", "succNew", "hiper", "knowNew", "csatNew"}
MANUAL_KEYS = {"csat", "hiper"}
FOCUS_BASE = ["Групи продажу", "СПП", "Чат і соц. медіа"]
BI_DEPTS = ("Групи продажу", "СПП")


def half_quarters(half):
    y, h = half.split("-H")
    return int(y), ((1, 2) if h == "1" else (3, 4))


def half_months(half):
    y, (q1, q2) = half_quarters(half)
    return y, list(range((q1 - 1) * 3 + 1, q2 * 3 + 1))


def pos_key(s):
    return kc_start.name_key(s).replace("`", "'")


def is_lead(pos):
    return cc_level(pos) == "Керівник"


# ---------- stored values ----------

def load(conn, half):
    out = {"t": {}, "focus": {}, "manual": {}}
    for r in conn.execute("SELECT k, v FROM kc_kpi WHERE period = ?", (half,)):
        kind, _, rest = r["k"].partition(":")
        if kind in out:
            out[kind][rest] = json.loads(r["v"])
    return out


def valid_key(k):
    kind, _, rest = k.partition(":")
    if kind == "manual":
        return rest in MANUAL_KEYS
    role, _, metric = rest.partition(":")
    if role not in ROLE_IDS:
        return False
    if kind == "t":
        return metric in {m for r in ROLES if r["id"] == role for m, _, _ in r["items"]}
    if kind == "focus":
        return metric in FOCUS_METRICS
    return False


def save(conn, half, k, v, by, now):
    if v is None:
        conn.execute("DELETE FROM kc_kpi WHERE period = ? AND k = ?", (half, k))
        return
    conn.execute("INSERT INTO kc_kpi (period, k, v, updated_at, updated_by) VALUES (?,?,?,?,?) "
                 "ON CONFLICT(period, k) DO UPDATE SET v = excluded.v, updated_at = excluded.updated_at, "
                 "updated_by = excluded.updated_by", (half, k, json.dumps(v, ensure_ascii=False), now, by))


# ---------- people ----------

def _periods(conn, stream_type, half):
    """Quarter periods of a КЦ stream that fall into the half-year."""
    y, qs = half_quarters(half)
    today = datetime.date.today()
    out = []
    for r in conn.execute("SELECT id, label FROM periods WHERE stream_type = ?", (stream_type,)):
        m = re.match(r"(\d) квартал (\d{4})$", r["label"] or "")
        if m and int(m.group(2)) == y and int(m.group(1)) in qs:
            running = (y, int(m.group(1))) == (today.year, (today.month - 1) // 3 + 1)
            out.append((int(m.group(1)), r["id"], r["label"] + (" (триває)" if running else "")))
    return sorted(out)


def _latest_people_period(conn):
    r = conn.execute("SELECT id FROM periods WHERE stream_type IN ('kc_overall', 'kc_marks') AND has_details = 1 "
                     "ORDER BY id DESC LIMIT 1").fetchone()
    return r["id"] if r else None


def universe(conn):
    """[{k: 'dept|pos', dept, pos, n, lead}] — the department / position pairs
    of the latest «усі призначення» КЦ snapshot (everyone, not only the
    attested departments)."""
    pid = _latest_people_period(conn)
    if not pid:
        return []
    rows = conn.execute("SELECT region AS dept, position AS pos, COUNT(*) AS n FROM details WHERE period_id = ? "
                        "GROUP BY region, position", (pid,)).fetchall()
    out = [{"k": f"{r['dept']}|{r['pos']}", "dept": r["dept"], "pos": r["pos"], "n": r["n"], "lead": is_lead(r["pos"])}
           for r in rows if r["dept"]]
    return sorted(out, key=lambda u: (u["dept"], u["pos"]))


def default_focus(half, metric, uni):
    depts = list(FOCUS_BASE)
    if metric in ("know", "eng") and half >= "2027-H1":
        depts.append("Відділ підтримки")
    return [u["k"] for u in uni if u["dept"] in depts and not u["lead"]]


class Focus:
    def __init__(self, keys):
        self.keys = set(keys)
        self.norm = {(d, pos_key(p)) for d, _, p in (k.partition("|") for k in keys)}
        self.depts = {d for d, _ in self.norm}

    def has(self, dept, pos):
        return (dept, pos_key(pos)) in self.norm

    def has_trainee(self, dept, pos):
        """Trainees: the imported ones may have no position — the department decides."""
        if not dept:
            return False
        return self.has(dept, pos) if pos else dept in self.depts


# ---------- metrics ----------

def _mean(xs):
    xs = [x for x in xs if x is not None]
    return sum(xs) / len(xs) if xs else None


def _knowledge(conn, half, focus):
    per = _periods(conn, "kc_attestation", half)
    if not per:
        return None, "Атестації КЦ за це півріччя ще немає"
    people = {}
    for _, pid, _ in per:
        for r in conn.execute("SELECT region, position, name, progress FROM details WHERE period_id = ?", (pid,)):
            if focus.has(r["region"], r["position"]):
                people.setdefault(r["name"], []).append(r["progress"] or 0)
    v = _mean([_mean(x) for x in people.values()])
    return v, f"{len(people)} осіб у фокусі · атестація за {', '.join(l for _, _, l in per)}"


def _engagement(conn, half, focus):
    # «Звіт по заняттях» (kc_overall): lessons assigned / passed per person
    per = _periods(conn, "kc_overall", half)
    if not per:
        return None, "Звіту по заняттях КЦ за це півріччя ще немає"
    assigned = done = 0
    names = set()
    for _, pid, _ in per:
        for r in conn.execute("SELECT region, position, name, assigned, completed FROM details WHERE period_id = ?", (pid,)):
            if focus.has(r["region"], r["position"]):
                names.add(r["name"])
                assigned += r["assigned"] or 0
                done += r["completed"] or 0
    v = done * 100 / assigned if assigned else None
    n = lambda x: f"{round(x):,}".replace(",", " ")
    return v, (f"{len(names)} осіб у фокусі · пройдено {n(done)} з {n(assigned)} занять · "
               f"{', '.join(l for _, _, l in per)}")


def compute(conn, half):
    stored = load(conn, half)
    uni = universe(conn)
    has_data = bool(_periods(conn, "kc_overall", half) or _periods(conn, "kc_attestation", half))
    ds = kc_start.dataset(conn)
    y, months = half_months(half)

    def focus_keys(role, metric):
        f = stored["focus"].get(f"{role}:{metric}")
        return (f, True) if f is not None else (default_focus(half, metric, uni), False)

    def metrics(role):
        F = {m: Focus(focus_keys(role, m)[0]) for m in FOCUS_METRICS}
        out = {}
        out["know"] = dict(zip(("v", "d"), _knowledge(conn, half, F["know"])))
        out["eng"] = dict(zip(("v", "d"), _engagement(conn, half, F["eng"])))
        tests = []
        for t in ds["trainees"]:
            if not F["knowNew"].has_trainee(t.get("dept"), t.get("pos")):
                continue
            for f in t.get("fs") or []:
                d = str(f.get("date") or "")
                if (f.get("score") or 0) > 0 and d[:4] == str(y) and d[5:7].isdigit() and int(d[5:7]) in months:
                    tests.append(f["score"])
        out["knowNew"] = {"v": _mean(tests), "d": f"Тести FS стажерів за півріччя · {len(tests)} тестів у фокусі"}
        bi = ds.get("bi") or {}
        bi_in = any(F["succNew"].has_trainee(d, "") for d in BI_DEPTS)
        ok = fail = 0
        for t in ds["trainees"]:
            s = t.get("st") or {}
            if t.get("dept") in BI_DEPTS or not (s.get("mgr") and s.get("hr")):
                continue
            if not F["succNew"].has_trainee(t.get("dept"), t.get("pos")):
                continue
            ok += s.get("status") == "Успішно"
            fail += s.get("status") == "Неуспішно"
        bs, bf = (bi.get("success") or 0, bi.get("fail") or 0) if bi_in else (0, 0)
        den = bs + bf + ok + fail
        out["succNew"] = {"v": (bs + ok) * 100 / den if den else None,
                          "d": (f"BI {round(bs)} з {round(bs + bf)}" if bi_in else "BI поза фокусом")
                          + (f" + ручні {ok} з {ok + fail}" if ok + fail else "")}
        cs = ds["csat"]
        out["csatNew"] = {"v": (cs["dist"][3] + cs["dist"][4]) * 100 / cs["n"] if cs["n"] else None,
                          "d": f"Анкета «КЦ. eNPS навчання ІІІ» · {cs['n']} відповідей · не залежить від фокусу"}
        for k in MANUAL_KEYS:
            out[k] = {"v": stored["manual"].get(k), "d": "Вноситься вручну", "manual": True}
        return out

    roles = []
    for role in ROLES:
        m = metrics(role["id"])
        items, idx, wsum, filled = [], 0.0, 0.0, True
        for key, label, w0 in role["items"]:
            t = stored["t"].get(f"{role['id']}:{key}") or {}
            w = t.get("w") if t.get("w") is not None else w0
            target = t.get("t")
            fact = m[key]["v"]
            ach = min(fact / target, 1) * 100 if fact is not None and target else None
            wsum += w
            if ach is not None:
                idx += ach * w / 100
            else:
                filled = False
            items.append({"key": key, "label": label, "fact": fact, "desc": m[key]["d"], "manual": m[key].get("manual", False),
                          "target": target, "weight": w, "weightDefault": w0, "achievement": ach,
                          "focus": key in FOCUS_METRICS})
        focus = {}
        for key in [k for k, _, _ in role["items"] if k in FOCUS_METRICS]:
            keys, custom = focus_keys(role["id"], key)
            focus[key] = {"keys": keys, "custom": custom, "label": FOCUS_METRICS[key]}
        roles.append({"id": role["id"], "title": role["title"], "goal": role["goal"], "items": items,
                      "index": idx if filled else None, "weightSum": wsum, "focus": focus})

    head = metrics("head")
    spec = metrics("spec")
    bi = ds.get("bi") or {}
    return {
        "half": half, "halves": [{"k": k, "label": l} for k, l in HALVES], "hasData": has_data,
        "metrics": {"knowNew": spec["knowNew"], "csatNew": spec["csatNew"], "succNew": head["succNew"],
                    "know": head["know"], "eng": head["eng"], "csat": head["csat"], "hiper": head["hiper"]},
        "churnNew": bi.get("fired"), "biAsOf": bi.get("asOf"),
        "roles": roles, "universe": uni, "focusMetrics": FOCUS_METRICS,
    }


# ---------- trainings journal ----------

TRN_FIELDS = ("title", "date", "trainer", "audience", "goal", "customer", "desc", "invited", "attended",
              "materials", "kpiTarget", "kpiFact", "kpiDone", "rating", "feedback")
TRN_DONE = ("", "Так", "Частково", "Ні", "Ще вимірюємо")


def clean_training(data):
    t = {k: str(data.get(k) or "").strip()[:4000] for k in TRN_FIELDS}
    if not t["title"]:
        raise ValueError("Вкажіть назву тренінгу")
    if t["date"]:
        if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", t["date"]):
            raise ValueError("Невірна дата")
    if t["kpiDone"] not in TRN_DONE:
        raise ValueError("Невірне значення «Ціль досягнута?»")
    for k in ("invited", "attended"):
        if t[k] and not re.fullmatch(r"\d{1,5}", t[k]):
            raise ValueError("Кількість осіб – ціле число")
    if t["rating"]:
        try:
            r = float(t["rating"].replace(",", "."))
        except ValueError:
            raise ValueError("Оцінка – число від 1 до 5")
        if not 1 <= r <= 5:
            raise ValueError("Оцінка – число від 1 до 5")
        t["rating"] = str(r).rstrip("0").rstrip(".")
    return t


def trainings(conn):
    out = []
    for r in conn.execute("SELECT id, data, created_by, created_login, created_at, updated_at, updated_by "
                          "FROM kc_trainings ORDER BY id"):
        t = json.loads(r["data"])
        t.update(id=r["id"], createdBy=r["created_by"], createdLogin=r["created_login"], createdAt=r["created_at"],
                 updatedAt=r["updated_at"], updatedBy=r["updated_by"])
        out.append(t)
    return out
