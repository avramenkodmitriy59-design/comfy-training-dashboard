"""«Стартове навчання» КЦ: the contact centre's newcomers.

Sources (agreed 2026-12-07):
- Feed «Наставництво Контакт-Центр» (cc-tutoring/get): who is in a start
  programme now — programme, steps, the final FS test. Feed lists only the
  current ones, so kc_trainees keeps everyone seen sync by sync;
- CSAT: the 1–5 answer to «…навчальний матеріал був тобі зручним…» in the
  programme's last eNPS form («КЦ. eNPS навчання ІІІ»). The answers sit only
  in each trainee's card (cc-tutoring/newbie/<id>), so a card is read once,
  for whoever finished that form and isn't in kc_csat yet;
- the customer's own dashboard (their HTML), imported once: the trainees of
  2026 since 21.04, 92 CSAT answers (to the date of their list), the training
  groups 2022–2026, the BI «Ефективність стажерів КЦ» figures;
- by hand: BI figures, adaptation statuses (status, reason, approvals).

Rules (the customer's): a trainee is in adaptation for 3 months; before 2025
success = final test ≥ 80%, from 2025 — BI for the sales groups and СПП, the
team's approved statuses for the rest; СПП has no final test.
"""

import datetime
import json
import re

PASS = 80
KC_DEPTS = ("Групи продажу", "Оранж (складні замовлення)", "Відділ підтримки", "Чат і соц. медіа",
            "Безготівкові оплати", "СПП", "Телемаркетинг", "Контроль якості", "Аутсорсинг", "Адміністрація КЦ")
STATUSES = ["Успішно", "Неуспішно", "Ще стажується", "Звільнений під час стажування"]
BI_FIELDS = ("trainees", "success", "fail", "notFinished", "fired", "completed")
CSAT_FORM = "КЦ. eNPS навчання ІІІ"
_CSAT_Q = re.compile(r"навчальний\s+матеріал", re.I)


def name_key(name):
    s = " ".join(str(name or "").replace("’", "'").replace("`", "'").replace("ʼ", "'").split()).lower()
    return s.replace("ё", "е")


def ua_date(s):
    """«04.05.2026» -> «2026-05-04»; ISO passes through; else None."""
    s = str(s or "").strip()
    m = re.fullmatch(r"(\d{1,2})\.(\d{1,2})\.(\d{4})", s)
    if m:
        return f"{m.group(3)}-{int(m.group(2)):02d}-{int(m.group(1)):02d}"
    return s[:10] if re.match(r"\d{4}-\d{2}-\d{2}", s) else None


def _now():
    return datetime.datetime.utcnow().isoformat(timespec="seconds") + "Z"


# ---------- Feed ----------

def _items(entry):
    return (((entry.get("props") or {}).get("program") or {}).get("props") or {}).get("items") or []


def _is_last_enps(name):
    """The programme's closing survey — «… eNPS навчання ІІІ» (not І / ІІ)."""
    n = " ".join(str(name or "").split())
    return "enps" in n.lower() and n.endswith("ІІІ")


