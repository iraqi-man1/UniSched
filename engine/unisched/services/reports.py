"""Printable documents: distribution sheet, hall door cards, staff list.

One data model (`build`) is rendered to PDF (reportlab, Arabic shaped with
arabic-reshaper + python-bidi) or to an editable Word file (python-docx, RTL).
Branding (logos, header lines, title, signatures, layout options) is stored in
the kv table and the logo files in <data>/branding/.
"""
from __future__ import annotations

import base64
import copy
import io
import json
import re
from datetime import datetime
from pathlib import Path

from .errors import ServiceError
from . import distribution, halls as halls_svc, locations as loc_svc, sessions as sessions_svc, staff as staff_svc

ASSETS = Path(__file__).resolve().parent.parent / "assets"
KINDS = ("distribution", "cards", "staff")
FORMATS = ("pdf", "docx")
LOGO_SLOTS = ("logo", "logo2")

DEFAULTS: dict = {
    "lang": "ar",
    "header_right": ["جمهورية العراق", "وزارة التعليم العالي والبحث العلمي", "", ""],
    "header_left": ["", ""],
    "title": "جدول توزيع المراقبين على القاعات الامتحانية",
    "subtitle": "",
    "date_text": "",
    "notes": "",
    "signatures": [
        {"title": "مقرر القسم", "name": ""},
        {"title": "رئيس القسم", "name": ""},
    ],
    "orientation": "portrait",
    "group_by_location": True,
    "show_structure": False,
    "show_seats": True,
    "show_roles": False,
    "sign_column": True,
    "page_numbers": True,
    "font_size": 10,
    "accent": "#1f5a3d",
    "staff_filter": "all",
    "show_session": True,  # the session (day and morning/evening) under the title
    "logo_position": "center",  # where the main logo sits on the page: center, right or left
    "layout_v": 2,  # 2: the structure column is off unless asked for
}

L = {
    "ar": {
        "no": "ت", "hall": "القاعة", "location": "الموقع", "structure": "التركيب", "seats": "المقاعد",
        "proctors": "المراقبون", "sign": "التوقيع", "name": "الاسم", "role": "الصفة", "specialty": "الاختصاص",
        "status": "الحالة", "exempt": "معفى", "available": "متاح", "row": "س", "front": "مقدمة القاعة",
        "head_mark": "رئيس القاعة", "morning": "الجلسة الصباحية", "evening": "الجلسة المسائية",
        "hours": "من الساعة {a} إلى {b}", "hours_from": "الساعة {a}",
        "weekdays": ("الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت", "الأحد"),
        "no_location": "بدون موقع", "page": "صفحة", "of": "من", "total_halls": "عدد القاعات",
        "total_seats": "عدد المقاعد", "total_proctors": "عدد المراقبين", "proctor": "المراقب",
        "staff_title": "قائمة الملاك", "card_title": "بطاقة القاعة", "empty_row": "فارغ", "none": "—",
        "roles": {"head": "رئيس قسم", "rapporteur": "مقرر قسم", "employee": "موظف", "teacher": "تدريسي"},
        "kinds": {"stage": "", "subject": "", "specialty": "", "empty": "فارغ"},
    },
    "en": {
        "no": "#", "hall": "Hall", "location": "Location", "structure": "Structure", "seats": "Seats",
        "proctors": "Invigilators", "sign": "Signature", "name": "Name", "role": "Role", "specialty": "Specialty",
        "status": "Status", "exempt": "Exempt", "available": "Available", "row": "R", "front": "Front of hall",
        "head_mark": "hall head", "morning": "Morning session", "evening": "Evening session",
        "hours": "{a} to {b}", "hours_from": "at {a}",
        "weekdays": ("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"),
        "no_location": "No location", "page": "Page", "of": "of", "total_halls": "Halls",
        "total_seats": "Seats", "total_proctors": "Invigilators", "proctor": "Invigilator",
        "staff_title": "Staff list", "card_title": "Hall card", "empty_row": "Empty", "none": "—",
        "roles": {"head": "Head of department", "rapporteur": "Rapporteur", "employee": "Employee", "teacher": "Teacher"},
        "kinds": {"stage": "", "subject": "", "specialty": "", "empty": "Empty"},
    },
}

AR_ORD = ["الأرضي", "الأول", "الثاني", "الثالث", "الرابع", "الخامس", "السادس", "السابع", "الثامن", "التاسع", "العاشر"]
EN_ORD = ["Ground floor", "First floor", "Second floor", "Third floor", "Fourth floor", "Fifth floor"]


def floor_text(n: int, lang: str = "ar") -> str:
    n = int(n or 0)
    if lang == "ar":
        if n < 0:
            return "السرداب" if n == -1 else f"تحت الأرض {-n}"
        return f"الطابق {AR_ORD[n]}" if n < len(AR_ORD) else f"الطابق {n}"
    if n < 0:
        return "Basement" if n == -1 else f"Basement {-n}"
    return EN_ORD[n] if n < len(EN_ORD) else f"Floor {n}"


# ---------------------------------------------------------------- settings


def _branding_dir(ctx) -> Path:
    d = Path(ctx.data_dir) / "branding"
    d.mkdir(parents=True, exist_ok=True)
    return d


def _logo_path(ctx, slot: str) -> Path | None:
    for ext in ("png", "jpg"):
        p = _branding_dir(ctx) / f"{slot}.{ext}"
        if p.exists():
            return p
    return None


def _place_logo(cells: list, pos: str) -> list:
    """cells in physical order (left, middle, right) with the logo in the middle;
    moving the logo to a side puts what was on that side in the middle."""
    cells = list(cells)
    if pos == "right":
        cells[1], cells[2] = cells[2], cells[1]
    elif pos == "left":
        cells[0], cells[1] = cells[1], cells[0]
    return cells


def _logo_widths(pos: str) -> list:
    """the share of the width of each physical column (left, middle, right)."""
    return {"right": [.38, .38, .24], "left": [.24, .38, .38]}.get(pos, [.38, .24, .38])


def get_settings(ctx) -> dict:
    raw = ctx.db.scalar("SELECT value FROM kv WHERE key = 'report'")
    s = copy.deepcopy(DEFAULTS)
    if raw:
        try:
            saved = json.loads(raw)
            if saved.get("layout_v", 1) < 2:
                saved.pop("show_structure", None)
                saved["layout_v"] = 2
            s.update({k: v for k, v in saved.items() if k in DEFAULTS})
        except ValueError:
            pass
    s["logos"] = {}
    for slot in LOGO_SLOTS:
        p = _logo_path(ctx, slot)
        if p:
            mime = "image/png" if p.suffix == ".png" else "image/jpeg"
            s["logos"][slot] = f"data:{mime};base64," + base64.b64encode(p.read_bytes()).decode()
    return s


