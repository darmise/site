#!/usr/bin/env python3
"""
Aggiorna data/matches.json e data/live.json leggendo i risultati da Tuttocampo.

Due modi di lettura (--mode):
  requests  (predefinito)  solo chiamate HTTP, nessun browser: leggero e adatto a un runner senza schermo.
  browser                  apre Chromium con Playwright (serve `pip install playwright` + `playwright install chromium`).

Come funziona la lettura con requests, per ogni giornata n = 1 ... 22:
  1. GET  .../Giornata<n>        -> pagina (e cookie). Se la tabella è già nell'HTML la legge subito.
  2. altrimenti, chiamata dei risultati (la pagina li carica con JavaScript): indirizzo in
     data/config.json -> tuttocampo.resultsUrl, con i segnaposto {round} {tckk} {roundID} {regionID}
     (tckk, roundID e regionID vengono letti dalla pagina del punto 1)
  3. cerca la partita della squadra (config.json -> teamName) e salva giornata, data/ora, squadre, risultato,
     stato e indirizzi dei logo (non scarica nulla).

Se il sito risponde 401/403/429 lo script SI FERMA subito, senza insistere.
Se una giornata non si riesce a leggere, quella già salvata resta com'era.

Uso:
  python scripts/update_matches.py                         # requests, tutte le 22 giornate
  python scripts/update_matches.py --rounds 1-3            # solo alcune giornate (prove)
  python scripts/update_matches.py --mode browser          # con Chromium (come la versione precedente)
  python scripts/update_matches.py --mode browser --headless --smart   # senza finestra, solo giornata attuale + successiva
  python scripts/update_matches.py --should-run            # stampa true/false (solo libreria standard)
  python scripts/update_matches.py --from-file tests/giornata1.html --round 1   # prova offline
"""
import argparse
import json
import os
import re
import sys
import time
from datetime import datetime, timedelta
from pathlib import Path
from urllib.parse import urljoin
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
DEBUG = ROOT / "debug"
TZ = ZoneInfo("Europe/Rome")

BASE_URL = "https://www.tuttocampo.it/Basilicata/CalcioA5Dilettanti/GironeBPotenza/Giornata"
COMPETITION = "Serie D Calcio a 5"
TOTAL_ROUNDS = 22
LIVE_WINDOW_BEFORE = timedelta(minutes=30)     # da mezz'ora prima dell'inizio...
LIVE_WINDOW_AFTER = timedelta(hours=4)         # ...a 4 ore dopo (durata + ritardi del sito)
PAGE_DELAY_S = 2                               # pausa tra una giornata e l'altra
HTTP_TIMEOUT = 30
WAIT_MS = int(os.environ.get("TC_TIMEOUT_MS", "30000"))

MONTHS = {"gennaio": 1, "febbraio": 2, "marzo": 3, "aprile": 4, "maggio": 5, "giugno": 6, "luglio": 7,
          "agosto": 8, "settembre": 9, "ottobre": 10, "novembre": 11, "dicembre": 12}


class SiteBlocked(Exception):
    """Il sito ha rifiutato la richiesta (401/403/429): non bisogna insistere."""


class EndpointMissing(Exception):
    """La pagina non contiene i risultati e in config.json manca l'indirizzo per chiederli."""


# ----------------------------------------------------------------- utilità
def load_json(name, default):
    try:
        return json.loads((DATA / name).read_text(encoding="utf-8"))
    except (FileNotFoundError, json.JSONDecodeError):
        return default


def save_json(name, obj):
    """Scrive solo se il contenuto è cambiato. Ritorna True se ha scritto."""
    text = json.dumps(obj, ensure_ascii=False, indent=2) + "\n"
    path = DATA / name
    if path.exists() and path.read_text(encoding="utf-8") == text:
        return False
    path.write_text(text, encoding="utf-8")
    return True


def norm(s):
    return re.sub(r"\s+", " ", (s or "")).strip().lower()


def now_local():
    return datetime.now(TZ).replace(tzinfo=None)


def parse_dt(s):
    try:
        return datetime.fromisoformat(s)
    except (TypeError, ValueError):
        return None


