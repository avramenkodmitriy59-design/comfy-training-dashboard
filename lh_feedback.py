"""Leader Hub 1.0 / 2.0: applications and the participants' CSAT survey.

Source: data.json of the training team's dashboard (`lhapps`, `csat`), loaded
through «⚙️ Налаштування» of the Leader Hub tab. No names there; the comments
go to administrators only and never together with a region. Every comment is
matched to themes by keywords here, so the regional team gets the counts
without the text.
"""
import json
import re

PROGRAMS = ("LH1", "LH2")
KC = "KC"  # Leader Hub КЦ: the survey here, its applications come through kc_reserve.import_team
SKILLS = "SK"  # Skills HUB: only the survey (see skills.py)

_L = r"[^\W\d_]"  # a letter


def _rx(p):
    return re.compile(p.replace("{L}", _L), re.I)


# «Сильні сторони»
STRONG = [(k, _rx(p)) for k, p in [
    ("Нові знання, які стали в пригоді в роботі", r"нов\S* (знан|інформ|навич|досвід)|багато (нового|корисн|цікав|необхідн)|корисн\S* (інформ|знан|матеріал)|дізна|почерпнув|отримав\S* (знан|досвід)"),
    ("Зрозуміла й структурована подача без «води»", r"структур|зрозуміл|доступн|чітк|по суті|без води|не було води|без зайвої|якісн\S* подач|подача"),
    ("Практика на воркшопах: розбір реальних кейсів", r"воркшоп|ворк-шоп|ворк шоп|workshop|практикум|практи|кейс|життєв|реальн|zoom|зум"),
    ("Досвід запрошених експертів і керівників", r"спікер|експерт|гост|топ.?менеджм|регіональн\S* керівник|лектор|викладач|коуч"),
    ("Підтримка та ЗЗ від кураторів програми", r"куратор|наставник|організатор|дівчат|підтримк|корпоративн\S* університ|(^|(?!{L}).)КУ((?!{L}).|$)"),
    ("Атмосфера й обмін досвідом з колегами", r"атмосфер|вайб|в групах|командн\S* (завдан|робот)|колектив|конкурен|емоці|драйв|колег"),
    ("Навички роботи з цифрами, KPI і планами", r"цифр|kpi|крі|кпі|показник|таблиц|аналіз|плануван|smart|план"),
    ("Розуміння ролі керівника та його задач", r"керівн|управлін|лідер|заступник|директор|роль|процес\S* магазин"),
    ("ДЗ, які можна застосувати у своїй роботі", r"(^|(?!{L}).)дз((?!{L}).|$)|домашн"),
    ("Типи особистості (DISC) і комунікація в команді", r"disk|disc|тип\S* (людей|особист)|психолог|комунікац"),
    ("Матеріали: книги, фільми, відео, пости у FEED", r"книг|фільм|відео|feed|(^|(?!{L}).)фід((?!{L}).|$)|посилан|матеріал"),
]]
# «Зони розвитку»
ZONES = [(k, _rx(p)) for k, p in [
    ("Більше практики на воркшопах: кейси, рольові ігри", r"більше практ|більш\S* реальн|не вистач\S* практ|практичн\S* (занять|завдань|кейс|зустріч|досвід)|рольов|замало практ|прикладів застосування|творчих завдань|більше (семінар|зум)|інш\S* формат"),
    ("Більше часу на вивчення тем і ДЗ", r"мало час|не вистач\S* час|більше часу|обсяг|багато часу|займа\S* (багато|більше|пів)|пів вихідн|годин|терм[іи]н|дедлайн|повільніше|два тижні|сроки|важко все балансувати"),
    ("Таймінг воркшопів: мало часу на кейси, затягуються", r"таймінг|затягн|2,5|тривал|перерв|не вистачало часу для обговор|час на проведення ворк|час для воркшоп|більше часу для воркшоп|збільшувати час практикуму|монотонн"),
    ("Менші групи, щоб кожен міг висловитись", r"груп|багато (людей|резервіст|учасник)|50\+|залученіст|перекрик|балаган|мовча|активн|камер|підгруп|говорити|дискус"),
    ("Швидша перевірка ДЗ і детальніший ЗЗ", r"перевір|зворотн|(^|(?!{L}).)зз((?!{L}).|$)|оцін\S* (дз|домаш)|критері|оцінюва|система оцінки|підсумк\S* кейсу"),
    ("Зручніший період: не влітку і не в пік продажів", r"влітку|літн|літом|відпуст|сезон|квітень|травень|робочий час|посеред дня|не зручно (по часу|підключ)|в цей день|понеділ|середу|не на часі"),
    ("Офлайн-зустрічі замість онлайн", r"офлайн|оффлайн|в одному місці|разом сиділи|offline"),
    ("ДЗ і кейси під специфіку посади чи відділу", r"специфік|сервісн|відділу продажів|роль товароз|для продавця|не сумісн|робочими задачами|операторів|не відповідають реальн|ідеальна картинка|утопія"),
    ("Нові теми або глибше розкрити наявні", r"додати тем|розширити|більше (тем|інформ)|підбір персоналу|стрес|основн\S* засоб|операційн|емоційн|глибше|детальніше розкрити|лайфхак"),
    ("Частина матеріалу вже знайома учасникам", r"вже знав|вже знала|знаю як|відома|нічого нового|не нов|найлегш|легка|занадто легко|як отче наш|проходили вже"),
    ("Чіткіші умови завдань і пояснення теорії", r"детальніш\S* опис|не зрозуміло|не розумів|пояснен|розбір|тяжко\S* засвою|важко для вивчення|складн"),
    ("Суворіший відбір учасників", r"відбір|не готових|менше учасник|не розраховували"),
]]
_NEG = _rx(r"не вистач|не зручн|незручн|мало час|дуже мало|хотіл|важк|складн|бракує|не дуже|затягн|забагато|не зовсім|не завжди|некоректн")
_SKIP = _rx(r"всі теми|усі теми|все сподоб|всі сподоб|сподобались (усі|всі)|не можу (сказати|виділити)|треба (було )?(щось )?(вибрати|відмітити|обрати)|потрібно (було )?(щось )?(вибрати|відмітити)|обов.язков|не пропуска|рандомн|навмання|галочку|немає варіанту|не було такої|немає такої")
_NOISE = _rx(r"^(все|всі|усі|ні|не було|немає|нема|наче|ніби|такої|такого|дякую|не задумувал|поки|мабуть|можливо зявл)")
_NO_TOPIC = _rx(r"немає|сподобал|всі")