def save_settings(ctx, settings: dict) -> dict:
    s = get_settings(ctx)
    for k, v in settings.items():
        if k not in DEFAULTS:
            continue
        if k in ("header_right", "header_left"):
            v = [str(x)[:120] for x in (v or [])][:6]
        elif k == "signatures":
            v = [{"title": str(x.get("title", ""))[:60], "name": str(x.get("name", ""))[:80]} for x in (v or [])][:5]
        elif k == "orientation" and v not in ("portrait", "landscape"):
            raise ServiceError("bad_value", "orientation")
        elif k == "lang" and v not in ("ar", "en"):
            raise ServiceError("bad_value", "lang")
        elif k == "logo_position" and v not in ("center", "right", "left"):
            raise ServiceError("bad_value", "logo_position")
        elif k == "font_size":
            v = max(8, min(14, int(v)))
        elif k == "accent" and not re.fullmatch(r"#[0-9a-fA-F]{6}", str(v)):
            raise ServiceError("bad_value", "accent")
        elif isinstance(DEFAULTS[k], bool):
            v = bool(v)
        elif isinstance(DEFAULTS[k], str):
            v = str(v)[:300]
        s[k] = v
    s.pop("logos", None)
    ctx.db.run("INSERT INTO kv (key, value) VALUES ('report', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
               (json.dumps(s, ensure_ascii=False),))
    return get_settings(ctx)


def reset_settings(ctx) -> dict:
    ctx.db.run("DELETE FROM kv WHERE key = 'report'")
    return get_settings(ctx)


def set_logo(ctx, slot: str, data: str | None) -> dict:
    """data: a data URL or base64 of a PNG/JPEG; None removes the logo."""
    if slot not in LOGO_SLOTS:
        raise ServiceError("bad_value", "slot")
    for ext in ("png", "jpg"):
        p = _branding_dir(ctx) / f"{slot}.{ext}"
        if p.exists():
            p.unlink()
    if data:
        if "," in data[:100]:
            data = data.split(",", 1)[1]
        try:
            raw = base64.b64decode(data, validate=False)
        except ValueError:
            raise ServiceError("bad_image", "Not an image")
        if len(raw) > 5 * 1024 * 1024:
            raise ServiceError("image_too_big", "The logo must be under 5 MB")
        if raw[:8] == b"\x89PNG\r\n\x1a\n":
            ext = "png"
        elif raw[:3] == b"\xff\xd8\xff":
            ext = "jpg"
        else:
            raise ServiceError("bad_image", "Use a PNG or JPEG image")
        (_branding_dir(ctx) / f"{slot}.{ext}").write_bytes(raw)
    return get_settings(ctx)


# ---------------------------------------------------------------- data model


SEAT_COLORS = ("#cfe3f7", "#f9dcc4", "#d4edd0", "#eadcf5", "#f7e7a8", "#f5d0d8", "#cdeee9", "#e3e3e3")


def _row_text(r: dict, lab: dict) -> str:
    if r["kind"] == "empty":
        return lab["empty_row"]
    if r.get("stage") and r["kind"] in ("subject", "specialty"):
        return f"{r['label']} — {r['stage']}"
    return r["label"] or lab["none"]


def structure_text(rows: list[dict], lab: dict) -> str:
    """'R1–2: First stage · R3: Analysis' — consecutive equal rows are merged."""
    parts, i = [], 0
    while i < len(rows):
        j = i
        while j + 1 < len(rows) and rows[j + 1]["kind"] == rows[i]["kind"] and rows[j + 1]["label"] == rows[i]["label"]:
            j += 1
        span = f"{i + 1}" if i == j else f"{i + 1}-{j + 1}"
        parts.append(f"{lab['row']}{span}: {_row_text(rows[i], lab)}")
        i = j + 1
    return " · ".join(parts) or lab["none"]


def session_text(ctx, lab: dict) -> str:
    """e.g. "الجلسة الصباحية — الأحد 2026-12-06"."""
    se = sessions_svc.state(ctx)["session"]
    parts = [lab[se["period"]]]
    if se.get("start_time"):
        lang = "en" if lab is L.get("en") else "ar"
        parts[0] += " " + (lab["hours"] if se.get("end_time") else lab["hours_from"]).format(
            a=sessions_svc.time12(se["start_time"], lang), b=sessions_svc.time12(se.get("end_time", ""), lang))
    if se["day"]:
        try:
            wd = lab["weekdays"][datetime.strptime(se["day"], "%Y-%m-%d").weekday()]
            parts.append(f"{wd} {se['day']}")
        except ValueError:
            parts.append(se["day"])
    return " — ".join(parts)


def build(ctx, kind: str, s: dict) -> dict:
    lab = L[s["lang"]]
    s["session_text"] = session_text(ctx, lab) if s.get("show_session") and kind != "staff" else ""
    hall_list = halls_svc.list_(ctx, live_only=True)  # only the halls in this exam
    locs = loc_svc.list_(ctx)
    groups = []
    if s["group_by_location"]:
        for l in locs:
            hs = [h for h in hall_list if h["location_id"] == l["id"]]
            if hs:
                groups.append({"name": l["name"], "halls": hs})
        rest = [h for h in hall_list if not h["location_id"]]
        if rest:
            groups.append({"name": lab["no_location"] if groups else "", "halls": rest})
    else:
        groups = [{"name": "", "halls": hall_list}]
    people = []
    if kind == "staff":
        status = {"all": "", "available": "available", "exempt": "exempt", "assigned": "assigned"}.get(s["staff_filter"], "")
        people = staff_svc.list_(ctx, status=status)
    return {
        "kind": kind, "lab": lab, "s": s, "groups": groups, "halls": hall_list, "people": people,
        "totals": {"halls": len(hall_list), "seats": sum(h["seats"] for h in hall_list),
                   "proctors": distribution.summary(ctx)["filled"]},
    }


def _proctor_line(p: dict, s: dict, lab: dict) -> str:
    line = f"{p['name']} ({lab['roles'][p['role']]})" if s["show_roles"] else p["name"]
    return f"{line} — {lab['head_mark']}" if p.get("head") else line


def _columns(model: dict) -> list[tuple[str, str, float]]:
    """(key, header, relative width) in reading order."""
    s, lab = model["s"], model["lab"]
    if model["kind"] == "staff":
        return [("no", lab["no"], 0.6), ("name", lab["name"], 4), ("role", lab["role"], 1.8),
                ("specialty", lab["specialty"], 2.2), ("status", lab["status"], 1.3), ("hall", lab["hall"], 2)]
    cols = [("no", lab["no"], 0.55), ("hall", lab["hall"], 2.0)]
    if not s["group_by_location"]:
        cols.append(("location", lab["location"], 1.7))
    if s["show_structure"]:
        cols.append(("structure", lab["structure"], 3.4))
    if s["show_seats"]:
        cols.append(("seats", lab["seats"], 1.0))
    cols.append(("proctors", lab["proctors"], 3.6))
    if s["sign_column"]:
        cols.append(("sign", lab["sign"], 2.2))
    return cols