def save_debug_text(n, text, note=""):
    """Salva la risposta ricevuta, per capire cosa è successo."""
    try:
        DEBUG.mkdir(exist_ok=True)
        (DEBUG / f"giornata{n}.html").write_text(text, encoding="utf-8")
        snippet = " ".join(re.sub(r"<[^>]+>", " ", text).split())[:300]
        print(f"      {note}testo ricevuto: {snippet!r}", file=sys.stderr)
    except Exception as e:  # il debug non deve mai bloccare lo script
        print(f"      debug non salvato: {e}", file=sys.stderr)


# ------------------------------------------------------------------- parser
def classify(title):
    """Stato della partita dal testo (title) dello span del punteggio."""
    t = norm(title)
    if "terminata" in t or "finale" in t:
        return "played"
    if "da giocare" in t:
        return "scheduled"
    if any(w in t for w in ("rinviata", "posticipata", "sospesa", "annullata", "sospeso")):
        return "postponed"
    return "live"      # qualunque altra dicitura con un punteggio = partita in corso


def team_logo(td):
    """Indirizzo del logo (versione 80px) e id squadra, dalla cella di una squadra."""
    team_id = td.get("data-team-id") or ""
    # data-src è l'indirizzo originale; src può essere stato sostituito dal sito con un logo di riserva
    img = td.select_one("img[data-src*='/Teams/'], img[src*='/Teams/']")
    url = (img.get("data-src") or img.get("src") or "") if img else ""
    if url and "default_team_logo" not in url:
        return team_id, url.replace("/Teams/40/", "/Teams/80/")
    return team_id, ""


def has_results(html):
    return "table-results" in html and 'class="match' in html


def parse_round(html, round_no, team):
    """Partita della squadra in una pagina/frammento giornata (dict) oppure None."""
    from bs4 import BeautifulSoup
    soup = BeautifulSoup(html, "html.parser")

    # anno e mese di inizio giornata: "6|11|2026 - 11|11|2026"
    start_year, start_month = now_local().year, 1
    el = soup.select_one("#match_date")
    m = re.search(r"(\d{1,2})\|(\d{1,2})\|(\d{4})", el.get_text() if el else "")
    if m:
        start_month, start_year = int(m.group(2)), int(m.group(3))

    day = None
    for tr in soup.select("table.table-results tr"):
        classes = tr.get("class") or []
        if "date" in classes:      # riga con il giorno: "Sab. 7 novembre"
            dm = re.search(r"(\d{1,2})\s+([a-zàèéìòù]+)", norm(tr.get_text(" ")))
            if dm and dm.group(2) in MONTHS:
                month = MONTHS[dm.group(2)]
                year = start_year + (1 if month < start_month else 0)
                day = (year, month, int(dm.group(1)))
            continue
        if "match" not in classes:
            continue

        home_td, away_td = tr.select_one("td.team.home"), tr.select_one("td.team.away")
        if not home_td or not away_td:
            continue
        name_h, name_a = home_td.select_one(".team-name"), away_td.select_one(".team-name")
        if not name_h or not name_a:
            continue
        home, away = name_h.get_text(strip=True), name_a.get_text(strip=True)
        if team not in (norm(home), norm(away)):
            continue

        def goal(td):
            g = td.select_one("span.goal")
            return (g.get_text(strip=True) if g else ""), (g.get("title", "") if g else "")

        (hs, hs_title), (as_, as_title) = goal(home_td), goal(away_td)
        status = classify(hs_title or as_title)
        score = lambda s: int(s) if s.isdigit() else None
        hour = tr.select_one("td.match-time .hour")
        hm = re.search(r"(\d{1,2}):(\d{2})", hour.get_text() if hour else "")

        date = None
        if day:
            time_part = f"{int(hm.group(1)):02d}:{hm.group(2)}" if hm else "00:00"
            date = f"{day[0]:04d}-{day[1]:02d}-{day[2]:02d}T{time_part}"

        home_id, home_logo = team_logo(home_td)
        away_id, away_logo = team_logo(away_td)
        return {
            "id": f"g{round_no}",
            "round": round_no,
            "date": date,
            "timeKnown": bool(hm),
            "competition": COMPETITION,
            "home": home,
            "away": away,
            "homeId": home_id,
            "awayId": away_id,
            "homeLogo": home_logo,
            "awayLogo": away_logo,
            "homeScore": score(hs) if status != "scheduled" else None,
            "awayScore": score(as_) if status != "scheduled" else None,
            "status": status,
            "url": tr.get("data-link") or None,
        }
    return None


