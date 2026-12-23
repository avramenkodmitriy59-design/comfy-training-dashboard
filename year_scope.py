"""«Увесь рік» of retail «Все навчання» / «Атестація» (agreed 2026-12-22): the
uploaded quarters of a year put together per person, not averaged.

build() makes two TEMP tables named like the real ones — `details` and
`detail_topics`. SQLite looks in the temp schema first, so on this connection
every existing query (filters, summary, topics, employees, engagement) reads
the year without knowing it. Only for a request's own read-only connection:
the tables disappear when it is closed.

- a person counts once, in the store / position of their latest quarter
  (attestation: once per attested position);
- a lesson that runs over a quarter's end is in both quarters' reports — it
  counts once;
- «Все навчання»: all lessons of the year together, score = the sum of
  marks over assigned lessons (_detail_source in app.py turns it into the
  average over the passed ones, as within a quarter);
- attestation: score = the average of the quarters the person was attested in
  (the pages score by topics on top of this, see _detail_source in app.py);
- a quarter uploaded by file has totals only: they are added as they are, and
  build() returns them for the engagement, which counts lessons itself.
"""

import re

_QUARTER = re.compile(r"([1-4]) квартал (20\d{2})$")


def parse(period_id):
    """'y2026' → 2026, anything else → None."""
    m = re.match(r"y(20\d{2})$", str(period_id or ""))
    return int(m.group(1)) if m else None


def build(conn, stream_type, stream_key, year):
    """(period, ids, stream_by_period, file_totals) or None: no such quarters.
    stream_key None — every attestation position («Усі посади»)."""
    parts = []
    for r in conn.execute("SELECT id, stream_key, label, uploaded_at FROM periods WHERE stream_type = ?", (stream_type,)):
        m = _QUARTER.match(r["label"] or "")
        if m and int(m.group(2)) == year and stream_key in (None, r["stream_key"]):
            parts.append((r["id"], int(m.group(1)), r["stream_key"], r["uploaded_at"]))
    if not parts:
        return None
    parts.sort(key=lambda p: (p[1], p[0]))
    out_id = {p[2]: p[0] for p in parts}  # stream -> its latest quarter: stands for the year
    with_topics = {r[0] for r in conn.execute("SELECT DISTINCT period_id FROM main.detail_topics")}

    conn.execute("CREATE TEMP TABLE y_periods (id INTEGER PRIMARY KEY, q INTEGER, stream TEXT, out_id INTEGER, topics INTEGER)")
    conn.executemany("INSERT INTO y_periods VALUES (?, ?, ?, ?, ?)",
                     [(i, q, s, out_id[s], i in with_topics) for i, q, s, _ in parts])
    # namesakes (one name twice in a quarter) are told apart by store
    conn.execute("CREATE TEMP TABLE y_twice AS SELECT DISTINCT name FROM (SELECT d.name FROM main.details d "
                 "JOIN y_periods p ON p.id = d.period_id GROUP BY d.period_id, d.name HAVING COUNT(*) > 1)")
    key = "p.stream || '|' || t.name || CASE WHEN t.name IN (SELECT name FROM y_twice) THEN '|' || t.store ELSE '' END"
    conn.execute(f"CREATE TEMP TABLE y_rows AS SELECT {key} AS pk, p.q, p.out_id, p.topics, t.id, t.region, t.store, "
                 "t.position, t.name, t.assigned, t.completed, t.progress, t.score "
                 "FROM main.details t JOIN y_periods p ON p.id = t.period_id")
    conn.execute("CREATE TEMP TABLE y_people AS SELECT * FROM (SELECT *, ROW_NUMBER() OVER (PARTITION BY pk ORDER BY q DESC, id DESC) AS rn "
                 "FROM y_rows) WHERE rn = 1")
    conn.execute("CREATE UNIQUE INDEX temp.y_people_pk ON y_people(pk)")
    conn.execute(
        "CREATE TEMP TABLE detail_topics AS SELECT w.out_id AS period_id, w.pk, w.region, w.store, w.position, w.name, t.topic, "
        "MAX(t.schedule_id) AS schedule_id, t.dt_start, MAX(t.dt_end) AS dt_end, MAX(t.threshold) AS threshold, "
        "MAX(t.mark) AS mark, MAX(t.done_at) AS done_at "
        "FROM main.detail_topics t JOIN y_periods p ON p.id = t.period_id "
        f"JOIN y_people w ON w.pk = {key} GROUP BY w.pk, t.topic, t.dt_start")
    if stream_type == "attestation":
        totals = ("SELECT pk, SUM(assigned) AS a, SUM(completed) AS c, "
                  "AVG(CASE WHEN assigned > 0 AND progress > 0 THEN score END) AS s "
                  "FROM y_rows GROUP BY pk")
    else:
        totals = ("SELECT pk, SUM(a) AS a, SUM(c) AS c, SUM(s) / SUM(a) AS s FROM ("
                  "SELECT pk, COUNT(*) AS a, COUNT(mark) AS c, TOTAL(mark) AS s FROM temp.detail_topics GROUP BY pk "
                  "UNION ALL SELECT pk, assigned, completed, score * assigned FROM y_rows WHERE NOT topics) GROUP BY pk")
    conn.execute(
        "CREATE TEMP TABLE details AS SELECT w.out_id AS period_id, w.region, w.store, w.position, w.name, "
        "COALESCE(t.a, 0.0) AS assigned, COALESCE(t.c, 0.0) AS completed, "
        "CASE WHEN t.a > 0 THEN t.c * 100.0 / t.a ELSE 0.0 END AS progress, COALESCE(t.s, 0.0) AS score "
        f"FROM y_people w LEFT JOIN ({totals}) t ON t.pk = w.pk")
    files = {(r["name"], r["store"], r["position"]): (r["c"] or 0, (r["a"] or 0) - (r["c"] or 0)) for r in conn.execute(
        "SELECT w.name, w.store, w.position, SUM(y.assigned) AS a, SUM(y.completed) AS c "
        "FROM y_rows y JOIN y_people w ON w.pk = y.pk WHERE NOT y.topics GROUP BY y.pk")}
    period = {"id": f"y{year}", "label": f"{year} рік", "uploaded_at": max(p[3] for p in parts),
              "stream_type": stream_type, "stream_key": stream_key, "aep_goal": None}
    return period, sorted(out_id.values()), {v: k for k, v in out_id.items()} if stream_key is None else {}, files
