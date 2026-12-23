"""«Стажуються зараз» (COMFY START, retail): Feed «Наставництво Магазини →
Поточні стажери» (feed/pps-tutoring/get) — everyone in an internship right now,
with or without a mentor (agreed 2026-12-23).

«Премія за наставництво» (table trainees) only has people WITH a mentor, so
those without one are seen here alone. Feed keeps no history: rows that left
the list stay with their last known state (seen_at older than the last sync),
and trainees_now_days counts each day's totals.

Feed also sends phones, tax numbers and birth dates — never stored.
"""

import datetime
import json

from feed_sync import EXAM_NOT_TAKEN, FeedError, trainee_failure_reasons, trainee_success

# Feed's own schedule for sellers (progress_need): evenly over 60 days; the
# back-office programme is 60 days too (30 + 30), Feed just shows 100 there
PLAN_DAYS = 60

LABELS = {"prod": "Продавець", "kass": "Касир", "klad": "Комірник", "sm": "Сервіс менеджер", "tv": "Товарознавець",
          "zam": "Заступник з торгових процесів", "zam_it": "Заступник з ІТ-сервісів", "dir": "Керуючий магазином"}


def fetch_now(client):
    data = client.get("feed/pps-tutoring/get?lang=ua") or {}
    return data.get("rows") or []


def fetch_category_names(client, user_id):
    """The list has category ids only; a person's card has the names."""
    card = client.get(f"feed/pps-tutoring/newbie/{int(user_id)}?lang=ua") or {}
    marks = ((card.get("data") or {}).get("pps") or {}).get("marks") or []
    return {m["category_id"]: str((m.get("category") or {}).get("name") or "").strip()
            for m in marks if m.get("category_id") and (m.get("category") or {}).get("name")}


def position_label(kind, position):
    p = str(position or "").lower()
    if kind == "klad" and "викладки" in p:
        return "Фахівець з викладки"
    if kind == "prod" and "комп" in p:
        return "ІТ-фахівець"
    return LABELS.get(kind, position or kind)


def _iso(s):
    s = str(s or "").strip()
    if len(s) >= 10 and s[2] == "." and s[5] == ".":
        return f"{s[6:10]}-{s[3:5]}-{s[:2]}"
    return s[:10] or None


def to_row(e, today):
    """One Feed entry -> the stored fields."""
    u, pps, tutor = e.get("user") or {}, e.get("pps") or {}, e.get("tutor") or {}
    st = (pps.get("stats") or {}).get("stats") or {}
    sales, dates = e.get("sales") or [], e.get("dates") or {}
    shop = max(sales, key=lambda s: s.get("hours") or 0) if sales else {}
    start = _iso(dates.get("start") or shop.get("dt_start"))
    end = _iso(dates.get("end") or shop.get("dt_end"))
    kind = e.get("newbie_type")
    # an interim verdict: sellers once the evaluation has begun and there are
    # hours, back-office once Feed has their figures
    judged = bool(start and start <= today and shop.get("hours")) if kind == "prod" else bool(e.get("kpi"))
    ok = trainee_success(e) if judged else None
    reasons = trainee_failure_reasons(e) if ok == 0 else []
    if reasons == [EXAM_NOT_TAKEN]:  # everything else is met: too early to call it a failure
        ok = None
    marks = [[m["category_id"], m.get("count_themes") or 0, m.get("passed_themes") or 0,
              m.get("mark") or 0, _iso(m.get("dt_mark"))]
             for m in pps.get("marks") or [] if m.get("category_id") and m.get("count_themes")]
    return {
        "user_id": e.get("user_id") or u.get("id"), "name": " ".join(str(u.get("fioFull") or "").split()),
        "region": str(u.get("reg") or "").strip(), "store": str(u.get("mag") or "").strip(),
        "type": kind, "position": position_label(kind, u.get("position")), "pps_id": e.get("pps_id"),
        "assigned": _iso(pps.get("assign")), "eval_start": start, "eval_end": end,
        "mentor_id": tutor.get("user_id") or None, "mentor": (str(tutor.get("fio") or "").strip() or None) if tutor.get("user_id") else None,
        "progress": (pps.get("stats") or {}).get("progress"),
        "done": st.get("finished"), "going": st.get("not_finished"), "todo": st.get("not_started"),
        "mark": pps.get("mark") or None, "exam": pps.get("final_test_mark") or None, "finished": _iso(pps.get("finish")),
        "hours": shop.get("hours") if kind == "prod" else None, "ok": ok,
        "reasons": json.dumps(reasons, ensure_ascii=False),
        "marks": json.dumps(marks),
    }