# ------------------------------------------------------------ classifica
STANDINGS_URL = "https://www.tuttocampo.it/Basilicata/CalcioA5Dilettanti/GironeBPotenza/Classifica"
# intestazioni riconosciute -> campo (si confrontano senza accenti e senza punti, in minuscolo)
STANDINGS_COLS = {
    "pt": "pts", "pti": "pts", "punti": "pts", "p.ti": "pts",
    "g": "played", "pg": "played", "gio": "played", "giocate": "played",
    "v": "w", "vinte": "w", "n": "d", "pa": "d", "pareggi": "d", "pareggiate": "d",
    "p": "l", "perse": "l", "sconfitte": "l", "gf": "gf", "gs": "ga", "gol fatti": "gf", "gol subiti": "ga",
}


def _int(text):
    m = re.search(r"-?\d+", (text or "").replace("\u2212", "-"))
    return int(m.group()) if m else None


LOGO_MISSES = []     # (squadra, immagine grezza) per il log


def _any_logo(td):
    """Logo della squadra da qualunque immagine della cella (data-src, src, srcset), scartando segnaposto e immagini inline."""
    for img in td.find_all("img"):
        for attr in ("data-src", "data-original", "data-lazy-src", "src", "data-srcset", "srcset"):
            u = (img.get(attr) or "").strip().split(" ")[0]
            if u.startswith("//"):
                u = "https:" + u
            if u.startswith("http") and not re.search(r"default_team|placeholder|blank|spacer|\.gif$", u, re.I):
                return u.replace("/Teams/40/", "/Teams/80/")
    m = re.search(r"https?://[^\s\"')]+/Teams/[^\s\"')]+", str(td))      # ultimo tentativo: un indirizzo /Teams/ ovunque nella cella
    if m and not re.search(r"default_team|placeholder", m.group(), re.I):
        return m.group().replace("/Teams/40/", "/Teams/80/")
    return ""


def parse_standings(html):
    """Classifica generale da una pagina/frammento di Tuttocampo: lista di righe oppure [].
    Tuttocampo: <table class="table_ranking"> con intestazioni  [squadra] PT G V N P F S DR [forma]:
    i numeri stanno nelle celle subito dopo quella della squadra, nello stesso ordine delle intestazioni."""
    from bs4 import BeautifulSoup
    soup = BeautifulSoup(html, "html.parser")
    best = []
    for table in soup.find_all("table"):
        if "table-results" in (table.get("class") or []):
            continue                                    # tabella dei risultati, non la classifica
        trs = table.find_all("tr")
        seq = []                                        # campi nell'ordine delle intestazioni numeriche
        for tr in trs:
            ths = tr.find_all("th")
            if len(ths) >= 4:
                for th in ths:
                    key = norm(th.get_text(" ")).replace(".", "").strip()
                    if key in STANDINGS_COLS:
                        seq.append(STANDINGS_COLS[key])
                    elif key == "dr":
                        seq.append("dr")
                    elif key in ("f", "s"):             # Tuttocampo: F = gol fatti, S = gol subiti
                        seq.append("gf" if key == "f" else "ga")
                break
        if not seq:
            seq = ["pts", "played", "w", "d", "l", "gf", "ga", "dr"]
        rows = []
        for tr in trs:
            tds = tr.find_all("td")
            if len(tds) < 4:
                continue
            team_td = (tr.select_one("td.team") or tr.select_one("td:has(img.team_logo)")
                       or tr.select_one("td:has(a[href*='/Squadra'])") or tr.select_one("td:has(.team-name)"))
            if team_td is None:
                for td in tds:                          # prima cella con testo e senza numeri puri
                    t = td.get_text(" ", strip=True)
                    if t and not re.fullmatch(r"[-+\d\s.,/:]+", t):
                        team_td = td
                        break
            if team_td is None or team_td not in tds:
                continue
            name_el = team_td.select_one(".team-name") or team_td.select_one("a[href*='/Squadra']") or team_td
            team = re.sub(r"\s+", " ", name_el.get_text(" ", strip=True))
            team = re.sub(r"^\d+\s+", "", team)       # senza eventuale numero di posizione davanti
            if not team:
                continue
            idx = tds.index(team_td)
            row = {"pos": None, "team": team}
            for k, field in enumerate(seq):
                j = idx + 1 + k
                if j < len(tds) and field != "dr":
                    row[field] = _int(tds[j].get_text(" ", strip=True))
            pos_td = tds[0] if idx > 0 else None
            if pos_td is not None:
                row["pos"] = _int(pos_td.get_text(" ", strip=True))
            if row.get("pts") is None:
                continue
            _, row["logo"] = team_logo(team_td)
            row["logo"] = row["logo"] or _any_logo(team_td)
            if not row["logo"]:
                img = team_td.find("img")
                LOGO_MISSES.append((team, str(img)[:300] if img else "nessuna <img> nella cella"))
            rows.append(row)
        if len(rows) > len(best):
            best = rows
    if not best:
        best = _standings_from_blocks(soup)
    # posizione mancante: ordine di apparizione
    for i, r in enumerate(best, 1):
        if r.get("pos") is None:
            r["pos"] = i
    return best