# columns that hold one value per invigilator; the others span the hall's lines
PER_LINE = ("proctors", "sign")


def _expand(rows: list[dict], cols) -> tuple[list[dict], list[tuple[int, int, int]], list[int]]:
    """One output line per invigilator. Returns the lines, the vertical spans
    (column, first line, last line) for the hall-wide columns, and the index of
    the hall each line belongs to (for shading)."""
    keys = [c[0] for c in cols]
    lines, spans, owner = [], [], []
    for hi, r in enumerate(rows):
        n = max(1, len(r["proctors"])) if "proctors" in r else 1
        first = len(lines)
        for j in range(n):
            line = {}
            for k in keys:
                if k in PER_LINE and "proctors" in r:
                    line[k] = r["proctors"][j] if k == "proctors" else ""
                else:
                    line[k] = r.get(k, "") if j == 0 else ""
            lines.append(line)
            owner.append(hi)
        if n > 1:
            spans += [(ci, first, first + n - 1) for ci, k in enumerate(keys) if k not in PER_LINE]
    return lines, spans, owner


def _table_rows(model: dict, group: dict | None) -> list[dict]:
    s, lab = model["s"], model["lab"]
    out = []
    if model["kind"] == "staff":
        for i, p in enumerate(model["people"], 1):
            out.append({"no": str(i), "name": p["name"], "role": lab["roles"][p["role"]],
                        "specialty": p["specialty"] or lab["none"],
                        "status": lab["exempt"] if p["exempt"] else lab["available"],
                        "hall": p["hall_name"] or lab["none"]})
        return out
    for i, h in enumerate(group["halls"], 1):
        out.append({"no": str(i), "hall": [h["name"], floor_text(h.get("floor", 0), s["lang"])],
                    "location": h.get("location_name") or lab["none"],
                    "structure": structure_text(h["rows"], lab), "seats": str(h["seats"]),
                    "proctors": ([_proctor_line(p, s, lab) for p in h["proctors"]]
                                 + [""] * max(0, h["proctors_needed"] - len(h["proctors"]))) or [lab["none"]]})
    return out


# ---------------------------------------------------------------- PDF

_fonts_ready = False


def _register_fonts():
    global _fonts_ready
    if _fonts_ready:
        return
    from reportlab.pdfbase import pdfmetrics
    from reportlab.pdfbase.ttfonts import TTFont
    pdfmetrics.registerFont(TTFont("Plex", str(ASSETS / "fonts" / "IBMPlexSansArabic-Regular.ttf")))
    pdfmetrics.registerFont(TTFont("Plex-Bold", str(ASSETS / "fonts" / "IBMPlexSansArabic-Bold.ttf")))
    _fonts_ready = True


_AR = re.compile(r"[؀-ۿ]")


def _vis(text: str) -> str:
    """Logical → visual order for reportlab (which has no bidi)."""
    if not text or not _AR.search(text):
        return text
    import arabic_reshaper
    from bidi import get_display
    return get_display(arabic_reshaper.reshape(text))


def _wrap(text: str, font: str, size: float, width: float) -> list[str]:
    """Wrap in logical order, then convert each line, so RTL lines stay in order."""
    from reportlab.pdfbase.pdfmetrics import stringWidth
    out = []
    for para in str(text).split("\n"):
        words, line = para.split(" "), ""
        for w in words:
            cand = f"{line} {w}".strip()
            if line and stringWidth(_vis(cand), font, size) > width:
                out.append(line)
                line = w
            else:
                line = cand
        out.append(line)
    return out


def _P(text, style, width):
    from reportlab.platypus import Paragraph
    from xml.sax.saxutils import escape
    lines = []
    for item in (text if isinstance(text, list) else [text]):
        lines += _wrap(item, style.fontName, style.fontSize, max(20, width))
    return Paragraph("<br/>".join(escape(_vis(l)) for l in lines) or "&nbsp;", style)