COLS = ("user_id", "name", "region", "store", "type", "position", "pps_id", "assigned", "eval_start", "eval_end",
        "mentor_id", "mentor", "progress", "done", "going", "todo", "mark", "exam", "finished", "hours", "ok",
        "reasons", "marks")


def last_seen(conn):
    return conn.execute("SELECT MAX(seen_at) AS at FROM trainees_now").fetchone()["at"]


def looks_partial(conn, rows):
    """A regional login gets its own region only — not to be taken for the whole network."""
    r = conn.execute("SELECT COUNT(DISTINCT region) AS regs, COUNT(*) AS n FROM trainees_now WHERE seen_at = ?",
                     (last_seen(conn),)).fetchone()
    return bool(r["n"]) and (len({x["region"] for x in rows}) < r["regs"] or len(rows) < r["n"] * 0.5)


def save(conn, rows, now, today):
    sql = (f"INSERT INTO trainees_now ({', '.join(COLS)}, first_seen, seen_at) VALUES ({','.join('?' * (len(COLS) + 2))}) "
           f"ON CONFLICT(user_id) DO UPDATE SET {', '.join(f'{c} = excluded.{c}' for c in COLS[1:])}, seen_at = excluded.seen_at")
    for r in rows:
        conn.execute(sql, [r[c] for c in COLS] + [now, now])
    conn.execute("DELETE FROM trainees_now_days WHERE day = ?", (today,))
    conn.execute("INSERT INTO trainees_now_days (day, region, position, n, no_mentor) "
                 "SELECT ?, region, position, COUNT(*), SUM(mentor_id IS NULL) FROM trainees_now WHERE seen_at = ? GROUP BY region, position",
                 (today, now))


def sync(client, get_db, guard=False):
    """-> how many people are saved; None = skipped (a partial list)."""
    today = datetime.date.today().isoformat()
    rows = [r for r in (to_row(e, today) for e in fetch_now(client)) if r["user_id"] and r["name"]]
    if not rows:
        return 0
    conn = get_db()
    try:
        if guard and looks_partial(conn, rows):
            return None
        known = {r["id"] for r in conn.execute("SELECT id FROM pps_categories")}
    finally:
        conn.close()
    names, tried = {}, set()
    for r in rows:  # one card per programme that has categories without a name
        ids = {m[0] for m in json.loads(r["marks"])}
        if r["pps_id"] in tried or not ids - known - set(names):
            continue
        tried.add(r["pps_id"])
        try:
            names.update(fetch_category_names(client, r["user_id"]))
        except FeedError:
            pass  # the names come with the next sync
    conn = get_db()
    try:
        conn.executemany("INSERT INTO pps_categories (id, name) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET name = excluded.name",
                         list(names.items()))
        save(conn, rows, datetime.datetime.utcnow().isoformat() + "Z", today)
        conn.commit()
    finally:
        conn.close()
    return len(rows)


def dataset(conn, allowed=None):
    """allowed(region) — the regional team's own regions."""
    at = last_seen(conn)
    today = datetime.date.today()
    out = []
    for r in conn.execute("SELECT * FROM trainees_now WHERE seen_at = ? ORDER BY name", (at,)):
        if allowed and not allowed(r["region"]):
            continue
        days = (today - datetime.date.fromisoformat(r["assigned"])).days if r["assigned"] else None
        need = min(100, round(days / PLAN_DAYS * 100, 1)) if days is not None else None
        out.append({
            "id": r["user_id"], "name": r["name"], "region": r["region"], "store": r["store"], "type": r["type"],
            "position": r["position"], "assigned": r["assigned"], "days": days, "evalStart": r["eval_start"], "evalEnd": r["eval_end"],
            "over": bool(r["eval_end"] and r["eval_end"] < today.isoformat()),
            "mentor": r["mentor"], "progress": r["progress"], "need": need,
            "behind": days is not None and days > 2 and r["progress"] is not None and r["progress"] < need,
            "done": r["done"], "going": r["going"], "todo": r["todo"], "mark": r["mark"], "exam": r["exam"],
            "finished": r["finished"], "hours": r["hours"], "ok": r["ok"], "reasons": json.loads(r["reasons"] or "[]"),
            "marks": json.loads(r["marks"] or "[]"),
        })
    cats = {str(r["id"]): r["name"] for r in conn.execute("SELECT id, name FROM pps_categories")}
    days = [dict(r) for r in conn.execute("SELECT day, region, position, n, no_mentor AS noMentor FROM trainees_now_days "
                                          "WHERE day >= ? ORDER BY day", ((today - datetime.timedelta(days=60)).isoformat(),))
            if not allowed or allowed(r["region"])]
    return {"rows": out, "categories": cats, "days": days, "syncedAt": at}
