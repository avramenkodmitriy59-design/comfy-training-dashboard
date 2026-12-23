"""«Залученість до навчання» of the stores (agreed 2026-12-17 / 2026-12-22):
the average over people of the share of their assigned training they passed.

- person's progress = passed lessons / lessons that count: every passed one and
  every unpassed one whose deadline is over (an open lesson nobody had to
  finish yet doesn't pull the figure down);
- lessons only, for every position: sellers' АТТ is not counted (decided
  2026-12-22 — «has a mark = 100%» for nearly every seller inflated the figure;
  АТТ has its own page, «Атестація» → «Продавець»);
- IT specialists are left out up to 2026: they got the sellers' АТТ topics, which
  this report doesn't show; from 2027 they are assigned lessons like the rest;
- nothing assigned — not in the average, shown apart as «охоплення»;
- hired less than 30 days before the end of the quarter (or today, while it
  runs) — left out;
- the whole year («2026 рік», see year_scope): the same, over all its lessons.
"""

import datetime
import re

MIN_DAYS = 30
# same in app.js: IT_POSITIONS / itByAtt
IT_POSITIONS = {"Фахівець по роботі з комп`ютерними системами", "ІТ фахівець"}
IT_LESSONS_FROM = 2027


def it_by_att(label):
    m = re.search(r"\b(20\d{2})\b", label or "")
    return bool(m) and int(m.group(1)) < IT_LESSONS_FROM


def newcomer_cutoff(label, today):
    """Hired after this date = under 30 days of work in the quarter."""
    m = re.match(r"(?:([1-4]) квартал )?(\d{4})( рік)?$", label or "")
    if not m or bool(m.group(1)) == bool(m.group(3)):
        return None
    q, y = int(m.group(1) or 4), int(m.group(2))
    end = datetime.date(y + (q == 4), q * 3 % 12 + 1, 1) - datetime.timedelta(days=1)
    return (min(end, today) - datetime.timedelta(days=MIN_DAYS)).isoformat()


def _name(s):
    return " ".join((s or "").split())


def _newcomers(conn, cutoff):
    if not cutoff:
        return set()
    out = set()
    for table in ("employee_history", "company_history"):
        out |= {_name(r["name"]) for r in conn.execute(
            f"SELECT DISTINCT name FROM {table} WHERE status = 'Прийнятий' AND date_start > ?", (cutoff,))}
    return out


def _bucket():
    return {"people": 0, "covered": 0, "n": 0, "sum": 0.0, "n80": 0}


def compute(conn, period, where_sql, params, region="", store="", position="", topics_id=None, files=None, now=None):
    """where_sql / params — the page's filters except region, store and position:
    those are applied here, so that byRegion keeps every region and byPosition
    every position for comparison.
    topics_id — period_id of the lessons (a year's own id isn't one); files —
    {(name, store, position): (passed, not passed)} of the year's quarters
    uploaded by file, on top of the lessons."""
    now = now or datetime.datetime.now()
    pid = period["id"]
    cutoff = newcomer_cutoff(period["label"], now.date())
    fresh = _newcomers(conn, cutoff)
    lessons = {}
    has_topics = False
    for t in conn.execute(
            "SELECT name, store, position, COUNT(mark) AS done, "
            "SUM(CASE WHEN mark IS NULL AND COALESCE(dt_end, '') < ? THEN 1 ELSE 0 END) AS missed "
            "FROM detail_topics WHERE period_id = ? GROUP BY name, store, position",
            (now.strftime("%Y-%m-%d %H:%M:%S"), topics_id or pid)):
        has_topics = True
        lessons[(t["name"], t["store"], t["position"])] = (t["done"], t["missed"])
    conf = {r["position"]: (r["segment"], r["first_line"]) for r in conn.execute(
        "SELECT position, segment, first_line FROM positions_config")}

    dist = {"p0": 0, "p1_49": 0, "p50_99": 0, "p100": 0}  # people by progress, as in the КЦ chart
    groups = {k: _bucket() for k in ("all", "front", "back", "first")}
    by_position, by_region = {}, {}
    by_store = {}  # region -> store -> bucket; only the picked region (or the picked store's) is returned
    skipped = it_skipped = 0
    skip_it = it_by_att(period["label"])

    def add(b, covered, v):
        b["people"] += 1
        b["covered"] += covered
        if v is not None:
            b["n"] += 1
            b["sum"] += v
            b["n80"] += v >= 80

    for r in conn.execute(f"SELECT region, store, position, name, assigned, completed FROM details WHERE {where_sql}", params):
        here = (not region or r["region"] == region) and (not store or r["store"] == store)
        picked = not position or r["position"] == position
        mine = here and picked
        if skip_it and r["position"] in IT_POSITIONS:
            it_skipped += mine
            continue
        if _name(r["name"]) in fresh:
            skipped += mine
            continue
        if has_topics:  # Feed sync: deadlines are known
            done, missed = lessons.get((r["name"], r["store"], r["position"]), (0, 0))
            more = (files or {}).get((r["name"], r["store"], r["position"]), (0, 0))
            done, missed = done + more[0], missed + more[1]
        else:  # a period uploaded by file: totals only
            done, missed = r["completed"] or 0, (r["assigned"] or 0) - (r["completed"] or 0)
        covered = bool(r["assigned"])
        v = done * 100 / (done + missed) if done + missed > 0 else None
        if picked:
            add(by_region.setdefault(r["region"], _bucket()), covered, v)
            if region or store:
                add(by_store.setdefault(r["region"], {}).setdefault(r["store"], _bucket()), covered, v)
        if here:
            add(by_position.setdefault(r["position"], _bucket()), covered, v)
        if not mine:
            continue
        add(groups["all"], covered, v)
        if v is not None:
            dist["p0" if v <= 0 else "p100" if v >= 100 else "p1_49" if v < 50 else "p50_99"] += 1
        segment, first = conf.get(r["position"], ("back", 0))
        add(groups["front" if segment == "front" else "back"], covered, v)
        if first:
            add(groups["first"], covered, v)
    of = region or next((reg for reg, stores in by_store.items() if store in stores), "")
    return {"periodId": pid, "label": period["label"], "groups": groups, "dist": dist, "byPosition": by_position,
            "byRegion": by_region, "byStore": {"region": of, "stores": by_store.get(of, {})} if of else None,
            "newcomers": skipped, "itSkipped": it_skipped, "deadlines": has_topics}