def render_pdf(ctx, model: dict) -> bytes:
    _register_fonts()
    from reportlab.lib import colors
    from reportlab.lib.enums import TA_CENTER, TA_LEFT, TA_RIGHT
    from reportlab.lib.pagesizes import A4, landscape
    from reportlab.lib.styles import ParagraphStyle
    from reportlab.lib.units import mm
    from reportlab.platypus import (Image, KeepTogether, PageBreak, SimpleDocTemplate, Spacer, Table,
                                    TableStyle, Flowable)

    s, lab = model["s"], model["lab"]
    rtl = s["lang"] == "ar"
    fs = float(s["font_size"])
    accent = colors.HexColor(s["accent"])
    soft = colors.Color(accent.red, accent.green, accent.blue, alpha=0.10)
    page = landscape(A4) if s["orientation"] == "landscape" else A4
    margin = 14 * mm
    width = page[0] - 2 * margin
    start = TA_RIGHT if rtl else TA_LEFT

    def st(name, size=fs, bold=False, align=start, color=colors.black, lead=1.45):
        return ParagraphStyle(name, fontName="Plex-Bold" if bold else "Plex", fontSize=size,
                              leading=size * lead, alignment=align, textColor=color)

    body, head = st("b"), st("h", bold=True, align=TA_CENTER, color=colors.white)
    cell_c = st("c", align=TA_CENTER)

    def order(seq):
        return list(reversed(seq)) if rtl else list(seq)

    story: list = []

    # ---- letterhead
    def letterhead():
        hs = st("lh", size=fs + 0.5, bold=True, align=TA_CENTER, lead=1.35)
        pos = s.get("logo_position", "center") if _logo_path(ctx, "logo") else "center"
        colw = [width * 0.38] * 3
        right = [x for x in s["header_right"] if x.strip()]
        left = [x for x in s["header_left"] if x.strip()]
        logo = _logo_path(ctx, "logo")
        logo2 = _logo_path(ctx, "logo2")

        def img(p, h=24 * mm):
            from reportlab.lib.utils import ImageReader
            iw, ih = ImageReader(str(p)).getSize()
            return Image(str(p), width=h * iw / ih, height=h) if ih else ""

        side_a = _P(right, hs, colw[0]) if right else ""
        side_b = img(logo2, 20 * mm) if logo2 and not left else (_P(left, hs, colw[2]) if left else "")
        mid = img(logo) if logo else ""
        # header_right is the start side: right in Arabic, left in English (as in Word)
        t = Table([_place_logo([side_b, mid, side_a] if rtl else [side_a, mid, side_b], pos)],
                  colWidths=[width * f for f in _logo_widths(pos)])
        t.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "MIDDLE"), ("ALIGN", (0, 0), (-1, -1), "CENTER")]))
        return t

    story.append(letterhead())
    story.append(Spacer(1, 3 * mm))

    class Rule(Flowable):
        def __init__(self, w, c):
            super().__init__()
            self.w, self.c = w, c
        def wrap(self, *a):
            return self.w, 2
        def draw(self):
            self.canv.setStrokeColor(self.c)
            self.canv.setLineWidth(1.4)
            self.canv.line(0, 1, self.w, 1)

    story.append(Rule(width, accent))
    story.append(Spacer(1, 4 * mm))

    title = s["title"] if model["kind"] != "staff" else (s["title"] if s["title"] != DEFAULTS["title"] else lab["staff_title"])
    if model["kind"] == "cards":
        title = None
    if title:
        story.append(_P(title, st("t", size=fs + 5, bold=True, align=TA_CENTER, color=accent), width))
    if model["kind"] != "cards":
        for line in (s["subtitle"], s["session_text"], s["date_text"]):
            if line.strip():
                story.append(_P(line, st("st", size=fs + 1.5, align=TA_CENTER), width))
        story.append(Spacer(1, 4 * mm))

    cell_b = st("cb", lead=1.3)
    cell_cc = st("cc", align=TA_CENTER, lead=1.3)
    cell_h = st("ch", bold=True, lead=1.3)
    cell_m = st("cm", size=fs - 1, lead=1.3, color=colors.HexColor("#5d6573"))
    PAD = 6  # the same inner space on every side of every cell

    def table_for(rows, cols):
        total = sum(c[2] for c in cols)
        widths = [width * c[2] / total for c in cols]
        lines, spans, owner = _expand(rows, cols)
        data = [[_P(c[1], head, w - 2 * PAD) for c, w in zip(cols, widths)]]
        for r in lines:
            line = []
            for (k, _, _), w in zip(cols, widths):
                v = r.get(k, "")
                if k == "sign" or v == "":
                    line.append("")
                    continue
                if k == "hall" and isinstance(v, list):  # name in bold, floor below in grey
                    line.append([_P(v[0], cell_h, w - 2 * PAD)] + ([_P(v[1:], cell_m, w - 2 * PAD)] if v[1:] else []))
                    continue
                style = cell_cc if k in ("no", "seats", "status") else cell_b
                line.append(_P(v, style, w - 2 * PAD))
            data.append(line)
        n = len(cols)
        col = (lambda c: n - 1 - c) if rtl else (lambda c: c)
        if rtl:
            data = [list(reversed(x)) for x in data]
            widths = list(reversed(widths))
        style = [
            ("BACKGROUND", (0, 0), (-1, 0), accent),
            ("GRID", (0, 0), (-1, -1), 0.6, colors.HexColor("#9aa1ad")),
            ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
            ("TOPPADDING", (0, 0), (-1, -1), PAD), ("BOTTOMPADDING", (0, 0), (-1, -1), PAD + 1),
            ("LEFTPADDING", (0, 0), (-1, -1), PAD), ("RIGHTPADDING", (0, 0), (-1, -1), PAD),
        ]
        for i, o in enumerate(owner, 1):  # shade whole halls, not single lines
            if o % 2:
                style.append(("BACKGROUND", (0, i), (-1, i), colors.HexColor("#f4f5f7")))
        for c, a, b in spans:
            style.append(("SPAN", (col(c), a + 1), (col(c), b + 1)))
        if "sign" in [c[0] for c in cols]:  # signature cells tall enough to sign in
            for i in range(1, len(data)):
                style.append(("TOPPADDING", (col([c[0] for c in cols].index("sign")), i),
                              (col([c[0] for c in cols].index("sign")), i), PAD + 3))
        t = Table(data, colWidths=widths, repeatRows=1)
        t.setStyle(TableStyle(style))
        return t

    def signatures():
        sig = [x for x in s["signatures"] if x["title"].strip() or x["name"].strip()]
        if not sig:
            return []
        w = width / len(sig)
        cells = [[_P([x["title"], "", x["name"] or "............................"],
                     st("sg", bold=True, align=TA_CENTER), w - 10) for x in sig]]
        if rtl:
            cells = [list(reversed(cells[0]))]
        t = Table(cells, colWidths=[w] * len(sig))
        t.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "TOP")]))
        return [Spacer(1, 10 * mm), t]

    def notes():
        return [Spacer(1, 4 * mm), _P(s["notes"], body, width)] if s["notes"].strip() else []

    if model["kind"] == "distribution":
        cols = _columns(model)
        for g in model["groups"]:
            block = []
            if g["name"]:
                gt = Table([[_P(g["name"], st("g", size=fs + 2, bold=True, color=accent), width - 12)]], colWidths=[width])
                gt.setStyle(TableStyle([("BACKGROUND", (0, 0), (-1, -1), soft),
                                        ("LINEBEFORE" if not rtl else "LINEAFTER", (0, 0), (0, 0), 3, accent),
                                        ("TOPPADDING", (0, 0), (-1, -1), 5), ("BOTTOMPADDING", (0, 0), (-1, -1), 6)]))
                block.append(gt)
                block.append(Spacer(1, 2 * mm))
            if block:
                story.append(KeepTogether(block))
            story.append(table_for(_table_rows(model, g), cols))
            story.append(Spacer(1, 6 * mm))
        tot = model["totals"]
        story.append(_P(f"{lab['total_halls']}: {tot['halls']}   ·   {lab['total_seats']}: {tot['seats']}   ·   "
                        f"{lab['total_proctors']}: {tot['proctors']}", st("tot", bold=True), width))
        story += notes() + signatures()

    elif model["kind"] == "staff":
        story.append(table_for(_table_rows(model, None), _columns(model)))
        story += notes() + signatures()

    else:  # cards: one page per hall, for the hall door
        first = True
        for h in model["halls"]:
            if not first:
                story.append(PageBreak())
                story.append(letterhead())
                story.append(Spacer(1, 3 * mm))
                story.append(Rule(width, accent))
                story.append(Spacer(1, 4 * mm))
            first = False
            if s["title"].strip():
                story.append(_P(s["title"], st("ct", size=fs + 1, align=TA_CENTER, color=colors.HexColor("#5d6573")), width))
            for line in (s["subtitle"], s["session_text"], s["date_text"]):
                if line.strip():
                    story.append(_P(line, st("cs", size=fs, align=TA_CENTER, color=colors.HexColor("#5d6573")), width))
            story.append(Spacer(1, 2 * mm))
            story.append(_P(h["name"], st("hn", size=fs + 16, bold=True, align=TA_CENTER, color=accent, lead=1.3), width))
            place = " · ".join(x for x in (h.get("location_name"), floor_text(h.get("floor", 0), s["lang"])) if x)
            story.append(_P(place, st("hl", size=fs + 3, align=TA_CENTER), width))
            story.append(Spacer(1, 5 * mm))
            # front of hall
            ft = Table([[_P(lab["front"], st("fr", align=TA_CENTER, color=colors.white, bold=True), width * .5)]],
                       colWidths=[width * 0.6])
            ft.setStyle(TableStyle([("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#171b22")),
                                    ("TOPPADDING", (0, 0), (-1, -1), 4), ("BOTTOMPADDING", (0, 0), (-1, -1), 5)]))
            story.append(ft)
            story.append(Spacer(1, 3 * mm))
            rows = []
            # a hall seated seat by seat: every seat shows the number of its group, explained under the plan
            legend: list[dict] = []
            for r in h["rows"]:
                for g in r.get("seq") or []:
                    if g and g not in legend:
                        legend.append(g)
            max_seats = max([len(r["seq"]) if r.get("seq") else r["seats"] for r in h["rows"]] or [1]) or 1
            for i, r in enumerate(h["rows"], 1):
                label = _row_text(r, lab)
                seat_w = min(9 * mm, (width * 0.62) / max_seats)
                if r.get("seq") and legend:
                    cells_ = [str(legend.index(g) + 1) if g else "" for g in r["seq"]]
                    seats = Table([cells_], colWidths=[seat_w] * len(cells_), rowHeights=[6 * mm])
                    style = [("BOX", (0, 0), (-1, -1), 0.5, colors.white), ("INNERGRID", (0, 0), (-1, -1), 2, colors.white),
                             ("ALIGN", (0, 0), (-1, -1), "CENTER"), ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                             ("FONTSIZE", (0, 0), (-1, -1), 8)]
                    for k, g in enumerate(r["seq"]):
                        style.append(("BACKGROUND", (k, 0), (k, 0),
                                      colors.HexColor(SEAT_COLORS[legend.index(g) % len(SEAT_COLORS)]) if g
                                      else colors.HexColor("#eef0f3")))
                    seats.setStyle(TableStyle(style))
                    cells = [_P(f"{lab['row']}{i}", st("rn", bold=True, align=TA_CENTER), 30),
                             _P(label, st("rl", bold=True), width * 0.28), seats, _P(str(r["seats"]), cell_c, 30)]
                    rows.append(order(cells))
                    continue
                seats = Table([[""] * max(1, r["seats"])], colWidths=[seat_w] * max(1, r["seats"]), rowHeights=[6 * mm])
                seats.setStyle(TableStyle([
                    ("BOX", (0, 0), (-1, -1), 0.5, colors.white),
                    ("INNERGRID", (0, 0), (-1, -1), 2, colors.white),
                    ("BACKGROUND", (0, 0), (-1, -1), soft if r["kind"] != "empty" else colors.HexColor("#eef0f3")),
                ]) if r["seats"] else TableStyle([]))
                cells = [_P(f"{lab['row']}{i}", st("rn", bold=True, align=TA_CENTER), 30),
                         _P(label, st("rl", bold=r["kind"] != "empty"), width * 0.28),
                         seats, _P(str(r["seats"]), cell_c, 30)]
                rows.append(order(cells))
            if rows:
                cw = order([12 * mm, width * 0.28, width * 0.62, 10 * mm])
                rt = Table(rows, colWidths=cw)
                rt.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                                        ("LINEBELOW", (0, 0), (-1, -2), 0.4, colors.HexColor("#dfe2e7")),
                                        ("ALIGN", (0, 0), (-1, -1), "CENTER")]))
                story.append(rt)
            if legend:
                story.append(Spacer(1, 2 * mm))
                story.append(_P("   ·   ".join(f"{k} = {' — '.join(x for x in (g['specialty'], g['stage']) if x)}{' (' + g['subject'] + ')' if g.get('subject') else ''}"
                                               for k, g in enumerate(legend, 1)),
                                st("lg", align=TA_CENTER, color=colors.HexColor("#5d6573")), width))
            story.append(Spacer(1, 6 * mm))
            prows = [[_P(lab["proctor"], head, width * .2), _P(lab["name"], head, width * .5), _P(lab["sign"], head, width * .2)]]
            for i, p in enumerate(h["proctors"] or [], 1):
                prows.append([_P(str(i), cell_c, 40), _P(_proctor_line(p, s, lab), body, width * .5), ""])
            for i in range(len(h["proctors"]) + 1, h["proctors_needed"] + 1):
                prows.append([_P(str(i), cell_c, 40), "", ""])
            if rtl:
                prows = [list(reversed(x)) for x in prows]
            pt = Table(prows, colWidths=order([width * .15, width * .55, width * .30]), repeatRows=1)
            pt.setStyle(TableStyle([("BACKGROUND", (0, 0), (-1, 0), accent),
                                    ("GRID", (0, 0), (-1, -1), 0.6, colors.HexColor("#9aa1ad")),
                                    ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                                    ("TOPPADDING", (0, 1), (-1, -1), 8), ("BOTTOMPADDING", (0, 1), (-1, -1), 9)]))
            story.append(pt)
            story += notes()
            story.append(Spacer(1, 2 * mm))
            story.append(_P(f"{lab['seats']}: {h['seats']}", st("sc", align=TA_CENTER, color=colors.HexColor("#5d6573")), width))

    def footer(canvas, doc):
        if not s["page_numbers"]:
            return
        canvas.saveState()
        canvas.setFont("Plex", 8)
        canvas.setFillColor(colors.HexColor("#5d6573"))
        canvas.drawCentredString(page[0] / 2, 8 * mm, _vis(f"{lab['page']} {doc.page}"))
        canvas.restoreState()

    buf = io.BytesIO()
    doc = SimpleDocTemplate(buf, pagesize=page, leftMargin=margin, rightMargin=margin, topMargin=12 * mm,
                            bottomMargin=16 * mm, title=s["title"], author="UniSched")
    doc.build(story, onFirstPage=footer, onLaterPages=footer)
    return buf.getvalue()