def _standings_from_blocks(soup):
    """Piano B se la classifica non e' in una <table>: righe fatte di div/li, una squadra e almeno 7 numeri ciascuna.
    Si accetta solo se i punti tornano (3 per vittoria + 1 per pareggio) nella maggior parte delle righe."""
    rows, seen = [], set()
    for el in soup.find_all(True):
        names = el.select("[data-team-id], .team-name, a[href*='/Squadra']")
        if len(names) != 1:
            continue
        nums = [_int(t) for t in re.findall(r"(?<![\w.])[-+]?\d+(?![\w.])", el.get_text(" ", strip=True))]
        if len(nums) < 7 or len(nums) > 14:
            continue
        team = re.sub(r"\s+", " ", names[0].get_text(" ", strip=True))
        if not team or team in seen:
            continue
        seen.add(team)
        row = dict(zip(["pos", "pts", "played", "w", "d", "l", "gf", "ga"], nums))
        row["team"] = team
        _, row["logo"] = team_logo(el)
        rows.append(row)
    good = sum(1 for r in rows if r.get("pts") == 3 * (r.get("w") or 0) + (r.get("d") or 0))
    return rows if rows and good * 2 >= len(rows) else []


def read_standings(url, mode, page=None, session=None):
    """Legge la classifica. Mai bloccante: se qualcosa non va ritorna [] e il resto dei dati non cambia."""
    try:
        if page is not None:
            page.goto(url, wait_until="domcontentloaded", timeout=45000)
            try:
                page.wait_for_load_state("networkidle", timeout=20000)     # la classifica arriva dopo, via script
            except Exception:
                pass
            try:    # il contenuto compare dentro #ranking (o #last_match_ranking)
                page.wait_for_function(
                    "() => ['#ranking', '#last_match_ranking'].some(s => { const e = document.querySelector(s); return e && e.innerText.trim().length > 20; })",
                    timeout=WAIT_MS)
            except Exception:
                pass
            time.sleep(1)
            html = "".join(page.inner_html(s) for s in ("#ranking", "#last_match_ranking") if page.query_selector(s)) or page.content()
        else:
            html = http(session, "GET", url).text
        rows = parse_standings(html)
        print(f"  classifica: pagina {url} -> {len(html)} caratteri, {html.lower().count('<table')} tabelle, {len(rows)} squadre riconosciute")
        if not rows:
            print("  classifica: NON RICONOSCIUTA, la pagina ricevuta e' salvata in debug/giornataclassifica.html", file=sys.stderr)
            try:                                   # riassunto della struttura, utile per adattare la lettura
                from bs4 import BeautifulSoup
                s = BeautifulSoup(html, "html.parser")
                print(f"  classifica: titolo pagina: {(s.title.get_text(strip=True) if s.title else '-')!r}", file=sys.stderr)
                for t in s.find_all("table")[:6]:
                    head = [th.get_text(' ', strip=True) for th in t.find_all("th")][:12]
                    print(f"  classifica: <table class={t.get('class')} id={t.get('id')}> righe={len(t.find_all('tr'))} intestazioni={head}", file=sys.stderr)
                kw = sorted({cl for el in s.find_all(True) for cl in (el.get('class') or []) if re.search(r'rank|class|stand|punt|team', cl, re.I)})[:25]
                print(f"  classifica: classi con rank/class/team: {kw}", file=sys.stderr)
            except Exception as e:                  # noqa: BLE001
                print(f"  classifica: riassunto non disponibile ({e})", file=sys.stderr)
            save_debug_text("classifica", html, "classifica non riconosciuta; ")
        return rows
    except Exception as e:                              # noqa: BLE001
        print(f"  classifica: NON LETTA ({type(e).__name__}: {e})", file=sys.stderr)
        return []


