"""Кадровий резерв КЦ («Leader Hub КЦ»): the contact-centre programme toward
«старша зміна» — what became of each participant, read off «Історія
працівника (компанія)» (the КЦ is the units «Колл-Центр» / «Аутсорсинг КЦ»
there), plus vacancies / appointments of the target post and the
potentials marked by hand. Kept apart from reserve.py: the stores' reserve
lives on the store history, regions and stores, none of which the КЦ has.

Rules (agreed 2026-12-03):
- target post «старша зміна»: «Фахівець з координації роботи…», Team-Lead,
  «Старший продавець КЦ» (the form says «Старший зміни/продавця»);
  керівник / супервізор / начальник are above it;
- statuses as in the stores' Leader Hub: «Кадровий резерв» — in the reserve,
  «ІПР» — a potential; «Призначення» when the history shows the target post
  from the stream start;
- potentials: «ІПР» automatically + anyone in the КЦ below the target marked
  by hand (kc_reserve_status); «Не в резерві» takes someone out.

Stage 4 (agreed 2026-12-07) — the same logic as the stores' reserve, with
відділи / групи instead of regions / stores and two target posts:
«Старша зміна» (rank 2, Leader Hub КЦ) and «Керівник групи» (rank 3,
керівники груп / служб, супервізори; no programme yet — potentials only).
A potential is marked toward the next level up (specialist -> старша зміна,
старша зміна -> керівник групи). Need per year = vacancies of the post over
the last 2 years / 2 (vacancy = dismissal, promotion, demotion, leaving the КЦ).
"""

import datetime
import re

KC_UNITS = ("Колл-Центр", "Аутсорсинг КЦ")
TARGET_RANK = 2  # «Старша зміна» — the Leader Hub КЦ target
TARGETS = [
    {"key": "senior", "label": "Старша зміна", "rank": 2, "prog": True},
    {"key": "lead", "label": "Керівник групи", "rank": 3, "prog": False},
]
NEED_DAYS = 730  # need per year = vacancies over 2 years / 2
APPOINTMENTS_SINCE = "2024-01-01"
GRAD_STATUSES = {"Кадровий резерв", "ІПР", "Призначення"}
AUTO_APPOINTED_FROM = {"Кадровий резерв", "ІПР", "", None, "Навчається"}
MANUAL_STATUSES = ["Кадровий резерв", "Потенційний", "Не в резерві"]
WINDOW_DAYS = 760  # a rolling 12 months plus the previous year

# the history still has the old title for «Фахівець із зв'язків зі споживачами»
_RENAMES = {"оператор": "Фахівець із зв'язків зі споживачами"}


def position_name(title):
    t = " ".join(str(title or "").split())
    return _RENAMES.get(t.lower(), t) or "—"


def kc_rank(title):
    """1 — specialists, 2 — «старша зміна», 3 — «керівник групи» (керівник
    групи / служби, супервізор, проєкт-менеджер), 4 — керівники відділів and up."""
    t = " ".join(str(title or "").lower().split())
    if any(w in t for w in ("начальник", "директор", "керівник відділу", "керівник колл-центру", "керівник проекту",
                            "керівник проєкту", "керівник управління", "адміністратор блоку")):
        return 4
    if any(w in t for w in ("керівник", "супервізор", "супервизор", "проект-менеджер", "проєкт-менеджер")):
        return 3
    if "координац" in t or "team-lead" in t or "тімлід" in t or "старший продавець" in t or (
            "старш" in t and "змін" in t):
        return TARGET_RANK
    return 1


def name_key(name):
    s = str(name or "").lower().replace("`", "'").replace("’", "'").replace("ʼ", "'")
    return " ".join(re.sub(r"[^\w' -]", " ", s).split())


def split_tabs(value):
    """«36128; 37372» / 35776.0 -> ['36128', '37372'] / ['35776']."""
    out = []
    for x in re.split(r"[;,/\s]+", str(value or "")):
        x = x.strip()
        if re.fullmatch(r"\d+(\.0+)?", x):
            out.append(str(int(float(x))))
    return out


def _days(a, b):
    try:
        return (datetime.date.fromisoformat(b[:10]) - datetime.date.fromisoformat(a[:10])).days
    except (TypeError, ValueError):
        return 9999


def _fresh_hire(prev, row):
    return row["status"] == "Прийнятий" and (
        prev is None or prev["status"] == "Звільнений" or _days(prev["date_end"], row["date_start"]) > 1)