# ---------------------------------------------------------------- Word

def render_docx(ctx, model: dict) -> bytes:
    from docx import Document
    from docx.enum.section import WD_ORIENT
    from docx.enum.table import WD_TABLE_ALIGNMENT
    from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_BREAK
    from docx.oxml import OxmlElement
    from docx.oxml.ns import qn
    from docx.shared import Mm, Pt, RGBColor

    s, lab = model["s"], model["lab"]
    rtl = s["lang"] == "ar"
    fs = float(s["font_size"])
    accent_hex = s["accent"].lstrip("#")
    accent = RGBColor.from_string(accent_hex.upper())
    FONT = "IBM Plex Sans Arabic"
    START = WD_ALIGN_PARAGRAPH.RIGHT if rtl else WD_ALIGN_PARAGRAPH.LEFT

    doc = Document()
    sec = doc.sections[0]
    sec.page_width, sec.page_height = Mm(210), Mm(297)
    if s["orientation"] == "landscape":
        sec.orientation = WD_ORIENT.LANDSCAPE
        sec.page_width, sec.page_height = sec.page_height, sec.page_width
    for side in ("left_margin", "right_margin"):
        setattr(sec, side, Mm(14))
    sec.top_margin, sec.bottom_margin = Mm(12), Mm(14)
    usable = sec.page_width - sec.left_margin - sec.right_margin

    normal = doc.styles["Normal"]
    normal.font.name = FONT
    normal.font.size = Pt(fs)
    rpr = normal.element.get_or_add_rPr()
    fonts = rpr.find(qn("w:rFonts"))
    if fonts is None:
        fonts = OxmlElement("w:rFonts")
        rpr.append(fonts)
    for a in ("w:ascii", "w:hAnsi", "w:cs", "w:eastAsia"):
        fonts.set(qn(a), FONT)
    szcs = OxmlElement("w:szCs")
    szcs.set(qn("w:val"), str(int(fs * 2)))
    rpr.append(szcs)

    def bidi(p):
        if rtl:
            ppr = p._p.get_or_add_pPr()
            b = OxmlElement("w:bidi")
            ppr.insert(0, b)

    def para(container, text="", size=None, bold=False, align=None, color=None, space_after=2):
        p = container.add_paragraph()
        bidi(p)
        p.alignment = START if align is None else align
        p.paragraph_format.space_after = Pt(space_after)
        p.paragraph_format.space_before = Pt(0)
        if text:
            add_run(p, text, size, bold, color)
        return p

    def add_run(p, text, size=None, bold=False, color=None):
        r = p.add_run(text)
        r.bold = bold
        if size:
            r.font.size = Pt(size)
            r._r.get_or_add_rPr().append(_el("w:szCs", val=str(int(size * 2))))
        if bold:
            r._r.get_or_add_rPr().append(_el("w:bCs"))
        if color is not None:
            r.font.color.rgb = color
        if rtl:
            r._r.get_or_add_rPr().append(_el("w:rtl"))
        return r

    def _el(tag, **attrs):
        e = OxmlElement(tag)
        for k, v in attrs.items():
            e.set(qn(f"w:{k}"), v)
        return e

    def shade(cell, hex_):
        tcpr = cell._tc.get_or_add_tcPr()
        tcpr.append(_el("w:shd", val="clear", color="auto", fill=hex_))

    def table(rows_n, cols_n, widths, borders=True):
        t = doc.add_table(rows=rows_n, cols=cols_n)
        t.alignment = WD_TABLE_ALIGNMENT.CENTER
        t.autofit = False
        tpr = t._tbl.tblPr
        if rtl:
            tpr.append(_el("w:bidiVisual"))
        if borders:
            b = OxmlElement("w:tblBorders")
            for edge in ("top", "left", "bottom", "right", "insideH", "insideV"):
                b.append(_el(f"w:{edge}", val="single", sz="4", space="0", color="9AA1AD"))
            tpr.append(b)
        # fixed layout with explicit grid widths, so Word and LibreOffice keep the columns as designed
        tpr.append(_el("w:tblLayout", type="fixed"))
        tw = tpr.find(qn("w:tblW"))
        if tw is None:
            tw = OxmlElement("w:tblW")
            tpr.append(tw)
        tw.set(qn("w:w"), str(int(sum(widths) / 635)))
        tw.set(qn("w:type"), "dxa")
        for gc, w in zip(t._tbl.tblGrid.findall(qn("w:gridCol")), widths):
            gc.set(qn("w:w"), str(int(w / 635)))  # EMU → twips
        for row in t.rows:
            for c, w in zip(row.cells, widths):
                c.width = w
                c.paragraphs[0]._p.getparent().remove(c.paragraphs[0]._p)
        return t

    def cell_text(cell, lines, bold=False, align=None, color=None, size=None):
        for ln in (lines if isinstance(lines, list) else [lines]):
            para(cell, ln, size=size, bold=bold, align=align, color=color, space_after=0)
        if not cell.paragraphs:
            para(cell, "")

    def letterhead():
        right = [x for x in s["header_right"] if x.strip()]
        left = [x for x in s["header_left"] if x.strip()]
        pos = s.get("logo_position", "center") if _logo_path(ctx, "logo") else "center"
        phys_w = [int(usable * f) for f in _logo_widths(pos)]  # left, middle, right
        # with bidiVisual (Arabic) the first grid column is on the right
        t = table(1, 3, list(reversed(phys_w)) if rtl else phys_w, borders=False)
        cells = list(t.rows[0].cells)
        phys = list(reversed(cells)) if rtl else cells  # physical left, middle, right
        logo, logo2 = _logo_path(ctx, "logo"), _logo_path(ctx, "logo2")

        def start(c):  # header_right: the start side (right in Arabic)
            cell_text(c, right or [""], bold=True, align=WD_ALIGN_PARAGRAPH.CENTER, size=fs + .5)

        def middle(c):
            p = para(c, align=WD_ALIGN_PARAGRAPH.CENTER, space_after=0)
            if logo:
                p.add_run().add_picture(str(logo), height=Mm(24))

        def end(c):
            if logo2 and not left:
                p2 = para(c, align=WD_ALIGN_PARAGRAPH.CENTER, space_after=0)
                p2.add_run().add_picture(str(logo2), height=Mm(20))
            else:
                cell_text(c, left or [""], bold=True, align=WD_ALIGN_PARAGRAPH.CENTER, size=fs + .5)

        fills = _place_logo([end, middle, start] if rtl else [start, middle, end], pos)
        for c, f in zip(phys, fills):
            f(c)
        rule = para(doc, space_after=6)
        ppr = rule._p.get_or_add_pPr()
        pbdr = OxmlElement("w:pBdr")
        pbdr.append(_el("w:bottom", val="single", sz="12", space="1", color=accent_hex))
        ppr.append(pbdr)

    def heading_lines(title):
        if title:
            para(doc, title, size=fs + 5, bold=True, align=WD_ALIGN_PARAGRAPH.CENTER, color=accent, space_after=2)
        for line in (s["subtitle"], s["session_text"], s["date_text"]):
            if line.strip():
                para(doc, line, size=fs + 1.5, align=WD_ALIGN_PARAGRAPH.CENTER, space_after=2)
        para(doc, "", space_after=4)

    def data_table(rows, cols):
        total = sum(c[2] for c in cols)
        widths = [int(usable * c[2] / total) for c in cols]
        lines, spans, owner = _expand(rows, cols)
        t = table(len(lines) + 1, len(cols), widths)
        mar = OxmlElement("w:tblCellMar")  # the same inner space in every cell
        for edge in ("top", "bottom", "start", "end", "left", "right"):
            mar.append(_el(f"w:{edge}", w="110" if edge in ("top", "bottom") else "120", type="dxa"))
        t._tbl.tblPr.append(mar)
        hdr = t.rows[0]
        trpr = hdr._tr.get_or_add_trPr()
        trpr.append(_el("w:tblHeader"))
        for c, (_, label, _) in zip(hdr.cells, cols):
            shade(c, accent_hex)
            cell_text(c, label, bold=True, align=WD_ALIGN_PARAGRAPH.CENTER, color=RGBColor(255, 255, 255))
        for i, r in enumerate(lines, 1):
            trpr_i = t.rows[i]._tr.get_or_add_trPr()
            trpr_i.append(_el("w:cantSplit"))
            trpr_i.append(_el("w:trHeight", val="460", hRule="atLeast"))  # room to sign
            for c, (k, _, _) in zip(t.rows[i].cells, cols):
                if owner[i - 1] % 2:
                    shade(c, "F4F5F7")
                c._tc.get_or_add_tcPr().append(_el("w:vAlign", val="center"))
        for row in t.rows[1:]:  # merging needs a paragraph in every cell
            for c in row.cells:
                if not c._tc.findall(qn("w:p")):
                    c._tc.append(OxmlElement("w:p"))
        for ci, a, b in spans:  # hall-wide cells span the hall's lines
            t.cell(a + 1, ci).merge(t.cell(b + 1, ci))
        for i, r in enumerate(lines, 1):
            for ci, (k, _, _) in enumerate(cols):
                if any(ci == sc and a + 1 < i <= b + 1 for sc, a, b in spans):
                    continue
                c = t.cell(i, ci)
                for old in c._tc.findall(qn("w:p")):
                    c._tc.remove(old)
                center = k in ("no", "seats", "status")
                v = r.get(k, "") if k != "sign" else ""
                if k == "hall" and isinstance(v, list) and v:
                    cell_text(c, v[0], bold=True)
                    for extra in v[1:]:
                        cell_text(c, extra, size=fs - 1, color=RGBColor(0x5D, 0x65, 0x73))
                    continue
                cell_text(c, v, align=WD_ALIGN_PARAGRAPH.CENTER if center else None)
        for row in t.rows:  # a merged cell may be left without a paragraph
            for c in row.cells:
                if not c._tc.findall(qn("w:p")):
                    c._tc.append(OxmlElement("w:p"))
        return t

    def signatures():
        sig = [x for x in s["signatures"] if x["title"].strip() or x["name"].strip()]
        if not sig:
            return
        para(doc, "", space_after=14)
        t = table(1, len(sig), [int(usable / len(sig))] * len(sig), borders=False)
        for c, x in zip(t.rows[0].cells, sig):
            cell_text(c, [x["title"], "", x["name"] or "............................"], bold=True,
                      align=WD_ALIGN_PARAGRAPH.CENTER)

    def notes():
        if s["notes"].strip():
            para(doc, "", space_after=4)
            for ln in s["notes"].split("\n"):
                para(doc, ln)

    letterhead()
    if model["kind"] == "distribution":
        heading_lines(s["title"])
        cols = _columns(model)
        for g in model["groups"]:
            if g["name"]:
                p = para(doc, g["name"], size=fs + 2, bold=True, color=accent, space_after=3)
                p.paragraph_format.keep_with_next = True
            data_table(_table_rows(model, g), cols)
            para(doc, "", space_after=6)
        tot = model["totals"]
        para(doc, f"{lab['total_halls']}: {tot['halls']}   ·   {lab['total_seats']}: {tot['seats']}   ·   "
                  f"{lab['total_proctors']}: {tot['proctors']}", bold=True)
        notes()
        signatures()
    elif model["kind"] == "staff":
        heading_lines(s["title"] if s["title"] != DEFAULTS["title"] else lab["staff_title"])
        data_table(_table_rows(model, None), _columns(model))
        notes()
        signatures()
    else:
        for n, h in enumerate(model["halls"]):
            if n:
                doc.add_paragraph().add_run().add_break(WD_BREAK.PAGE)
                letterhead()
            for line in (s["title"], s["subtitle"], s["session_text"], s["date_text"]):
                if line.strip():
                    para(doc, line, align=WD_ALIGN_PARAGRAPH.CENTER, color=RGBColor(0x5D, 0x65, 0x73))
            para(doc, h["name"], size=fs + 16, bold=True, align=WD_ALIGN_PARAGRAPH.CENTER, color=accent, space_after=0)
            place = " · ".join(x for x in (h.get("location_name"), floor_text(h.get("floor", 0), s["lang"])) if x)
            para(doc, place, size=fs + 3, align=WD_ALIGN_PARAGRAPH.CENTER, space_after=6)
            ft = table(1, 1, [int(usable * .6)], borders=False)
            shade(ft.rows[0].cells[0], "171B22")
            cell_text(ft.rows[0].cells[0], lab["front"], bold=True, align=WD_ALIGN_PARAGRAPH.CENTER,
                      color=RGBColor(255, 255, 255))
            para(doc, "", space_after=4)
            if h["rows"]:
                w = [int(usable * .1), int(usable * .5), int(usable * .2)]
                rt = table(len(h["rows"]), 3, w)
                for i, r in enumerate(h["rows"]):
                    c = rt.rows[i].cells
                    shade(c[1], "EEF0F3" if r["kind"] == "empty" else "E3F1E9")
                    cell_text(c[0], f"{lab['row']}{i + 1}", bold=True, align=WD_ALIGN_PARAGRAPH.CENTER)
                    cell_text(c[1], _row_text(r, lab), bold=r["kind"] != "empty")
                    cell_text(c[2], f"{r['seats']} {lab['seats']}", align=WD_ALIGN_PARAGRAPH.CENTER)
            para(doc, "", space_after=8)
            rows = [{"no": str(i), "name": _proctor_line(p, s, lab)} for i, p in enumerate(h["proctors"], 1)]
            rows += [{"no": str(i), "name": ""} for i in range(len(rows) + 1, h["proctors_needed"] + 1)]
            data_table(rows, [("no", lab["proctor"], 1), ("name", lab["name"], 4), ("sign", lab["sign"], 2)])
            notes()

    if s["page_numbers"]:
        fp = sec.footer.paragraphs[0]
        fp.alignment = WD_ALIGN_PARAGRAPH.CENTER
        bidi(fp)
        add_run(fp, f"{lab['page']} ", size=8)
        r = fp.add_run()
        for t, txt in (("begin", None), (None, "PAGE"), ("end", None)):
            if t:
                r._r.append(_el("w:fldChar", fldCharType=t))
            else:
                it = OxmlElement("w:instrText")
                it.text = txt
                r._r.append(it)

    _schema_order(doc)
    buf = io.BytesIO()
    doc.save(buf)
    return buf.getvalue()