def feed_trainee_rows(entries, cc_unit):
    """cc-tutoring/get rows -> trainee dicts (КЦ people only: a retail seller
    given an FS course shows up there too)."""
    out = []
    for e in entries or []:
        props = e.get("props") or {}
        u = props.get("user") or {}
        name = " ".join(str(u.get("name") or "").split())
        if not name:
            continue
        reg, mag = str(u.get("reg") or "").strip(), str(u.get("mag") or "").strip()
        active = bool(u.get("position"))
        dept, grp = cc_unit(reg, mag) if (reg or mag) else ("", "")
        if active and dept not in KC_DEPTS:
            continue
        fs, enps_done = [], None
        for it in _items(e):
            ip = it.get("props") or {}
            log, proc = ip.get("log") or {}, ip.get("process") or {}
            if it.get("item_type") == "schedule" and log.get("finished") and proc.get("mark") is not None:
                fs.append({"test": " ".join(str(ip.get("name") or "").split()), "score": round(float(proc["mark"]), 2),
                           "date": str(log["finished"])[:10]})
            if it.get("item_type") == "form" and _is_last_enps(ip.get("name")) and log.get("finished"):
                enps_done = str(log["finished"])
        prog = props.get("progress") or {}
        tutors = props.get("tutors")
        out.append({
            "key": name_key(name), "name": name, "user_id": u.get("id") or e.get("user_id"),
            "prog": " ".join(str((props.get("program") or {}).get("name") or "").split()),
            "start": str(e.get("dt") or "")[:10] or None, "active": 1 if active else 0,
            "dept": dept if active else "", "grp": grp if active else "",
            "pos": " ".join(str(u.get("position") or "").split()),
            "fs": fs, "steps_done": prog.get("done"), "steps_cnt": prog.get("cnt"),
            "mentor": "Так" if tutors else None, "enps_done": enps_done,
        })
    return out


def save_feed_trainees(conn, rows):
    now = _now()
    for r in rows:
        conn.execute(
            "INSERT INTO kc_trainees (key, name, user_id, prog, start, active, dept, grp, pos, fs, steps_done, steps_cnt, "
            "mentor, source, seen_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?, 'feed', ?) "
            "ON CONFLICT(key) DO UPDATE SET name = excluded.name, user_id = excluded.user_id, prog = excluded.prog, "
            "start = COALESCE(excluded.start, kc_trainees.start), active = excluded.active, "
            # a dismissed trainee has no department in Feed any more — keep the last known one
            "dept = CASE WHEN excluded.active = 1 THEN excluded.dept ELSE kc_trainees.dept END, "
            "grp = CASE WHEN excluded.active = 1 THEN excluded.grp ELSE kc_trainees.grp END, "
            "pos = CASE WHEN excluded.active = 1 THEN excluded.pos ELSE kc_trainees.pos END, "
            "fs = CASE WHEN excluded.fs != '[]' THEN excluded.fs ELSE kc_trainees.fs END, "
            "steps_done = excluded.steps_done, steps_cnt = excluded.steps_cnt, "
            "mentor = COALESCE(excluded.mentor, kc_trainees.mentor), seen_at = excluded.seen_at",
            (r["key"], r["name"], r["user_id"], r["prog"], r["start"], r["active"], r["dept"], r["grp"], r["pos"],
             json.dumps(r["fs"], ensure_ascii=False), r["steps_done"], r["steps_cnt"], r["mentor"], now))


def csat_since(conn):
    meta = get_value(conn, "csat_meta") or {}
    return meta.get("since") or "2000-01-01"


def csat_candidates(conn, rows):
    """Trainees who finished the closing eNPS form after the imported answers
    and whose answer we don't have yet -> [(user_id, name, finished_at)]."""
    since = csat_since(conn)
    have = {r["key"] for r in conn.execute("SELECT key FROM kc_csat")}
    return [(r["user_id"], r["name"], r["enps_done"]) for r in rows
            if r["user_id"] and r["enps_done"] and r["enps_done"][:10] > since and str(r["user_id"]) not in have]


def _walk(o):
    if isinstance(o, dict):
        yield o
        for v in o.values():
            yield from _walk(v)
    elif isinstance(o, list):
        for v in o:
            yield from _walk(v)


def _score(v):
    if isinstance(v, (int, float)) and not isinstance(v, bool):
        return int(v) if 1 <= v <= 5 and float(v).is_integer() else None
    m = re.fullmatch(r"\s*([1-5])\s*", str(v or ""))
    return int(m.group(1)) if m else None