def report_logos(rows):
    """Nel log: quante squadre hanno il logo e, per le altre, cosa c'era nella pagina."""
    miss = {t: raw for t, raw in LOGO_MISSES}
    LOGO_MISSES.clear()
    print(f"  classifica: loghi trovati {sum(1 for r in rows if r.get('logo'))} su {len(rows)}")
    for r in rows:
        if not r.get("logo"):
            print(f"  classifica: senza logo -> {r['team']}: {miss.get(r['team'], '?')}")


def save_standings(rows, matches):
    """Scrive data/classifica.json solo se ci sono righe nuove e diverse."""
    if not rows:
        return False
    old = load_json("classifica.json", {})
    prev = {r.get("team"): r.get("logo") for r in old.get("rows", []) if r.get("logo")}
    for r in rows:                                      # un logo già trovato in passato non si perde
        if not r.get("logo") and prev.get(r["team"]):
            r["logo"] = prev[r["team"]]
    if old.get("rows") == rows:
        return False
    played_rounds = [m["round"] for m in matches if m.get("status") == "played" and m.get("round")]
    return save_json("classifica.json", {
        "updated": now_local().strftime("%Y-%m-%dT%H:%M"),
        "round": max(played_rounds) if played_rounds else None,
        "rows": rows,
    })


# ------------------------------------------------------------ quando girare
def should_run(matches):
    """True se non ci sono ancora dati, o se siamo vicini a una partita (o è in corso)."""
    if not matches:
        return True
    now = now_local()
    for m in matches:
        if m.get("status") == "live":
            return True
        d = parse_dt(m.get("date"))
        if d and d - LIVE_WINDOW_BEFORE <= now <= d + LIVE_WINDOW_AFTER:
            return True
    return False


# ------------------------------------------------- lettura con requests
def make_session():
    import requests
    s = requests.Session()
    s.headers.update({"Accept-Language": "it-IT,it;q=0.9,en;q=0.8",
                      "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"})
    ua = os.environ.get("TC_USER_AGENT")   # facoltativo; di norma non serve
    if ua:
        s.headers["User-Agent"] = ua
    return s


def http(session, method, url, **kw):
    """Richiesta con 3 tentativi per errori di rete/5xx. 401/403/429 fermano tutto (SiteBlocked)."""
    import requests
    last = None
    for attempt in range(3):
        try:
            r = session.request(method, url, timeout=HTTP_TIMEOUT, **kw)
        except requests.RequestException as e:
            last = f"{type(e).__name__}: {e}"
            time.sleep(3 * (attempt + 1))
            continue
        if r.status_code in (401, 403, 429):
            raise SiteBlocked(f"HTTP {r.status_code} da {url}")
        if r.status_code >= 500:
            last = f"HTTP {r.status_code}"
            time.sleep(3 * (attempt + 1))
            continue
        return r
    raise RuntimeError(last or "errore sconosciuto")


def extract_html(resp):
    """La risposta dei risultati può essere un frammento HTML oppure JSON che contiene l'HTML."""
    text = resp.text
    if text.lstrip().startswith(("{", "[")):
        try:
            found = []

            def walk(o):
                if isinstance(o, str):
                    if "table-results" in o:
                        found.append(o)
                elif isinstance(o, dict):
                    [walk(v) for v in o.values()]
                elif isinstance(o, list):
                    [walk(v) for v in o]
            walk(resp.json())
            if found:
                return found[0]
        except ValueError:
            pass
    return text