_SEQ = {
    "pPr": "pStyle keepNext keepLines pageBreakBefore framePr widowControl numPr suppressLineNumbers pBdr shd tabs "
           "suppressAutoHyphens kinsoku wordWrap overflowPunct topLinePunct autoSpaceDE autoSpaceDN bidi "
           "adjustRightInd snapToGrid spacing ind contextualSpacing mirrorIndents suppressOverlap jc textDirection "
           "textAlignment textboxTightWrap outlineLvl divId cnfStyle rPr sectPr pPrChange",
    "rPr": "rStyle rFonts b bCs i iCs caps smallCaps strike dstrike outline shadow emboss imprint noProof snapToGrid "
           "vanish webHidden color spacing w kern position sz szCs highlight u effect bdr shd fitText vertAlign rtl "
           "cs em lang eastAsianLayout specVanish oMath",
    "tblPr": "tblStyle tblpPr tblOverlap bidiVisual tblStyleRowBandSize tblStyleColBandSize tblW jc tblCellSpacing "
             "tblInd tblBorders shd tblLayout tblCellMar tblLook tblCaption tblDescription",
    "tcPr": "cnfStyle tcW gridSpan hMerge vMerge tcBorders shd noWrap tcMar textDirection tcFitText vAlign hideMark",
    "trPr": "cnfStyle divId gridBefore gridAfter wBefore wAfter cantSplit trHeight tblHeader tblCellSpacing jc hidden",
}
_W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"


