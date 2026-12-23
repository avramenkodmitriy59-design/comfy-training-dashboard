"""«Skills HUB» (FEED +, роздріб): the training of the warehouse managers
(товарознавці) — 7 modules, a test and a homework in each.

Source: `skills.rows` of the training team's data.json, loaded together with
the Leader Hub applications / CSAT (see lh_feedback.py; the survey is there
under the programme code SK). The outcome is the file's status (agreed
2026-12-22); where a person works now comes from our «Історія працівника».
"""
import json

import reserve
from lh_feedback import _txt, _year

MODULES = 7
# the file's status -> ours; anyone without a single test or homework is not a participant
STATUS = {
    "Пройдено успішно": "Завершили успішно", "Пройдено": "Завершили успішно",
    "Пройдено не успішно": "Не склали", "Не пройдено": "Не склали",
    "Не завершено навчання": "Не завершили", "Звільнення": "Звільнились під час навчання",
}


def _nums(v, top):
    v = (v if isinstance(v, list) else [])[:MODULES]
    out = [float(x) if isinstance(x, (int, float)) and not isinstance(x, bool) and 0 <= x <= top else None for x in v]
    return out + [None] * (MODULES - len(out))


def import_file(conn, rows):
    """Replaces the streams (years) present in the file; returns the number of people."""
    people = []
    for r in rows if isinstance(rows, list) else []:
        if not isinstance(r, dict) or not _year(r.get("y")) or not _txt(r.get("name")):
            continue
        tab = _txt(r.get("tab"), 20)
        people.append((_year(r["y"]), _txt(r["name"], 200), tab[:-2] if tab.endswith(".0") else tab or None,
                       _txt(r.get("reg"), 100), _txt(r.get("store"), 200), _txt(r.get("pos"), 100), _txt(r.get("seg"), 20) or None,
                       json.dumps(_nums(r.get("t"), 1)), json.dumps(_nums(r.get("dz"), 10)), _txt(r.get("status"), 100)))
    conn.executemany("DELETE FROM skills_participants WHERE year = ?", sorted({(p[0],) for p in people}))
    conn.executemany("INSERT INTO skills_participants (year, name, tab, region, store, position, segment, tests, homework, status) "
                     "VALUES (?,?,?,?,?,?,?,?,?,?)", people)
    return len(people)


def _histories(conn, people):
    """Rows of the participants only (the whole history is ~150 thousand rows):
    by the tab number or, without one, by the exact full name; a later tab
    number of the same name after a dismissal is the same person re-hired."""
    tabs = sorted({p["tab"] for p in people if p["tab"]})
    names = sorted({p["name"] for p in people})
    q = lambda n: ",".join("?" * n)
    by_tab, by_name = {}, {}
    for r in conn.execute(
            "SELECT tab, name, position, store, status, date_start, date_end FROM employee_history "
            f"WHERE tab IN ({q(len(tabs))}) OR name IN ({q(len(names))}) ORDER BY tab, date_start", tabs + names):
        r = dict(r)
        by_tab.setdefault(r["tab"], []).append(r)
        by_name.setdefault(r["name"], set()).add(r["tab"])
    out = []
    for p in people:
        tab = p["tab"] if p["tab"] in by_tab else None
        if not tab and len(by_name.get(p["name"], ())) == 1:
            tab = next(iter(by_name[p["name"]]))
        rows = list(by_tab.get(tab, []))
        while rows and rows[-1]["status"] == "Звільнений":
            nxt = [t for t in by_name.get(rows[-1]["name"], ()) if by_tab[t][0]["date_start"] >= rows[-1]["date_start"] and t != rows[-1]["tab"]]
            if len(nxt) != 1:
                break
            rows += by_tab[nxt[0]]
        out.append(rows)
    return out


def dataset(conn, today, allowed=None):
    """allowed(region) — for the regional team: people of its regions only, the
    other regions come as totals (`others`) for the comparison."""
    people = [dict(r) for r in conn.execute("SELECT * FROM skills_participants ORDER BY year, name")]
    region_of = {r["store"]: r["region"] for r in conn.execute("SELECT store, region FROM store_regions")}
    out = []
    for p, rows in zip(people, _histories(conn, people) if people else []):
        tests, homework = json.loads(p["tests"]), json.loads(p["homework"])
        if not any(v for v in tests + homework):
            continue
        cur = reserve._person(p["tab"], p["tab"], p["name"], rows, region_of, today)
        start = reserve.position_info(p["position"])[0] if p["position"] else ""
        out.append({
            "y": p["year"], "name": p["name"], "reg": p["region"], "store": p["store"], "seg": p["segment"], "pos": start,
            "t": tests, "dz": homework, "status": STATUS.get(p["status"], "Не завершили"),
            "work": cur["work"], "curPos": cur["cur_pos"] if cur["work"] else cur.get("last_pos"),
            "curStore": cur["cur_store"] if cur["work"] else cur.get("last_store"), "dismissed": cur.get("dismissed"),
        })
    listed, others = {}, {}
    for p in people:
        if not allowed or allowed(p["region"]):
            listed[str(p["year"])] = listed.get(str(p["year"]), 0) + 1
    if allowed:
        for r in out:
            if allowed(r["reg"]):
                continue
            o = others.setdefault((r["y"], r["reg"], r["seg"]), {"y": r["y"], "reg": r["reg"], "seg": r["seg"], "n": 0, "ok": 0, "t": 0, "dz": 0, "gone": 0})
            o["n"] += 1
            o["ok"] += r["status"] == "Завершили успішно"
            o["gone"] += r["status"] == "Звільнились під час навчання"
            o["t"] += sum(1 for v in r["t"] if v)
            o["dz"] += sum(1 for v in r["dz"] if v)
        out = [r for r in out if allowed(r["reg"])]
    return {"rows": out, "listed": listed, "others": list(others.values()), "modules": MODULES}