def page_vars(html):
    def grab(name):
        m = re.search(rf"\b{name}\s*=\s*['\"]([^'\"]+)['\"]", html)
        return m.group(1) if m else ""
    return {"tckk": grab("tckk"), "roundID": grab("roundID"), "regionID": grab("regionID")}


def fetch_round_requests(session, n, base_url, tc_cfg):
    """Ritorna l'HTML con la tabella della giornata n (o il testo ricevuto, se non c'è)."""
    page_url = f"{base_url}{n}"
    page = http(session, "GET", page_url)
    if has_results(page.text):
        return page.text                     # tabella già presente nell'HTML

    template = (tc_cfg or {}).get("resultsUrl", "")
    if not template:
        save_debug_text(n, page.text, "la pagina non contiene i risultati; ")
        raise EndpointMissing(
            "La pagina non contiene i risultati (li carica con JavaScript) e in data/config.json manca "
            "tuttocampo.resultsUrl. Vedi README: sezione 'Indirizzo dei risultati'.")

    v = {"round": n, **page_vars(page.text)}
    url = urljoin(page_url, template.format(**v))
    headers = {"X-Requested-With": "XMLHttpRequest", "Referer": page_url, "Accept": "*/*"}
    method = (tc_cfg.get("resultsMethod") or "GET").upper()
    data = {k: str(val).format(**v) for k, val in (tc_cfg.get("resultsData") or {}).items()} or None
    resp = http(session, method, url, headers=headers, data=data)
    return extract_html(resp)


def read_rounds_requests(rounds, base_url, team, tc_cfg):
    """Ritorna ({giornata: partita | None}, [giornate non lette])."""
    session = make_session()
    results, failed = {}, []
    for i, n in enumerate(rounds):
        if i:
            time.sleep(PAGE_DELAY_S)
        try:
            html = fetch_round_requests(session, n, base_url, tc_cfg)
        except SiteBlocked as e:
            print(f"  giornata {n:>2}: ACCESSO NEGATO ({e}). Mi fermo: non riprovo le altre giornate.", file=sys.stderr)
            failed.extend(rounds[i:])
            break
        except EndpointMissing:
            raise
        except Exception as e:
            print(f"  giornata {n:>2}: NON LETTA ({type(e).__name__}: {e})", file=sys.stderr)
            failed.append(n)
            continue
        if not has_results(html):
            print(f"  giornata {n:>2}: NON LETTA (risposta senza tabella)", file=sys.stderr)
            save_debug_text(n, html)
            failed.append(n)
            continue
        report(results, n, parse_round(html, n, team))
    return results, failed


def report(results, n, match):
    results[n] = match
    if match:
        print(f"  giornata {n:>2}: {match['home']} - {match['away']} | {match['status']} | "
              f"{match['homeScore']}-{match['awayScore']} | {match['date']}")
    else:
        print(f"  giornata {n:>2}: la squadra non compare (riposo?)", file=sys.stderr)


