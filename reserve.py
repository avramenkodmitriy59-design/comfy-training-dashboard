"""Кадровий резерв (Leader Hub): what became of each programme participant,
read off the employee position history exported from BI "Аналітика.
Роздріб" -> "Історія працівника" — plus internal vs external appointments
(ВП / ЗП) for the KPI page, from the same history.

Rules agreed with the team:
- position levels: linear (seller, cashier, storekeeper...) < товарознавець
  (store first line) < заступник (ТП / ІТ) < директор; moving to a higher
  level is a promotion, a temporary transfer included;
- target position: Leader Hub 1.0 -> заступник or higher, 2.0 -> директор,
  Leader Hub БЕК (code TZ) -> товарознавець or higher;
- a participant is matched to the history by tab number, or — when the
  participants file has none — by an exact, unique full-name match.
"""

import datetime
import json
import re

TARGET_RANK = {"TZ": 2, "LH1": 3, "LH2": 4, "LH3": 5}
PROGRAMS = ("LH1", "LH2", "TZ", "LH3")  # TZ — Leader Hub БЕК (back office -> товарознавець); LH3 — Leader Hub 3.0 (-> регіональний керівник)
# programme statuses replaced by «Призначення» when the history shows the target post
AUTO_APPOINTED_FROM = {"Сертифікований", "Кадровий резерв", "ІПР"}
GRAD_STATUSES = {"Сертифікований", "Кадровий резерв", "ІПР", "Призначення"}
# LH 2.0 only: certified, the director interview may still be ahead
LH2_ONLY_STATUSES = {"Сертифікований"}
# status of a participant within the programme ("Навчається" = stream in progress)
PROGRAM_STATUSES = ["Навчається", "Сертифікований", "Кадровий резерв", "ІПР", "Призначення", "Не сертифікований",
                    "Не пройшов навчання", "Відмова", "Мобілізація", "Звільнення"]
# reserve statuses that can be set by hand on "Статуси резерву"
# ("Призначений" / "Звільнений" always come from the employee history)
# who can be marked «Потенційний» toward a post (short position names, see _POSITIONS)
POTENTIAL_FROM = {
    "TZ": {"Вантажник", "Комірник", "Касир", "Сервіс менеджер", "Продавець"},
    "LH1": {"Продавець", "ІТ-спеціаліст", "Товарознавець"},
    "LH2": {"Заступник з ТП", "Заступник з ІТ", "Товарознавець"},
}
RESERVE_MANUAL_STATUSES = ["Кадровий резерв", "Потенційний", "Пониження", "Не в резерві"]
CURRENT_END = "2049-01-01"  # BI marks the current position with end date 2050-01-01

# full LMS/HR title (lower-case) -> (short name, rank)
_POSITIONS = [
    ("керуючий магазином", "Директор", 4),
    ("заступник керуючого магазином з торгових процесів", "Заступник з ТП", 3),
    ("заступник керуючого магазином з іт", "Заступник з ІТ", 3),
    ("товарознавець", "Товарознавець", 2),
    ("продавець", "Продавець", 1),
    ("касир", "Касир", 1),
    ("фахівець з прийому і видачі", "Комірник", 1),
    ("фахівець з прийому і викладки", "Комірник", 1),
    ("фахівець з викладки", "Вантажник", 1),
    ("фахівець по роботі з комп", "ІТ-спеціаліст", 1),
    ("менеджер в роздрібній торгівлі", "Сервіс менеджер", 1),
    ("фахівець дрібної побутової техніки", "Продавець", 1),
    # short names from the Leader Hub participants file — the same posts as
    # the HR titles above: «ІТ-лід» = заступник з ІТ-сервісів, «ІТ-спеціаліст» /
    # «Фахівець з ІТ» = фахівець по роботі з комп'ютерними системами (checked
    # against the employee history at the stream start, 2026-11-26)
    ("заступник з тп", "Заступник з ТП", 3),
    ("заступник з іт", "Заступник з ІТ", 3),
    ("іт-лід", "Заступник з ІТ", 3),
    ("іт лід", "Заступник з ІТ", 3),
    ("іт-спеціаліст", "ІТ-спеціаліст", 1),
    ("іт спеціаліст", "ІТ-спеціаліст", 1),
    ("фахівець з іт", "ІТ-спеціаліст", 1),
    # outside the stores — «Історія працівника (компанія)»
    ("регіональний керівник", "Регіональний керівник", 5),
    ('керівник групи "іт"', "Керівник групи ІТ", 1),
    ("керівник групи іт", "Керівник групи ІТ", 1),
]