def _schema_order(doc) -> None:
    """Word is strict about child order in property elements; python-docx is not
    for the ones we add by hand (bidi, szCs, pBdr…). Sort them, drop duplicates."""
    parts = [doc.element, doc.styles.element] + [s.footer._element for s in doc.sections]
    for root in parts:
        for tag, seq in _SEQ.items():
            rank = {n: i for i, n in enumerate(seq.split())}
            for el in root.iter(_W + tag):
                kids = list(el)
                seen, keep = set(), []
                for k in kids:
                    name = k.tag.replace(_W, "")
                    if name in seen and name in rank:
                        continue
                    seen.add(name)
                    keep.append(k)
                keep.sort(key=lambda k: rank.get(k.tag.replace(_W, ""), len(rank)))
                for k in kids:
                    el.remove(k)
                for k in keep:
                    el.append(k)


# ---------------------------------------------------------------- API


def _render(ctx, kind: str, fmt: str, overrides: dict | None) -> bytes:
    if kind not in KINDS:
        raise ServiceError("bad_value", "kind")
    if fmt not in FORMATS:
        raise ServiceError("bad_value", "format")
    s = get_settings(ctx)
    if overrides:
        s.update({k: v for k, v in overrides.items() if k in DEFAULTS})
    model = build(ctx, kind, s)
    if kind == "cards" and not model["halls"]:
        raise ServiceError("no_halls", "Add halls first")
    return render_pdf(ctx, model) if fmt == "pdf" else render_docx(ctx, model)