def _feed_units(conn):
    """name key -> (відділ, група) from the latest КЦ «Все навчання» period in Feed."""
    p = conn.execute("SELECT id FROM periods WHERE stream_type = 'kc_overall' ORDER BY uploaded_at DESC LIMIT 1").fetchone()
    if not p:
        return {}
    return {name_key(r["name"]): (r["region"], r["store"], r["position"])
            for r in conn.execute("SELECT name, region, store, position FROM details WHERE period_id = ?", (p["id"],))}


def _person(pid, tabs, rows, today, units):
    rows = sorted(rows, key=lambda r: (r["date_start"] or "", r["status"] == "Звільнений"))
    if not rows:
        return {"id": pid, "tabs": tabs, "found": False, "work": None, "ev": []}
    last = rows[-1]
    work = last["status"] != "Звільнений" and (last["date_end"] or "") >= today
    held = rows[-2] if last["status"] == "Звільнений" and len(rows) > 1 else last
    ev, prev = [], None
    for r in rows:
        if r["status"] == "Звільнений":
            prev = None
            continue
        rank = kc_rank(r["position"]) if r["unit"] in KC_UNITS else 0
        if prev is not None and position_name(r["position"]) != prev[0]:
            ev.append({"d": r["date_start"], "frm": prev[0], "to": position_name(r["position"]),
                       "mv": "up" if rank > prev[1] else "down" if rank < prev[1] else "same", "rank": rank,
                       "unit": r["unit"] or r["dept"]})
        prev = (position_name(r["position"]), rank)
    hire = next((r["date_start"] for r in reversed(rows) if r["status"] == "Прийнятий"), rows[0]["date_start"])
    in_kc = held["unit"] in KC_UNITS
    unit = units.get(name_key(last["name"])) or (None, None, None)
    return {"id": pid, "tabs": tabs, "found": True, "name": last["name"], "work": work, "inKc": in_kc,
            "pos": position_name(held["position"]), "rank": kc_rank(held["position"]) if in_kc else 0,
            "place": held["unit"] if in_kc else (held["dept"] or held["unit"]),
            "dept": unit[0], "group": unit[1], "hire": hire,
            "dismissed": last["date_start"] if last["status"] == "Звільнений" else None, "ev": ev}


def import_team(conn, data):
    """Past streams of Leader Hub КЦ from the training team's data.json (`kc`:
    start, finish, parts, apps). A year loaded from the КЦ department's own file
    stays as it is; its missing dates are filled in. Returns the participants' number."""
    from kc_managers import _unit
    from lh_feedback import _txt, _year
    if not isinstance(data, dict):
        return 0
    lst = lambda k: [x for x in (data.get(k) if isinstance(data.get(k), list) else []) if isinstance(x, dict)]

    def num(v):
        return float(v) if isinstance(v, (int, float)) and not isinstance(v, bool) and 0 <= v <= 100 else None

    def date(k, y):
        v = (data.get(k) if isinstance(data.get(k), dict) else {}).get(f"KC{y}")
        try:
            return datetime.date.fromisoformat(str(v)).isoformat()
        except ValueError:
            return None

    own = {r["year"] for r in conn.execute("SELECT DISTINCT year FROM kc_lh_participants WHERE COALESCE(source, '') <> 'team'")}
    rows, orange, years = [], {}, set()
    for p in lst("parts"):
        y, name = _year(p.get("year")), _txt(p.get("name"), 200)
        if not y or not name:
            continue
        years.add(y)
        if y in own:
            continue
        pos = _txt(p.get("pos_in"), 200)
        dept = _unit({"dept": p.get("dep"), "pos": pos})[0]
        if dept.startswith("Оранж") and "скарг" in (_txt(p.get("dep"), 200) or "").lower():
            orange[y] = orange.get(y, 0) + 1
        tabs = p.get("tabs") if isinstance(p.get("tabs"), list) else [p.get("tabs")]
        direction = _txt(p.get("napr"), 100)
        rows.append((y, name, ";".join(split_tabs(";".join(str(t) for t in tabs if t))), direction, pos, "Запрошуємо до навчання",
                     _txt(p.get("status"), 100) or "", _txt(p.get("note"), 1000), num(p.get("test")), num(p.get("dzp")), dept, "team"))
    new = sorted({(r[0],) for r in rows})
    conn.executemany("DELETE FROM kc_lh_participants WHERE year = ?", new)
    conn.executemany("INSERT INTO kc_lh_participants (year, name, tabs, direction, position, selection, status, comment2, test, "
                     "homework, dept_start, source) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)", rows)
    for y in sorted(years):
        conn.execute("INSERT INTO kc_lh_streams (year, date_start, date_end) VALUES (?,?,?) ON CONFLICT(year) DO UPDATE SET "
                     "date_start = COALESCE(date_start, excluded.date_start), date_end = COALESCE(date_end, excluded.date_end)",
                     (y, date("start", y), date("finish", y)))
    # applications know only the file's department: «Відділ скарг» holds both our
    # «Відділ підтримки» and Оранж — as many go to Оранж as it has participants
    apps = []
    for a in lst("apps"):
        y, dep = _year(a.get("y")), _txt(a.get("dep"), 200) or ""
        if (y,) not in new:
            continue
        dept = _unit({"dept": dep})[0] if dep.strip("—- ") else None
        if dept == "Відділ підтримки" and orange.get(y):
            orange[y] -= 1
            dept = "Оранж (складні замовлення)"
        apps.append(("KC", y, dept))
    if apps:
        conn.executemany("DELETE FROM lh_applications WHERE program = 'KC' AND year = ?", sorted({(a[1],) for a in apps}))
        conn.executemany("INSERT INTO lh_applications (program, year, region) VALUES (?,?,?)", apps)
    return len(rows)