# positions whose vacancies the ВП/ЗП KPI counts (rotations — same position,
# another store — are not appointments)
APPOINTMENT_GROUPS = {
    "Директор": "Директор", "Заступник з ТП": "Заступник", "Заступник з ІТ": "Заступник",
    "Товарознавець": "Товарознавець", "Комірник": "Комірник",
}


def position_info(title):
    t = str(title or "").strip().lower()
    for needle, short, rank in _POSITIONS:
        if t.startswith(needle) or needle in t:
            return short, rank
    return (str(title or "").strip().capitalize() or "—"), 1


def name_key(name):
    """Exact full-name match key: case, apostrophes and spacing folded."""
    s = str(name or "").lower().replace("`", "'").replace("’", "'").replace("ʼ", "'")
    return " ".join(re.sub(r"[^\w' -]", " ", s).split())


_HFIELDS = ("tab", "name", "position", "store", "status", "date_start", "date_end")
_HIDX = {k: i for i, k in enumerate(_HFIELDS)}


class _HRow(tuple):
    """One employee-history row: a tuple read like a dict (r["store"], r.get("tab")).
    ~136k of them are held while the reserve is computed — as dicts they took
    ~135 MB, as tuples with shared strings a fraction of it (the server ran out
    of memory when both workers recomputed at once, 2026-12-04)."""
    __slots__ = ()

    def __getitem__(self, key):
        return tuple.__getitem__(self, _HIDX[key] if isinstance(key, str) else key)

    def get(self, key, default=None):
        i = _HIDX.get(key)
        return default if i is None else tuple.__getitem__(self, i)


def _history_by_tab(conn):
    by_tab, shared = {}, {}
    cur = conn.execute(
        "SELECT tab, name, position, store, status, date_start, date_end FROM employee_history "
        "ORDER BY tab, date_start")
    while True:
        chunk = cur.fetchmany(5000)  # not fetchall(): no full list of sqlite rows on top
        if not chunk:
            break
        for r in chunk:
            # one copy of each repeated value (stores, posts, dates, names)
            row = _HRow(shared.setdefault(v, v) if v is not None else None for v in tuple(r))
            by_tab.setdefault(row[0], []).append(row)
    return by_tab


def appointments(conn, quarters):
    """ВП / ЗП: appointments to director / deputy / товарознавець / комірник
    starting in the given quarters. External (ЗП) = hired straight into the
    position; internal (ВП) = moved there from another position. A rotation
    (same position, another store) is not an appointment."""
    bounds = [(f"{y}-{(q - 1) * 3 + 1:02d}-01",
               f"{y + (q == 4)}-{(q % 4) * 3 + 1:02d}-01") for y, q in quarters]
    counts = {}
    for rows in _history_by_tab(conn).values():
        prev = None
        for r in rows:
            pos, _ = position_info(r["position"])
            group = APPOINTMENT_GROUPS.get(pos)
            start = r["date_start"] or ""
            if group and any(a <= start < b for a, b in bounds) and (prev is None or position_info(prev["position"])[0] != pos):
                fresh_hire = r["status"] == "Прийнятий" and (
                    prev is None or prev["status"] == "Звільнений" or _days_between(prev["date_end"], start) > 1)
                kind = "ЗП" if fresh_hire else "ВП"
                counts.setdefault(group, {"ВП": 0, "ЗП": 0})[kind] += 1
            prev = r
    return counts