def preview(ctx, kind: str = "distribution", settings: dict | None = None, max_pages: int = 4,
            scale: float = 1.4) -> dict:
    """PNG images of the first pages, for the live preview in the Reports page."""
    import pypdfium2 as pdfium
    pdf = _render(ctx, kind, "pdf", settings)
    doc = pdfium.PdfDocument(pdf)
    pages = []
    try:
        for i in range(min(len(doc), max(1, int(max_pages)))):
            img = doc[i].render(scale=scale).to_pil()
            b = io.BytesIO()
            img.save(b, format="PNG", optimize=True)
            pages.append("data:image/png;base64," + base64.b64encode(b.getvalue()).decode())
        total = len(doc)
    finally:
        doc.close()
    return {"pages": pages, "total": total}


def export(ctx, kind: str = "distribution", format: str = "pdf", path: str | None = None,
           settings: dict | None = None) -> dict:
    """Write to `path` (desktop) or return base64 (browser mode)."""
    data = _render(ctx, kind, format, settings)
    stamp = datetime.now().strftime("%Y-%m-%d")
    names = {"distribution": "توزيع-المراقبين", "cards": "بطاقات-القاعات", "staff": "قائمة-الملاك"}
    file_name = f"{names[kind]}-{stamp}.{format}"
    ctx.db.log("report.export", f"{kind}.{format}")
    if path:
        p = Path(path)
        p.parent.mkdir(parents=True, exist_ok=True)
        try:
            p.write_bytes(data)
        except PermissionError:
            raise ServiceError("file_locked", "The file is open in another program", {"path": str(p)})
        return {"path": str(p), "bytes": len(data), "file_name": p.name}
    return {"file_name": file_name, "bytes": len(data), "base64": base64.b64encode(data).decode()}


def export_excel(ctx, path: str | None = None) -> dict:
    """The distribution as a spreadsheet (one sheet for halls, one for staff)."""
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Font, PatternFill
    s = get_settings(ctx)
    lab = L[s["lang"]]
    wb = Workbook()
    ws = wb.active
    ws.title = lab["hall"]
    ws.sheet_view.rightToLeft = s["lang"] == "ar"
    head = [lab["no"], lab["location"], lab["hall"], "الطابق" if s["lang"] == "ar" else "Floor",
            lab["structure"], lab["seats"], lab["proctors"]]
    ws.append(head)
    for i, h in enumerate(halls_svc.list_(ctx, live_only=True), 1):
        ws.append([i, h.get("location_name") or "", h["name"], floor_text(h["floor"], s["lang"]),
                   structure_text(h["rows"], lab), h["seats"],
                   "، ".join(_proctor_line(p, s, lab) for p in h["proctors"])])
    ws2 = wb.create_sheet(lab["staff_title"])
    ws2.sheet_view.rightToLeft = s["lang"] == "ar"
    ws2.append([lab["no"], lab["name"], lab["role"], lab["specialty"], lab["status"], lab["hall"]])
    for i, p in enumerate(staff_svc.list_(ctx), 1):
        ws2.append([i, p["name"], lab["roles"][p["role"]], p["specialty"],
                    lab["exempt"] if p["exempt"] else lab["available"], p["hall_name"] or ""])
    fill = PatternFill("solid", fgColor=s["accent"].lstrip("#").upper())
    for sheet in (ws, ws2):
        for c in sheet[1]:
            c.font = Font(bold=True, color="FFFFFF")
            c.fill = fill
            c.alignment = Alignment(horizontal="center")
        for col in sheet.columns:
            sheet.column_dimensions[col[0].column_letter].width = max(8, min(60, max(len(str(c.value or "")) for c in col) + 4))
    buf = io.BytesIO()
    wb.save(buf)
    data = buf.getvalue()
    if path:
        Path(path).write_bytes(data)
        return {"path": path, "bytes": len(data)}
    return {"file_name": f"UniSched-{datetime.now():%Y-%m-%d}.xlsx", "bytes": len(data),
            "base64": base64.b64encode(data).decode()}
