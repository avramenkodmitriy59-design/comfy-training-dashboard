"""«Навчання керівників» КЦ (FEED DAILY): topics of the year's programme, in
each one the materials, a test and a workshop.

Source: `const DATA` of the training team's page «Навчання керівників КЦ»
(kc-managers.html), picked out in the browser. One row = person × topic; a
topic outside the person's programme has no row (agreed 2026-12-22).
"""
from feed_sync import _cc_unit
from lh_feedback import _txt, _year


def _num(v, top=100):
    return float(v) if isinstance(v, (int, float)) and not isinstance(v, bool) and 0 <= v <= top else None


def _unit(p):
    """Department and group by the customer's scheme, as in the rest of the КЦ part."""
    unit, pos = _txt(p.get("unit"), 200) or _txt(p.get("dept"), 200) or "", _txt(p.get("pos"), 200) or ""
    if unit.lower().startswith("управління клієнтського сервісу"):
        return "Адміністрація КЦ", "Адміністрація КЦ"
    if "складними замовленнями" in pos.lower():  # listed under «Відділ скарг», in our scheme — Оранж
        return "Оранж (складні замовлення)", "Оранж (складні замовлення)"
    dept, group = _cc_unit(_txt(p.get("dept"), 200) or "", unit)
    return dept, group if dept == "Групи продажу" else dept


def import_file(conn, data):
    """Replaces the years present in the file; returns {people, rows}."""
    lst = lambda k: [x for x in (data.get(k) if isinstance(data.get(k), list) else []) if isinstance(x, dict)]
    topics = {}
    for t in lst("topics"):
        if _year(t.get("y")) and isinstance(t.get("t"), int):
            topics[(_year(t["y"]), t["t"])] = (_txt(t.get("title"), 200) or f"Тема {t['t']}", _txt(t.get("when"), 40))
    people = {_txt(p.get("n"), 200): p for p in lst("people") if _txt(p.get("n"), 200)}
    rows = {}
    for r in lst("rows"):
        key, p = (_year(r.get("y")), r.get("t")), people.get(_txt(r.get("n"), 200))
        if key not in topics or not p:
            continue
        name = _txt(p["n"], 200)
        dept, unit = _unit(p)
        fmt = {"online": "online", "offline": "offline"}.get((_txt(r.get("f"), 20) or "").lower())
        rows[(*key, name)] = (*key, name, _txt(p.get("tab"), 20), dept, unit, _txt(p.get("pos"), 200), _txt(p.get("late"), 100),
                              _num(r.get("m")), _num(r.get("s")), 1 if r.get("w") else 0, fmt if r.get("w") else None)
    if not rows:
        return {"people": 0, "rows": 0}
    years = sorted({(k[0],) for k in rows})
    conn.executemany("DELETE FROM kc_manager_topics WHERE year = ?", years)
    conn.executemany("DELETE FROM kc_manager_results WHERE year = ?", years)
    conn.executemany("INSERT INTO kc_manager_topics (year, topic, title, period) VALUES (?,?,?,?)",
                     [(*k, *v) for k, v in topics.items() if (k[0],) in years])
    conn.executemany("INSERT INTO kc_manager_results (year, topic, name, tab, dept, unit, position, late, material, score, workshop, format) "
                     "VALUES (?,?,?,?,?,?,?,?,?,?,?,?)", list(rows.values()))
    return {"people": len({k[2] for k in rows}), "rows": len(rows)}


def dataset(conn):
    return {
        "topics": [{"y": r["year"], "t": r["topic"], "title": r["title"], "when": r["period"]}
                   for r in conn.execute("SELECT * FROM kc_manager_topics ORDER BY year, topic")],
        "rows": [{"y": r["year"], "t": r["topic"], "name": r["name"], "dept": r["dept"], "unit": r["unit"], "pos": r["position"],
                  "late": r["late"], "m": r["material"], "s": r["score"], "w": r["workshop"], "f": r["format"]}
                 for r in conn.execute("SELECT * FROM kc_manager_results ORDER BY year, topic, name")],
    }