def kc_dataset(conn, today=None):
    today_d = today or datetime.date.today()
    today = today_d.isoformat()
    since = (today_d - datetime.timedelta(days=WINDOW_DAYS)).isoformat()
    units = _feed_units(conn)
    marks = ",".join("?" * len(KC_UNITS))
    kc_tabs = {r["tab"] for r in conn.execute(f"SELECT DISTINCT tab FROM company_history WHERE unit IN ({marks})", KC_UNITS)}

    def rows_of(tabs):
        if not tabs:
            return []
        q = ",".join("?" * len(tabs))
        return [dict(r) for r in conn.execute(
            f"SELECT tab, name, position, dept, unit, status, date_start, date_end FROM company_history "
            f"WHERE tab IN ({q}) ORDER BY date_start", tuple(tabs))]

    by_tab = {}
    for r in rows_of(sorted(kc_tabs)):
        by_tab.setdefault(r["tab"], []).append(r)

    streams = {r["year"]: {"start": r["date_start"], "end": r["date_end"]}
               for r in conn.execute("SELECT year, date_start, date_end FROM kc_lh_streams")}
    people, parts, grad_since = {}, [], {}
    for p in conn.execute("SELECT * FROM kc_lh_participants ORDER BY year, name").fetchall():
        p = dict(p)
        tabs = split_tabs(p["tabs"])
        pid = tabs[-1] if tabs else f"p{p['id']}"
        if pid not in people:
            rows = [r for t in tabs for r in (by_tab.get(t) or rows_of([t]))]
            people[pid] = _person(pid, tabs, rows, today, units)
            people[pid].setdefault("name", p["name"])
        person = people[pid]
        start = (streams.get(p["year"]) or {}).get("start") or f"{p['year']}-01-01"
        reached = any(e["rank"] >= TARGET_RANK and e["mv"] == "up" and (e["d"] or "") >= start for e in person["ev"])
        # on the post now, but not from before the stream (then it is no appointment)
        before = [r for t in tabs for r in (by_tab.get(t) or []) if (r["date_start"] or "") <= start and r["status"] != "Звільнений"]
        was = kc_rank(max(before, key=lambda r: r["date_start"] or "")["position"]) if before else 0
        appointed = p["status"] == "Призначення" or reached or bool(
            person.get("work") and person.get("rank", 0) >= TARGET_RANK and was < TARGET_RANK)
        status, status_file = p["status"] or "", None
        if appointed and (p["status"] in AUTO_APPOINTED_FROM):
            status, status_file = "Призначення", p["status"] or ""
        if status in GRAD_STATUSES:
            grad_since[pid] = min(grad_since.get(pid, "9999"), start)
        parts.append({
            "id": p["id"], "pid": pid, "year": p["year"], "name": p["name"], "direction": p["direction"] or "",
            "posForm": p["position"] or "", "manager": p["manager"] or "", "category": p["category"] or "",
            "quality": p["quality"], "selection": p["selection"] or "", "status": status, "statusFile": status_file,
            "comment": p["comment"] or "", "comment2": p["comment2"] or "", "practical": p["practical"] or "",
            "appliedAt": p["applied_at"] or "", "appointed": appointed,
            "test": p["test"], "homework": p["homework"], "deptStart": p["dept_start"] or "",
        })

    # the target posts across the КЦ: who left them (vacancies) and who got them
    need_since = (today_d - datetime.timedelta(days=NEED_DAYS)).isoformat()
    first = min(since, need_since, APPOINTMENTS_SINCE)
    vac, aps = [], []
    tab_pid = {t: pid for pid, pr in people.items() for t in pr.get("tabs") or []}
    for tab, rows in by_tab.items():
        prev = None
        for r in rows:
            in_kc = r["unit"] in KC_UNITS
            rank = kc_rank(r["position"]) if in_kc and r["status"] != "Звільнений" else 0
            prank = kc_rank(prev["position"]) if prev and prev["unit"] in KC_UNITS and prev["status"] != "Звільнений" else 0
            d = r["date_start"] or ""
            if d >= first:
                for t in TARGETS:
                    tr = t["rank"]
                    if prank == tr and (r["status"] == "Звільнений" or rank != tr):
                        dept = str(r["dept"] or "").lower()
                        kind = ("Звільнення" if r["status"] == "Звільнений" else "Підвищення" if rank > tr
                                else "Декрет" if "декрет" in dept else "Мобілізація" if "мобіліз" in dept
                                else "Перехід з КЦ" if not in_kc else "Пониження")
                        vac.append({"t": t["key"], "d": d, "kind": kind, "pos": position_name(prev["position"]), "n": r["name"],
                                    "pid": tab_pid.get(tab, tab)})
                    if rank == tr and prank != tr:
                        external = _fresh_hire(prev, r)
                        lh = t["prog"] and not external and grad_since.get(tab_pid.get(tab), "9999") <= d
                        aps.append({"t": t["key"], "d": d, "cat": "ЗП" if external else "LH" if lh else "ВП", "n": r["name"],
                                    "to": position_name(r["position"]), "pid": tab_pid.get(tab, tab),
                                    "frm": None if external or not prev else position_name(prev["position"]),
                                    "frmRank": None if external or not prev else prank})
            prev = r
        # the history just ends on a target post: the post fell vacant then
        last = rows[-1] if rows else None
        if last and last["status"] != "Звільнений" and last["unit"] in KC_UNITS \
                and (last["date_end"] or "9999") < today and (last["date_end"] or "") >= first:
            lr = kc_rank(last["position"])
            for t in TARGETS:
                if lr == t["rank"]:
                    vac.append({"t": t["key"], "d": last["date_end"], "kind": "Звільнення", "pos": position_name(last["position"]),
                                "n": last["name"], "pid": tab_pid.get(tab, tab)})

    # statuses set by hand; a potential may be anyone in the КЦ
    manual = {}
    for r in conn.execute("SELECT pid, status, note, updated_at, updated_by FROM kc_reserve_status"):
        pid = r["pid"]
        if pid not in people:
            if pid not in by_tab:
                continue
            people[pid] = _person(pid, [pid], by_tab[pid], today, units)
        manual[pid] = {"status": r["status"], "note": r["note"] or "", "at": r["updated_at"], "by": r["updated_by"] or ""}
    notes = {}
    for r in conn.execute("SELECT pid, note, updated_at, updated_by FROM kc_reserve_notes"):
        if r["pid"] not in people and r["pid"] in by_tab:
            people[r["pid"]] = _person(r["pid"], [r["pid"]], by_tab[r["pid"]], today, units)
        notes[r["pid"]] = {"note": r["note"], "at": r["updated_at"], "by": r["updated_by"] or ""}

    # who can be added as a potential: works in the КЦ now, one level below a target
    candidates = []
    for tab, rows in by_tab.items():
        last = rows[-1]
        if last["status"] == "Звільнений" or (last["date_end"] or "") < today or last["unit"] not in KC_UNITS:
            continue
        rank = kc_rank(last["position"])
        target = next((t["key"] for t in TARGETS if t["rank"] == rank + 1), None)
        if not target:
            continue
        unit = units.get(name_key(last["name"])) or (None, None, None)
        candidates.append({"pid": tab, "name": last["name"], "pos": position_name(last["position"]), "rank": rank,
                           "target": target, "dept": unit[0], "group": unit[1], "since": last["date_start"]})
    candidates.sort(key=lambda c: name_key(c["name"]))

    # the КЦ groups now (Feed): for «покриття груп резервом»
    groups, posts = {}, {}
    for dept, grp, pos in units.values():
        if dept:
            g = groups.setdefault(f"{dept}|{grp or dept}", {"dept": dept, "group": grp or dept, "n": 0})
            g["n"] += 1
            r = kc_rank(pos)
            if r in {t["rank"] for t in TARGETS}:
                posts.setdefault(dept, {}).setdefault(str(r), 0)
                posts[dept][str(r)] += 1

    return {"today": today, "streams": streams, "people": people, "parts": parts, "manual": manual, "notes": notes,
            "vac": vac, "aps": aps, "candidates": candidates, "targets": TARGETS, "needDays": NEED_DAYS,
            "appointmentsSince": APPOINTMENTS_SINCE, "groups": sorted(groups.values(), key=lambda g: (g["dept"], g["group"])),
            "postsByDept": posts}