def _days_between(a, b):
    try:
        return (datetime.date.fromisoformat(b[:10]) - datetime.date.fromisoformat(a[:10])).days
    except (TypeError, ValueError):
        return 9999


# ---------------------------------------------------------------------------
# Dataset for the "Кадровий резерв" tab (shape of the prototype's data.json:
# people / parts / apps / aps / leaves / stores — see static/js/reserve.js).
# ---------------------------------------------------------------------------

GROUP_BY_RANK = {2: "Товарознавець", 3: "Заступник", 4: "Директор", 5: "Регіональний керівник"}
GROUP_PROGRAM = {"Товарознавець": "TZ", "Заступник": "LH1", "Директор": "LH2"}
VACANCY_GROUP_BY_RANK = {2: "Товарознавець", 3: "Заступник", 4: "Директор"}
APPOINTMENTS_SINCE = "2024-01-01"
LEAVES_SINCE_DAYS = 760  # enough for a rolling 12 months plus the previous year


def _fresh_hire(prev, row):
    return row["status"] == "Прийнятий" and (
        prev is None or prev["status"] == "Звільнений" or _days_between(prev["date_end"], row["date_start"]) > 1)


def lh_dataset(conn, today=None):
    today_d = today or datetime.date.today()
    today = today_d.isoformat()
    leaves_since = (today_d - datetime.timedelta(days=LEAVES_SINCE_DAYS)).isoformat()
    history = _history_by_tab(conn)
    region_of = {r["store"]: r["region"] for r in conn.execute("SELECT store, region FROM store_regions")}
    names = _NameIndex(history)

    stream_start = {(r["program"], r["year"]): r["date_start"]
                    for r in conn.execute("SELECT program, year, date_start FROM lh_streams WHERE date_start IS NOT NULL")}
    company = _Company(conn)
    # the date of the store history export: rows ending before it have ended
    history_end = max((rows[-1]["date_start"] or "" for rows in history.values() if rows), default=today)
    # participants -> person ids (tab when matched, else a per-row id)
    parts, people, grad_since = [], {}, {}
    funnel = []  # Leader Hub 3.0: everyone from the file with selection / check-point results
    for p in conn.execute("SELECT * FROM lh_participants ORDER BY year, program, name").fetchall():
        p = dict(p)
        if p.get("stages"):
            try:
                st = json.loads(p["stages"])
            except ValueError:
                st = {}
            funnel.append({"prog": p["program"], "year": p["year"], "name": p["name"], "reg": p["region"],
                           "store": p["store"], "status": p["status"], "st": st})
            if st.get("sel") == "fail":
                continue
        tab = (p["tab"] or "").strip() or None
        matched = None
        if tab and tab in history:
            matched = "tab"
        elif not tab:
            tab, matched = names.match(p["name"], p["year"], p["store"])
        pid = tab if matched else f"p{p['id']}"
        if pid not in people:
            people[pid] = _chained_person(pid, tab, p["name"], history if matched else {}, names, region_of, today)
            people[pid]["matchedBy"] = matched
        person = people[pid]
        # Leader Hub 3.0: regional / office posts come from the company history
        if p["program"] == "LH3" and not person.get("companyChecked"):
            company.enrich(person, tab if matched else None, p["name"], today)
        # other programmes: only «still works in the company» (for retention)
        if not person.get("companyMarked"):
            company.mark(person, tab if matched else None, p["name"], today)
        # results count from the stream start (1 January when the dates are unknown)
        since = stream_start.get((p["program"], p["year"])) or f"{p['year']}-01-01"
        target = TARGET_RANK.get(p["program"], 3)
        grad = p["status"] in GRAD_STATUSES
        reached = any(e["mv"] in ("up", "ext") and e["rank_to"] >= target and e["d"] >= since for e in person["ev"])
        appointed = p["status"] == "Призначення" or reached or (person["cur_rank"] >= target and person["work"])
        if grad:
            g = GROUP_BY_RANK[target]
            grad_since[(pid, g)] = min(grad_since.get((pid, g), "9999"), since)
        # history shows the target post, the programme status lags behind
        # (e.g. «Кадровий резерв» from the file) -> shown as «Призначення»
        status, status_file = p["status"], None
        if appointed and status in AUTO_APPOINTED_FROM:
            status, status_file = "Призначення", p["status"]
        dz = p["dz"]
        parts.append({
            "id": p["id"], "pid": pid, "prog": p["program"], "year": p["year"], "reg": p["region"], "store": p["store"],
            # one name per post («ІТ-лід» / «Заступник з ІТ», «ІТ-спеціаліст» /
            # «Фахівець по роботі з комп'ютерними системами»...)
            "pos_in": position_info(p["position"])[0] if p["position"] else p["position"], "test": p["test"], "dz": f"{dz:g}" if dz is not None else "", "dzp": dz,
            "status": status, "statusFile": status_file, "passed1": bool(p["passed1"]) or grad, "grad": grad, "appointed": appointed,
            "work": person["work"],
        })

    # appointments to deputy / director across the network, and leaves from them
    apps, aps, leaves = [], [], []
    for tab, rows in history.items():
        prev = None
        for r in rows:
            pos, rank = position_info(r["position"])
            group = VACANCY_GROUP_BY_RANK.get(rank)
            start = r["date_start"] or ""
            prev_pos, prev_rank = position_info(prev["position"]) if prev else (None, 0)
            prev_group = VACANCY_GROUP_BY_RANK.get(prev_rank) if prev else None
            # someone leaves a deputy/director post: dismissed from it, or moved to another post
            if prev_group and start >= leaves_since and (
                    r["status"] == "Звільнений" or (group != prev_group)):
                kind = ("Звільнення" if r["status"] == "Звільнений" else
                        "Підвищення" if rank > prev_rank else "Пониження" if rank < prev_rank else "Інша посада")
                leaves.append({"d": start, "grp": prev_group, "r": region_of.get(prev["store"]), "s": prev["store"],
                               "kind": kind, "n": r["name"]})
            if group and start >= APPOINTMENTS_SINCE and group != prev_group and r["status"] != "Звільнений":
                external = _fresh_hire(prev, r)
                lh = not external and grad_since.get((tab, group), "9999") <= start
                cat = "ЗП" if external else "LH" if lh else "ВП"
                aps.append({"d": start, "y": int(start[:4]), "grp": group, "cat": cat,
                            "r": region_of.get(r["store"]), "s": r["store"], "n": r["name"]})
                if not external and group in GROUP_PROGRAM:
                    apps.append({"d": start, "y": int(start[:4]), "to": group, "frm": prev_pos,
                                 "rf": region_of.get(prev["store"]), "sf": prev["store"],
                                 "rt": region_of.get(r["store"]), "stt": r["store"], "g": lh})
            prev = r
        # the store history just ends (no «Звільнений», no next post): the person left
        # the store network — to the office / a region, or was dismissed. The post
        # becomes vacant the day after; the reason comes from the company history.
        last = rows[-1] if rows else None
        if last and last["status"] != "Звільнений" and (last["date_end"] or "9999") < history_end:
            _, lrank = position_info(last["position"])
            lgroup = VACANCY_GROUP_BY_RANK.get(lrank)
            gone_on = _next_day(last["date_end"])
            if lgroup and gone_on and gone_on >= leaves_since:
                leaves.append({"d": gone_on, "grp": lgroup, "r": region_of.get(last["store"]), "s": last["store"],
                               "kind": company.left_as(tab, gone_on), "n": last["name"]})

    # statuses set by hand; "Потенційний" may be someone outside the programmes
    rstatus = {}
    for r in conn.execute("SELECT pid, program, status, note, updated_at, updated_by FROM reserve_status"):
        pid = r["pid"]
        if pid not in people:
            if pid not in history:
                continue
            people[pid] = _chained_person(pid, pid, None, history, names, region_of, today)
            people[pid]["matchedBy"] = "tab"
        rstatus[f"{pid}|{r['program']}"] = {"status": r["status"], "note": r["note"] or "", "at": r["updated_at"], "by": r["updated_by"] or ""}

    rnotes = {f"{r['pid']}|{r['program']}": {"note": r["note"], "at": r["updated_at"], "by": r["updated_by"] or ""}
              for r in conn.execute("SELECT pid, program, note, updated_at, updated_by FROM reserve_notes")}
    stores = [[r["region"], r["store"]] for r in conn.execute("SELECT region, store FROM store_regions ORDER BY region, store")]
    return {"today": today, "people": people, "parts": parts, "funnel": funnel, "apps": apps, "aps": aps, "leaves": leaves,
            "stores": stores, "rstatus": rstatus, "rnotes": rnotes}