def _txt(v, limit=2000):
    return " ".join(str(v if v is not None else "").split())[:limit]


def _texts(v):
    return [t for t in (_txt(x) for x in (v if isinstance(v, list) else [])) if t]


def _year(v):
    try:
        y = int(v)
    except (TypeError, ValueError):
        return None
    return y if 2015 <= y <= 2100 else None


def import_file(conn, data, with_kc=False):
    """Replaces the programmes' streams present in the file; other streams stay."""
    apps = [(a["prog"], _year(a.get("y")), _txt(a.get("reg"), 100)) for a in data.get("lhapps") or []
            if isinstance(a, dict) and a.get("prog") in PROGRAMS and _year(a.get("y"))]
    csat = []
    for a in data.get("csat") or []:
        if not isinstance(a, dict) or a.get("prog") not in (*PROGRAMS, SKILLS, *((KC,) if with_kc else ())) or not _year(a.get("y")):
            continue
        r = a.get("r")
        score = float(r) if isinstance(r, (int, float)) and not isinstance(r, bool) and 1 <= r <= 5 else None
        reg = _txt(a.get("reg"), 100)
        if a["prog"] == KC and reg == "Сервісний":
            reg = "Сервіс"
        csat.append((a["prog"], _year(a["y"]), reg, score,
                     *(json.dumps(_texts(a.get(k)), ensure_ascii=False) for k in ("like", "sug", "best", "worst"))))
    for table, rows in (("lh_applications", apps), ("lh_csat", csat)):
        conn.executemany(f"DELETE FROM {table} WHERE program = ? AND year = ?", sorted({x[:2] for x in rows}))
    conn.executemany("INSERT INTO lh_applications (program, year, region) VALUES (?,?,?)", apps)
    conn.executemany("INSERT INTO lh_csat (program, year, region, score, likes, suggestions, best, worst) "
                     "VALUES (?,?,?,?,?,?,?,?)", csat)
    return {"apps": len(apps), "csat": len(csat)}


def _comments(prog, year, likes, sugs):
    out = []

    def add(kind, themes, t):
        out.append({"prog": prog, "y": year, "k": kind, "th": themes, "t": t})
    for t in likes:
        zones = [i for i, (_, rx) in enumerate(ZONES) if rx.search(t)]
        if _NEG.search(t):
            if zones:
                add("z", zones, t)
        elif len(t) > 8:
            add("s", [i for i, (_, rx) in enumerate(STRONG) if rx.search(t)], t)
    for t in sugs:
        zones = [i for i, (_, rx) in enumerate(ZONES) if rx.search(t)]
        if len(t) > 12 and (zones or not (_NOISE.search(t) or _SKIP.search(t))):
            add("z", zones, t)
    return out


def view(conn, with_text, programs=PROGRAMS):
    """For /api/reserve and /api/skills: applications by stream and region, scores by region,
    topic votes, comments' themes (the text — administrators only)."""
    apps = [{"prog": r["program"], "y": r["year"], "reg": r["region"], "n": r["n"]} for r in conn.execute(
        "SELECT program, year, region, COUNT(*) n FROM lh_applications GROUP BY 1, 2, 3") if r["program"] in programs]
    scores, topics, comments = [], {}, []
    for r in conn.execute("SELECT * FROM lh_csat"):
        prog, y = r["program"], r["year"]
        if prog not in programs:
            continue
        scores.append({"prog": prog, "y": y, "reg": r["region"], "r": r["score"]})
        for col, i in (("best", 0), ("worst", 1)):
            for t in json.loads(r[col]):
                if i and _NO_TOPIC.search(t):
                    continue
                topics.setdefault((prog, y, t.rstrip(". ")), [0, 0])[i] += 1
        comments += _comments(prog, y, json.loads(r["likes"]), json.loads(r["suggestions"]))
    # alphabetical, not in the survey's order: a comment can't be matched to an answer's region
    comments.sort(key=lambda c: c["t"].lower())
    if not with_text:
        for c in comments:
            del c["t"]
    return {"apps": apps, "scores": scores,
            "topics": [{"prog": p, "y": y, "t": t, "b": v[0], "w": v[1]} for (p, y, t), v in topics.items()],
            "comments": comments, "strong": [k for k, _ in STRONG], "zones": [k for k, _ in ZONES]}