def extract_csat(newbie):
    """The 1–5 answer to the «навчальний матеріал» question of the closing eNPS
    form in a cc-tutoring/newbie/<id> card -> int or None.
    The card keeps the chosen option id in report.form.process.props.given_answers
    {question_id: [{answer_id}]}; the option's text (1–5) is in the question's
    props.content."""
    for it in _items(newbie or {}):
        ip = it.get("props") or {}
        if it.get("item_type") != "form" or not _is_last_enps(ip.get("name")):
            continue
        form = (ip.get("report") or {}).get("form") or {}
        given = (((form.get("process") or {}).get("props") or {}).get("given_answers")) or {}
        for q in _walk(form.get("item") or {}):
            if not (isinstance(q.get("text"), str) and _CSAT_Q.search(q["text"]) and q.get("id") is not None):
                continue
            options = {o.get("id"): o.get("text") for o in ((q.get("props") or {}).get("content") or []) if isinstance(o, dict)}
            for a in given.get(str(q["id"])) or given.get(q["id"]) or []:
                s = _score(options.get(a.get("answer_id")))
                if s:
                    return s
            return None
    return None


def save_csat(conn, user_id, name, score, at):
    conn.execute("INSERT INTO kc_csat (key, name, score, answered_at) VALUES (?,?,?,?) "
                 "ON CONFLICT(key) DO UPDATE SET score = excluded.score, answered_at = excluded.answered_at",
                 (str(user_id), name, int(score), at))


# ---------- manual values ----------

def get_value(conn, k):
    row = conn.execute("SELECT v FROM kc_values WHERE k = ?", (k,)).fetchone()
    return json.loads(row["v"]) if row else None


def set_value(conn, k, v, by=None):
    conn.execute("INSERT INTO kc_values (k, v, updated_at, updated_by) VALUES (?,?,?,?) "
                 "ON CONFLICT(k) DO UPDATE SET v = excluded.v, updated_at = excluded.updated_at, updated_by = excluded.updated_by",
                 (k, json.dumps(v, ensure_ascii=False), _now(), by))


# ---------- the customer's dashboard, once ----------

def _txt(v, limit=300):
    return " ".join(str(v if v is not None else "").split())[:limit]


def _num(v):
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def _set_date(s):
    """A group's start: «13.06.2022» -> ISO, «05.2025» -> «2025-05»."""
    m = re.fullmatch(r"(\d{1,2})\.(\d{4})", str(s or "").strip())
    return f"{m.group(2)}-{int(m.group(1)):02d}" if m else ua_date(s)