def _next_day(d):
    try:
        return (datetime.date.fromisoformat(d[:10]) + datetime.timedelta(days=1)).isoformat()
    except (TypeError, ValueError):
        return None


def _extend_tenure(person, rows, today):
    """Add to the tenure the days worked per the company history after the store
    history ends (moved to the office / a region)."""
    after = person.get("last_date") or ""
    extra = [{"status": r["status"], "date_start": r["date_start"], "date_end": r["date_end"]} for r in rows
             if (r["date_start"] or "") > after]
    if extra:
        days, _ = _tenure(extra, today)
        person["tenure_days"] = (person.get("tenure_days") or 0) + days


class _Company:
    """«Історія працівника (компанія)»: rows by tab number and by full name.
    Light on memory: only (tab, name) for the whole company is loaded; the full
    rows of a person are read on demand (indexed by tab) — the dataset needs a
    few hundred people out of ~27k."""

    def __init__(self, conn):
        self.conn, self._rows, self.tabs, self.by_name = conn, {}, set(), {}
        try:
            names = conn.execute("SELECT tab, MAX(name) AS name FROM company_history GROUP BY tab").fetchall()
        except Exception:  # noqa: BLE001 — an old DB without the table
            names = []
        for r in names:
            self.tabs.add(r["tab"])
            self.by_name.setdefault(match_key(r["name"]), set()).add(r["tab"])
        # words of each name key, split once (the fuzzy lookups below scan them)
        self._words = [(k.split(), t) for k, t in self.by_name.items()]

    def rows(self, tab):
        if tab not in self._rows:
            self._rows[tab] = [dict(r) for r in self.conn.execute(
                "SELECT tab, name, position, dept, unit, status, date_start, date_end FROM company_history "
                "WHERE tab = ? ORDER BY date_start", (tab,)).fetchall()] if tab in self.tabs else []
        return self._rows[tab]

    def _find(self, tab, name):
        if tab and tab in self.tabs:
            return self.rows(tab)
        key = match_key(name)
        tabs = self.by_name.get(key)
        words = key.split()
        if not tabs and len(words) == 2:  # «Музика Назар» — surname + first name, unique
            tabs = set().union(*(t for w, t in self._words if w[:2] == words))
        if not tabs and len(words) >= 2:  # one-letter typo in the first name («Назарів» / «Назарій»)
            tabs = set().union(*(t for w, t in self._words
                                 if w[:1] == words[:1] and len(w) > 1 and _one_edit_apart(w[1], words[1])))
        if tabs and len(tabs) == 1:
            return self.rows(next(iter(tabs)))
        return None

    def left_as(self, tab, on):
        """Why someone left the store network on `on`: «Перехід поза магазини» when the
        company history shows a post outside the stores from then, else «Звільнення»."""
        for r in self.rows(tab):
            if (r["date_end"] or "") >= on and r["status"] != "Звільнений" and str(r["unit"] or "") != "Магазини":
                return "Перехід поза магазини"
        return "Звільнення"

    def mark(self, person, tab, name, today):
        """person["company"] = the latest company record where it is newer than the
        store history: {work, pos, place, d}. Retention counts «works» from it too;
        the reserve keeps the store history."""
        person["companyMarked"] = True
        if person.get("source") == "company":  # Leader Hub 3.0: already merged
            return
        rows = self._find(tab or person.get("tab"), person.get("name") or name)
        if not rows:
            return
        last = rows[-1]
        if person.get("work") is not None and (person.get("last_date") or "") >= (last["date_start"] or ""):
            return
        work = last["status"] != "Звільнений" and (last["date_end"] or "") >= today
        held = rows[-2] if last["status"] == "Звільнений" and len(rows) > 1 else last
        m = re.search(r"регіональний керівник\s+(.+?)\s+регіон", str(held["position"] or ""), re.I)
        # mobilized: still employed, but not working now — not counted as «працює»
        mobilized = "мобіліз" in str(last["dept"] or "").lower()
        _extend_tenure(person, rows, today)
        person["company"] = {"work": work and not mobilized, "mobilized": mobilized and work,
                             "pos": position_info(held["position"])[0], "d": last["date_start"],
                             "place": m.group(1) + " регіон" if m else (held["dept"] or held["unit"] or "")}

    def enrich(self, person, tab, name, today):
        """Where the company history is newer than the store one: the current post /
        place, working or not, and the step up to a regional post as an event."""
        person["companyChecked"] = True
        rows = self._find(tab or person.get("tab"), person.get("name") or name)
        if not rows:
            return
        last = rows[-1]
        if person.get("work") is not None and (person.get("last_date") or "") >= (last["date_start"] or ""):
            return
        unknown = person.get("work") is None  # not in the store history at all
        _extend_tenure(person, rows, today)
        pos, rank = position_info(last["position"])
        work = last["status"] != "Звільнений" and (last["date_end"] or "") >= today
        held = rows[-2] if last["status"] == "Звільнений" and len(rows) > 1 else last
        m = re.search(r"регіональний керівник\s+(.+?)\s+регіон", str(held["position"] or ""), re.I)
        place = m.group(1) + " регіон" if m else (held["dept"] or held["unit"] or None)
        prev = None
        for r in rows:  # first step up to a regional post
            rpos, rrank = position_info(r["position"])
            if rrank >= 5 and (prev is None or prev[1] < 5) and r["status"] != "Звільнений":
                person["ev"].append({"d": r["date_start"], "frm": prev[0] if prev else None, "to": rpos, "mv": "up",
                                     "rank_to": rrank, "store_fr": None, "store_to": place})
            if r["status"] != "Звільнений":
                prev = (rpos, rrank)
        person.update(work=work, cur_pos=pos if work else person.get("cur_pos"), cur_rank=rank if work else person.get("cur_rank", 0),
                      cur_store=place if work else person.get("cur_store"), cur_reg=(m.group(1) if m else None) if work else person.get("cur_reg"),
                      max_rank=max(person.get("max_rank", 0), rank), source="company",
                      dismissed=last["date_start"] if last["status"] == "Звільнений" else None,
                      last_pos=position_info(held["position"])[0], last_store=place)
        if not person.get("tab"):
            person["tab"] = last["tab"]
        if unknown:  # the full name from the company history
            person["name"] = last["name"] or person.get("name")