# ------------------------------------------------- lettura con il browser
def read_rounds_browser(rounds, base_url, team, headless, hidden=False, standings_url=None, standings_out=None):
    """Come la versione precedente: Chromium con Playwright."""
    from playwright.sync_api import sync_playwright, TimeoutError as PWTimeout
    results, failed = {}, []
    rk_html = {}
    with sync_playwright() as p:
        # hidden: browser normale CON finestra, ma posizionata fuori dallo schermo (nessuna modifica al browser)
        args = ["--window-position=-32000,-32000", "--window-size=1365,900"] if hidden else []
        browser = p.chromium.launch(headless=headless, args=args)
        ctx = browser.new_context(locale="it-IT", timezone_id="Europe/Rome", viewport={"width": 1365, "height": 900})
        page = ctx.new_page()
        for i, n in enumerate(rounds):
            if i:
                time.sleep(PAGE_DELAY_S)
            url = f"{base_url}{n}"
            try:
                resp = page.goto(url, wait_until="domcontentloaded", timeout=45000)
                status = resp.status if resp else None
                if status in (401, 403, 429):
                    print(f"  giornata {n:>2}: ACCESSO NEGATO HTTP {status}. Mi fermo.", file=sys.stderr)
                    save_debug_text(n, page.content())
                    failed.extend(rounds[i:])
                    break
                page.wait_for_selector("#table_results_content tr.match", timeout=WAIT_MS)
            except PWTimeout:
                print(f"  giornata {n:>2}: NON LETTA (tabella non comparsa)", file=sys.stderr)
                save_debug_text(n, page.content())
                failed.append(n)
                continue
            report(results, n, parse_round(page.inner_html("#last_match_results"), n, team))
            if standings_out is not None:
                try:        # accanto ai risultati il sito carica (via script) la classifica: #last_match_ranking
                    page.wait_for_function(
                        "() => { const e = document.querySelector('#last_match_ranking'); return e && e.innerText.trim().length > 0; }",
                        timeout=8000)
                except Exception:
                    pass
                try:
                    rk_html[n] = page.inner_html("#last_match_ranking")
                except Exception:
                    rk_html[n] = ""
        if standings_url and standings_out is not None and not (failed and len(failed) == len(rounds)):
            rows = []
            # 1) dalla pagina dell'ultima giornata giocata (stessa pagina che stiamo gia' leggendo)
            played_n = sorted((n for n, m in results.items() if m and m.get("status") == "played" and rk_html.get(n)), reverse=True)
            for n in played_n + [k for k in sorted(rk_html, reverse=True) if k not in played_n and rk_html[k]]:
                rows = parse_standings(rk_html[n])
                print(f"  classifica: da #last_match_ranking della giornata {n}: {len(rk_html[n])} caratteri, {len(rows)} squadre")
                if rows:
                    break
                save_debug_text("classifica", rk_html[n], "#last_match_ranking non riconosciuto; ")
            # 2) altrimenti dalla scheda Classifica
            if not rows:
                time.sleep(PAGE_DELAY_S)
                rows = read_standings(standings_url, "browser", page=page)
            standings_out.extend(rows)
        ctx.close()
        browser.close()
    return results, failed


# ------------------------------------------------------------------ main
def build_live(matches, old_live):
    live_match = next((m for m in matches if m["status"] == "live"), None)
    base = {"active": False, "matchId": None, "competition": COMPETITION, "home": "", "away": "",
            "homeLogo": "", "awayLogo": "", "homeScore": 0, "awayScore": 0, "status": "pre", "minute": 0,
            "streamUrl": old_live.get("streamUrl", ""), "events": []}
    if live_match:
        base.update(active=True, matchId=live_match["id"], competition=live_match["competition"],
                    home=live_match["home"], away=live_match["away"],
                    homeLogo=live_match.get("homeLogo", ""), awayLogo=live_match.get("awayLogo", ""),
                    homeScore=live_match["homeScore"] or 0, awayScore=live_match["awayScore"] or 0,
                    status="LIVE")
    return base


def parse_range(text, total):
    if not text:
        return list(range(1, total + 1))
    a, _, b = text.partition("-")
    return list(range(int(a), int(b or a) + 1))


def smart_rounds(old, total):
    """Solo le giornate che servono alla home: quella del contatore (prima non ancora giocata) e la successiva."""
    pending = [m["round"] for m in old if m.get("status") in ("live", "scheduled", "postponed")]
    played = [m["round"] for m in old if m.get("status") == "played"]
    counter = min(pending) if pending else (max(played) + 1 if played else 1)
    return [n for n in (counter, counter + 1) if 1 <= n <= total]