def import_customer(conn, data, by=None):
    """window.DATA of «Дашборд навчання КЦ.html»: trainees, training groups,
    CSAT answers, BI. Feed-collected fields of a trainee win over the file."""
    trainees = [t for t in data.get("trainees") or [] if _txt(t.get("n"))]
    hist = [h for h in data.get("hist") or [] if _txt(h.get("n")) and re.fullmatch(r"\d{4}", str(h.get("y") or ""))]
    for t in trainees:
        h = t.get("hist") or {}
        fs = [{"test": _txt(f.get("test")), "score": _num(f.get("score")), "date": ua_date(f.get("date"))}
              for f in t.get("fs") or [] if _num(f.get("score")) is not None]
        conn.execute(
            "INSERT INTO kc_trainees (key, name, prog, start, active, dept, grp, pos, fs, mentor, fmt, hist_st, hist_reason, "
            "hist_init, source) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?, 'import') "
            "ON CONFLICT(key) DO UPDATE SET mentor = COALESCE(kc_trainees.mentor, excluded.mentor), fmt = excluded.fmt, "
            "hist_st = excluded.hist_st, hist_reason = excluded.hist_reason, hist_init = excluded.hist_init, "
            "dept = CASE WHEN COALESCE(kc_trainees.dept, '') = '' THEN excluded.dept ELSE kc_trainees.dept END, "
            "fs = CASE WHEN COALESCE(kc_trainees.fs, '[]') = '[]' THEN excluded.fs ELSE kc_trainees.fs END",
            (name_key(t["n"]), _txt(t["n"]), _txt(t.get("prog")), ua_date(t.get("start")), 1 if t.get("active") else 0,
             _txt(t.get("dept")), _txt(t.get("grp")), _txt(t.get("pos")), json.dumps(fs, ensure_ascii=False),
             _txt(h.get("mentor")) or None, _txt(h.get("fmt")) or None, _txt(h.get("st")) or None,
             _txt(h.get("reason")) or None, _txt(h.get("init")) or None))
    years = sorted({str(h["y"]) for h in hist})
    conn.executemany("DELETE FROM kc_groups WHERE y = ?", [(y,) for y in years])
    conn.executemany(
        "INSERT INTO kc_groups (y, set_date, name, dir, grp, mentor, score, st, reason, reason_d, fmt, init, src) "
        "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
        [(str(h["y"]), _set_date(h.get("set")), _txt(h["n"]), _txt(h.get("dir")), _txt(h.get("grp")), _txt(h.get("mentor")),
          _num(h.get("score")), _txt(h.get("st")), _txt(h.get("reason")), _txt(h.get("reasonD"), 500), _txt(h.get("fmt")),
          _txt(h.get("init")), _txt(h.get("src"))) for h in hist])
    enps = data.get("enps") or {}
    dist = [int(x or 0) for x in (enps.get("dist") or [])][:5]
    # the date their trainee list was taken: «07.12.2026 (стажери — 04.12.2026)»
    dates = re.findall(r"\d{2}\.\d{2}\.\d{4}", str(data.get("updated") or ""))
    since = ua_date(dates[-1]) if dates else datetime.date.today().isoformat()
    if len(dist) == 5 and sum(dist):
        conn.execute("DELETE FROM kc_csat WHERE key LIKE 'import:%'")
        n = 0
        for score, cnt in enumerate(dist, start=1):
            for _ in range(cnt):
                n += 1
                conn.execute("INSERT INTO kc_csat (key, score, answered_at) VALUES (?,?,?)", (f"import:{n}", score, since))
        set_value(conn, "csat_meta", {"form": _txt(enps.get("form")) or CSAT_FORM, "since": since, "imported": n}, by)
    bi = data.get("bi") or {}
    if bi and get_value(conn, "bi") is None:
        set_value(conn, "bi", {**{k: _num(bi.get(k)) for k in BI_FIELDS}, "asOf": ua_date(bi.get("asOf"))}, by)
    return {"trainees": len(trainees), "groups": len(hist), "years": years, "csat": sum(dist)}


# ---------- the page ----------

def dataset(conn):
    status = {r["key"]: dict(r) for r in conn.execute("SELECT * FROM kc_trainee_status")}
    trainees = []
    for r in conn.execute("SELECT * FROM kc_trainees ORDER BY start DESC, name"):
        t = dict(r)
        t["fs"] = json.loads(t["fs"] or "[]")
        s = status.get(t["key"])
        t["st"] = {k: s.get(k) for k in ("status", "why", "mgr", "hr", "updated_at", "updated_by")} if s else None
        trainees.append(t)
    groups = [dict(r) for r in conn.execute("SELECT * FROM kc_groups ORDER BY y, set_date, name")]
    dist = [0] * 5
    for r in conn.execute("SELECT score, COUNT(*) AS n FROM kc_csat GROUP BY score"):
        if 1 <= r["score"] <= 5:
            dist[r["score"] - 1] = r["n"]
    meta = get_value(conn, "csat_meta") or {}
    bi_row = conn.execute("SELECT v, updated_at, updated_by FROM kc_values WHERE k = 'bi'").fetchone()
    return {
        "today": datetime.date.today().isoformat(), "pass": PASS, "statuses": STATUSES,
        "trainees": trainees, "groups": groups,
        "csat": {"dist": dist, "n": sum(dist), "form": meta.get("form") or CSAT_FORM, "since": meta.get("since")},
        "bi": json.loads(bi_row["v"]) if bi_row else None,
        "biUpdated": {"at": bi_row["updated_at"], "by": bi_row["updated_by"]} if bi_row else None,
    }