_LATIN_TO_CYR = str.maketrans("aceiopxyk", "асеіорхук")


def match_key(name):
    """name_key with Latin look-alikes (i, a, o...) read as Cyrillic."""
    return name_key(name).translate(_LATIN_TO_CYR)


def _one_edit_apart(a, b):
    """True when a and b differ by at most one letter (replace/insert/delete)."""
    if a == b:
        return True
    if abs(len(a) - len(b)) > 1:
        return False
    if len(a) > len(b):
        a, b = b, a
    i = 0
    while i < len(a) and a[i] == b[i]:
        i += 1
    return a[i + (len(a) == len(b)):] == b[i + 1:]


def _edits(a, b):
    """Levenshtein distance (short strings)."""
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        cur = [i]
        for j, cb in enumerate(b, 1):
            cur.append(min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (ca != cb)))
        prev = cur
    return prev[-1]


class _NameIndex:
    """Finds a participant without a tab number in the employee history by
    full name: exact (Latin look-alikes folded), then no patronymic (surname +
    first name, unique), then one-letter typo. A rehired person has several
    tab numbers — the one employed in the stream year is taken, then the one
    from the participant's store, then the latest."""

    def __init__(self, history):
        self.history = history
        self.exact, self.by_surname = {}, {}
        for tab, rows in history.items():
            for k in {match_key(r["name"]) for r in rows}:
                if not k:
                    continue
                self.exact.setdefault(k, set()).add(tab)
                self.by_surname.setdefault(k.split()[0], set()).add(k)

    def match(self, name, year, store):
        key = match_key(name)
        if not key:
            return None, None
        tabs, how = self.exact.get(key), "name"
        if not tabs:
            words = key.split()
            same = self.by_surname.get(words[0], set())
            if len(words) == 2:
                keys = {k for k in same if k.split()[:2] == words}
                tabs = set().union(*(self.exact[k] for k in keys)) if len(keys) == 1 else None
            if not tabs:
                keys = {k for k in same if len(k.split()) == len(words) and _one_edit_apart(k, key)}
                tabs = set().union(*(self.exact[k] for k in keys)) if len(keys) == 1 else None
            if not tabs and len(words) == 3:
                # patronymic misspelt in two letters ("Васіливна" / "Василівна")
                keys = {k for k in same if k.split()[:2] == words[:2] and len(k.split()) == 3
                        and _edits(k.split()[2], words[2]) <= 2}
                tabs = set().union(*(self.exact[k] for k in keys)) if len(keys) == 1 else None
            how = "name~"
        if not tabs:
            return None, None
        return self._pick(tabs, year, store), how

    def chain(self, tab):
        """Tab numbers of one person across dismissal and rehire: a rehired
        person gets a new tab number. A record with exactly the same full name
        that starts on or after the dismissal continues the history.
        -> [tab, ...] oldest first."""
        rows = self.history.get(tab)
        if not rows:
            return [tab]
        key = match_key(rows[-1]["name"])
        same = (self.exact.get(key) or set()) - {tab}
        out = [tab]
        while same:  # forward: dismissed -> the next record
            last = self.history[out[-1]][-1]
            if last["status"] != "Звільнений":
                break
            nxt = [t for t in same if (self.history[t][0]["date_start"] or "") >= (last["date_start"] or "9999")]
            if not nxt:
                break
            t = min(nxt, key=lambda t: self.history[t][0]["date_start"])
            out.append(t)
            same.discard(t)
        return out

    def _pick(self, tabs, year, store):
        tabs = sorted(tabs)
        if len(tabs) > 1:
            a, b = f"{year}-01-01", f"{year}-12-31"
            active = [t for t in tabs if any(
                (r["date_start"] or "") <= b and (r["date_end"] or "") >= a and r["status"] != "Звільнений"
                for r in self.history[t])]
            tabs = active or tabs
        if len(tabs) > 1 and store:
            here = [t for t in tabs if any(r["store"] == store for r in self.history[t])]
            tabs = here or tabs
        # still several: the latest employment
        return max(tabs, key=lambda t: self.history[t][0]["date_start"] or "")