def main():
    for stream in (sys.stdout, sys.stderr):      # console di Windows: niente errori con accenti e simboli
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")
        except (AttributeError, ValueError):
            pass
    ap = argparse.ArgumentParser()
    ap.add_argument("--should-run", action="store_true")
    ap.add_argument("--mode", choices=["requests", "browser"], default="requests")
    ap.add_argument("--headless", action="store_true", help="solo con --mode browser (predefinito: finestra visibile)")
    ap.add_argument("--rounds", help="es. 1-22 oppure 3")
    ap.add_argument("--hidden", action="store_true",
                    help="solo con --mode browser: finestra normale ma fuori dallo schermo (non la vedi)")
    ap.add_argument("--smart", action="store_true",
                    help="legge solo la giornata del contatore e la successiva (poche richieste)")
    ap.add_argument("--standings-url", default=STANDINGS_URL, help="pagina della classifica su Tuttocampo")
    ap.add_argument("--standings-file", help="prova: legge la classifica da un file HTML salvato e scrive data/classifica.json")
    ap.add_argument("--no-standings", action="store_true", help="non leggere la classifica")
    ap.add_argument("--from-file")
    ap.add_argument("--round", type=int, default=1)
    ap.add_argument("--base-url", default=BASE_URL)
    args = ap.parse_args()

    config = load_json("config.json", {})
    team = norm(config.get("teamName"))
    total = int(config.get("totalRounds", TOTAL_ROUNDS))
    old = load_json("matches.json", [])

    if args.should_run:
        print("true" if should_run(old) else "false")
        return

    if args.standings_file:
        rows = parse_standings(Path(args.standings_file).read_text(encoding="utf-8"))
        print(f"Classifica: {len(rows)} squadre lette.")
        for r in rows:
            print(f"  {r['pos']:>2}. {r['team']:<28} Pt {r.get('pts')}  G {r.get('played')}  GF {r.get('gf')}  GS {r.get('ga')}")
        if not rows:
            sys.exit(1)
        save_standings(rows, old)
        return

    if args.from_file:
        html = Path(args.from_file).read_text(encoding="utf-8")
        results, failed = {args.round: parse_round(html, args.round, team)}, []
        standings = []
    else:
        standings = []
        st_url = None if args.no_standings else (((config.get("tuttocampo") or {}).get("standingsUrl")) or args.standings_url)
        rounds = smart_rounds(old, total) if args.smart and not args.rounds else parse_range(args.rounds, total)
        print(f"Giornate da leggere: {', '.join(map(str, rounds))}")
        try:
            if args.mode == "browser":
                results, failed = read_rounds_browser(rounds, args.base_url, team, args.headless, args.hidden, st_url, standings)
            else:
                results, failed = read_rounds_requests(rounds, args.base_url, team, config.get("tuttocampo"))
                if st_url and results:
                    standings = read_standings(st_url, "requests", session=make_session())
        except EndpointMissing as e:
            print(f"\nSTOP: {e}", file=sys.stderr)
            sys.exit(3)

    # la classifica si salva comunque, anche se in questo giro nessuna partita e' cambiata o letta
    if standings:
        report_logos(standings)
        if save_standings(standings, old):
            print(f"Classifica salvata: {len(standings)} squadre (data/classifica.json).")
        else:
            print(f"Classifica letta: {len(standings)} squadre, invariata.")

    read_ok = [n for n, m in results.items() if m]
    if not read_ok:
        print("Nessuna partita letta: i file non vengono modificati.", file=sys.stderr)
        sys.exit(0 if (args.from_file or standings) else 1)

    # le giornate lette sostituiscono quelle vecchie; quelle non lette restano com'erano
    by_round = {m["round"]: m for m in old}
    for n, m in results.items():
        if m:
            by_round[n] = m
        elif n in by_round and n not in failed:
            del by_round[n]          # la squadra non gioca in quella giornata
    matches = [by_round[n] for n in sorted(by_round)]

    changed = save_json("matches.json", matches)
    changed |= save_json("live.json", build_live(matches, load_json("live.json", {})))
    if standings:
        changed |= save_standings(standings, matches)     # aggiorna il campo "round" con le partite appena lette
    elif not args.no_standings and not args.from_file:
        print("Classifica non letta: resta quella precedente.", file=sys.stderr)

    nxt = next((m for m in matches if m["status"] in ("live", "scheduled")), None)
    print(f"\nLette {len(read_ok)} giornate su {len(results) + len(failed)} richieste"
          f"{' (non lette: ' + ', '.join(map(str, failed)) + ')' if failed else ''}. "
          f"Prossima: {(nxt['home'] + ' - ' + nxt['away'] + ' (' + str(nxt['date']) + ')') if nxt else 'nessuna'}. "
          f"File {'aggiornati' if changed else 'invariati'}.")
    sys.exit(0)


if __name__ == "__main__":
    main()