def _chained_person(pid, tab, name, history, names, region_of, today):
    """_person over all the person's tab numbers (see _NameIndex.chain)."""
    if tab not in history:
        return _person(pid, tab, name, None, region_of, today)
    tabs = names.chain(tab)
    person = _person(pid, tab, name, [r for t in tabs for r in history[t]], region_of, today)
    if len(tabs) > 1:
        person["tabs"] = tabs
    return person


def _person(pid, tab, name, rows, region_of, today):
    if not rows:
        return {"id": pid, "name": name, "tab": tab, "work": None, "cur_pos": None, "cur_rank": 0, "cur_store": None,
                "cur_reg": None, "hire": None, "ev": [], "max_rank": 0, "demoted": False}
    last = rows[-1]
    work = last["status"] != "Звільнений" and (last["date_end"] or "") >= today
    cur_pos, cur_rank = position_info(last["position"])
    ev, prev, max_rank = [], None, 0
    for r in rows:
        pos, rank = position_info(r["position"])
        if r["status"] == "Звільнений":
            prev = None
            continue
        if prev is None:
            if rank >= 3 and r["date_start"] >= APPOINTMENTS_SINCE:
                ev.append({"d": r["date_start"], "frm": None, "to": pos, "mv": "ext", "rank_to": rank,
                           "store_fr": None, "store_to": r["store"]})
        elif rank != prev[1]:
            ev.append({"d": r["date_start"], "frm": prev[0], "to": pos, "mv": "up" if rank > prev[1] else "down",
                       "rank_to": rank, "store_fr": prev[2], "store_to": r["store"]})
        max_rank = max(max_rank, rank)
        prev = (pos, rank, r["store"])
    hire = next((r["date_start"] for r in reversed(rows) if r["status"] == "Прийнятий"), rows[0]["date_start"])
    demoted = bool(work and max_rank >= 3 and cur_rank < max_rank)
    # dismissal: the last row is the "Звільнений" event; the post held is the row before it
    dismissed_on = last["date_start"] if last["status"] == "Звільнений" else None
    held = rows[-2] if dismissed_on and len(rows) > 1 else last
    tenure_days, spells = _tenure(rows, today)
    periods, prev_row = [], None  # each employment: hire, dismissal, tab number
    for r in rows:
        if r["status"] == "Звільнений":
            if periods and not periods[-1]["fired"]:
                held_row = prev_row or r
                periods[-1].update(fired=r["date_start"], pos=position_info(held_row["position"])[0], store=held_row["store"])
        elif not periods or periods[-1]["fired"]:
            periods.append({"hire": r["date_start"], "fired": None, "tab": r.get("tab"), "pos": None, "store": None,
                            "pos_in": position_info(r["position"])[0], "store_in": r["store"]})
        prev_row = r
    return {"id": pid, "name": last["name"] or name, "tab": tab, "work": work, "cur_pos": cur_pos, "cur_rank": cur_rank,
            "cur_store": last["store"], "cur_reg": region_of.get(last["store"]), "hire": hire, "ev": ev,
            "max_rank": max_rank, "demoted": demoted, "dismissed": dismissed_on,
            "last_pos": position_info(held["position"])[0], "last_store": held["store"],
            "last_reg": region_of.get(held["store"]),
            "tenure_days": tenure_days, "spells": spells, "periods": periods, "last_date": last["date_start"]}


def _tenure(rows, today):
    """Total days worked in the company (all employments, rows up to today)
    and the number of employments. The history rows follow each other; a
    «Звільнений» row starts the gap until the next hire."""
    days, spells, inside = 0, 0, False
    for r in rows:
        if r["status"] == "Звільнений":
            inside = False
            continue
        if not inside:
            spells += 1
            inside = True
        start, end = r["date_start"], min(r["date_end"] or today, today)
        if start and end >= start:
            days += (datetime.date.fromisoformat(end[:10]) - datetime.date.fromisoformat(start[:10])).days + 1
    return days, spells


def program_code(value):
    """Programme from a file / request: «LH 1.0», «LH2», «LH 3.0», «LH БЕК» / «LHB» / «TZ»."""
    v = str(value or "").upper().replace(" ", "").replace(".0", "")
    if v in PROGRAMS:
        return v
    if "3" in v:
        return "LH3"
    if "БЕК" in v or "BEK" in v or "BACK" in v or v in ("LHB", "LHБ"):
        return "TZ"
    return "LH2" if "2" in v else "LH1"
