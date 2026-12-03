import base64
import io
import json

import pytest

from unisched.rpc.server import Dispatcher
from unisched.services.errors import ServiceError


@pytest.fixture
def d(tmp_path):
    return Dispatcher(tmp_path)


def call(d, method, **params):
    r = d.handle({"id": 1, "method": method, "params": params})
    if "error" in r:
        raise ServiceError(r["error"]["code"], r["error"]["message"], r["error"].get("data"))
    return r["result"]


# ---------------------------------------------------------------- staff

def test_staff_crud_and_validation(d):
    a = call(d, "staff.create", data={"name": "  علي   حسين ", "role": "head", "specialty": "هندسة الحاسوب"})
    assert a["name"] == "علي حسين" and a["role"] == "head" and a["exempt"] is False
    with pytest.raises(ServiceError) as e:
        call(d, "staff.create", data={"name": "علي حسين"})
    assert e.value.code == "duplicate_name"
    with pytest.raises(ServiceError) as e:
        call(d, "staff.create", data={"name": ""})
    assert e.value.code == "name_required"
    with pytest.raises(ServiceError) as e:
        call(d, "staff.create", data={"name": "x", "role": "boss"})
    assert e.value.code == "bad_role"
    b = call(d, "staff.update", id=a["id"], data={"role": "teacher"})
    assert b["role"] == "teacher"
    assert [s["name"] for s in call(d, "staff.list", query="حسين")] == ["علي حسين"]


def test_delete_and_undo_restores_duty(d):
    h = call(d, "halls.create", data={"name": "A", "proctors_needed": 2})
    s = call(d, "staff.create", data={"name": "زيد"})
    call(d, "dist.assign", hall_id=h["id"], staff_id=s["id"])
    gone = call(d, "staff.delete", ids=[s["id"]])
    assert gone["deleted"] == 1 and not call(d, "halls.get", id=h["id"])["proctors"]
    call(d, "staff.restore", snapshot=gone["snapshot"])
    assert call(d, "halls.get", id=h["id"])["proctors"][0]["name"] == "زيد"


def test_import_rows(d):
    r = call(d, "staff.import", rows=[{"name": "أ", "role": "رئيس قسم"}, {"name": "ب", "role": "موظف", "exempt": "نعم"},
                                      {"name": ""}, {"name": "أ"}])
    assert r["added"] == 2 and r["skipped"][0]["code"] == "duplicate_name"
    people = {p["name"]: p for p in call(d, "staff.list")}
    assert people["أ"]["role"] == "head" and people["ب"]["exempt"] is True


# ---------------------------------------------------------------- locations and halls

def test_locations_and_structure(d):
    loc = call(d, "locations.create", name="البناية الجديدة")
    rows = [{"kind": "stage", "label": "المرحلة الأولى", "seats": 8},
            {"kind": "specialty", "label": "التحليلات", "seats": 6},
            {"kind": "empty", "label": "ignored", "seats": 0}]
    h = call(d, "halls.create", data={"name": "101", "location_id": loc["id"], "rows": rows, "proctors_needed": 3})
    assert h["location_name"] == "البناية الجديدة" and h["seats"] == 14
    assert [r["idx"] for r in h["rows"]] == [1, 2, 3] and h["rows"][2]["label"] == ""
    many = call(d, "halls.createMany", count=3, prefix="قاعة", location_id=loc["id"], rows=rows)
    assert many["created"] == 3
    locs = call(d, "locations.list")
    assert locs[0]["halls"] == 4 and locs[0]["seats"] == 56
    with pytest.raises(ServiceError) as e:
        call(d, "halls.update", id=h["id"], data={"rows": [{"kind": "stage", "seats": 99}]})
    assert e.value.code == "bad_seats"
    # deleting a location keeps its halls
    call(d, "locations.delete", id=loc["id"])
    assert all(x["location_id"] is None for x in call(d, "halls.list"))


def test_apply_structure_and_trim(d):
    a = call(d, "halls.create", data={"name": "A", "proctors_needed": 1, "rows": [{"kind": "stage", "label": "x", "seats": 5}]})
    b = call(d, "halls.create", data={"name": "B", "proctors_needed": 3})
    people = [call(d, "staff.create", data={"name": f"p{i}"})["id"] for i in range(3)]
    for p in people:
        call(d, "dist.assign", hall_id=b["id"], staff_id=p)
    call(d, "halls.applyStructure", source_id=a["id"], target_ids=[b["id"]])
    b2 = call(d, "halls.get", id=b["id"])
    assert b2["seats"] == 5 and b2["proctors_needed"] == 1 and len(b2["proctors"]) == 1


# ---------------------------------------------------------------- distribution rules

def test_exempt_never_assigned_and_hidden(d):
    h = call(d, "halls.create", data={"name": "A", "proctors_needed": 2})
    s = call(d, "staff.create", data={"name": "معفي", "exempt": True})
    assert not call(d, "dist.candidates", hall_id=h["id"])
    with pytest.raises(ServiceError) as e:
        call(d, "dist.assign", hall_id=h["id"], staff_id=s["id"])
    assert e.value.code == "exempt"
    # exempting someone on duty removes the duty
    t = call(d, "staff.create", data={"name": "ت"})
    call(d, "dist.assign", hall_id=h["id"], staff_id=t["id"])
    r = call(d, "staff.setExempt", ids=[t["id"]], exempt=True, reason="إجازة")
    assert r["unassigned"] == 1 and not call(d, "halls.get", id=h["id"])["proctors"]


def test_one_hall_per_person_full_hall_and_move_swap(d):
    a = call(d, "halls.create", data={"name": "A", "proctors_needed": 1})
    b = call(d, "halls.create", data={"name": "B", "proctors_needed": 1})
    x = call(d, "staff.create", data={"name": "x"})["id"]
    y = call(d, "staff.create", data={"name": "y"})["id"]
    call(d, "dist.assign", hall_id=a["id"], staff_id=x)
    with pytest.raises(ServiceError) as e:
        call(d, "dist.assign", hall_id=b["id"], staff_id=x)
    assert e.value.code == "already_assigned" and e.value.data["hall"] == "A"
    with pytest.raises(ServiceError) as e:
        call(d, "dist.assign", hall_id=a["id"], staff_id=y)
    assert e.value.code == "hall_full"
    call(d, "dist.assign", hall_id=b["id"], staff_id=y)
    # move x into B's slot 1 → y swaps into A
    call(d, "dist.assign", hall_id=b["id"], staff_id=x, slot=1, move=True)
    assert call(d, "halls.get", id=b["id"])["proctors"][0]["id"] == x
    assert call(d, "halls.get", id=a["id"])["proctors"][0]["id"] == y


def test_auto_distribution(d):
    halls = [call(d, "halls.create", data={"name": f"H{i}", "proctors_needed": 2,
                                           "rows": [{"kind": "specialty", "label": "التحليلات", "seats": 5}]})
             for i in range(3)]
    for i in range(4):
        call(d, "staff.create", data={"name": f"t{i}", "specialty": "حاسوب"})
    call(d, "staff.create", data={"name": "own", "specialty": "التحليلات"})
    call(d, "staff.create", data={"name": "head", "role": "head"})
    call(d, "staff.create", data={"name": "ex", "exempt": True})
    # own-department rule on (default): "own" never watches an analytics hall
    r = call(d, "dist.auto", roles=["teacher", "employee"], seed=1)
    assert r["filled"] == 4 and r["unfilled"] == 2
    assert "own" not in [p["name"] for h in call(d, "halls.list") for p in h["proctors"]]
    call(d, "dist.restore", assignments=r["previous"])
    # rule off: it is only a preference, so "own" fills the last place
    call(d, "dist.setRules", strict_specialty=False)
    r = call(d, "dist.auto", roles=["teacher", "employee"], seed=1)
    assert r["filled"] == 5  # head excluded, exempt excluded
    assigned = [p["name"] for h in call(d, "halls.list") for p in h["proctors"]]
    assert len(assigned) == len(set(assigned)) and "ex" not in assigned and "head" not in assigned
    # every hall gets its first invigilator before any gets a second
    assert all(len(h["proctors"]) >= 1 for h in call(d, "halls.list"))
    s = call(d, "dist.summary")
    assert s["needed"] == 6 and s["filled"] == 5 and s["open"] == 1
    # undo
    call(d, "dist.restore", assignments=r["previous"])
    assert call(d, "dist.summary")["filled"] == 0


def test_ground_floor_only(d):
    up = call(d, "halls.create", data={"name": "Up", "floor": 2, "proctors_needed": 2})
    down = call(d, "halls.create", data={"name": "Down", "floor": 0, "proctors_needed": 1})
    preg = call(d, "staff.create", data={"name": "حامل", "ground_only": True})["id"]
    other = call(d, "staff.create", data={"name": "other"})["id"]
    # manual: refused upstairs, shown as blocked in the picker
    with pytest.raises(ServiceError) as e:
        call(d, "dist.assign", hall_id=up["id"], staff_id=preg)
    assert e.value.code == "ground_only"
    c = {x["id"]: x for x in call(d, "dist.candidates", hall_id=up["id"])}
    assert c[preg]["floor_blocked"] and not c[other]["floor_blocked"]
    # auto: the pregnant person takes the only ground-floor place, even though the upstairs hall comes first
    call(d, "dist.auto", seed=3)
    assert [p["id"] for p in call(d, "halls.get", id=down["id"])["proctors"]] == [preg]
    assert preg not in [p["id"] for p in call(d, "halls.get", id=up["id"])["proctors"]]
    # moving the hall upstairs takes them off it
    call(d, "halls.update", id=down["id"], data={"floor": 1})
    assert not call(d, "halls.get", id=down["id"])["proctors"]
    with pytest.raises(ServiceError) as e:
        call(d, "halls.update", id=down["id"], data={"floor": 99})
    assert e.value.code == "bad_floor"


def test_ground_only_never_placed_upstairs_by_auto(d):
    call(d, "halls.create", data={"name": "Up", "floor": 1, "proctors_needed": 3})
    for i in range(3):
        call(d, "staff.create", data={"name": f"g{i}", "ground_only": True})
    r = call(d, "dist.auto")
    assert r["filled"] == 0 and r["summary"]["open"] == 3


# ---------------------------------------------------------------- reports

def test_reports_pdf_docx_preview_logo(d, tmp_path):
    call(d, "demo.load")
    png = base64.b64encode(_tiny_png()).decode()
    call(d, "reports.setLogo", slot="logo", data="data:image/png;base64," + png)
    s = call(d, "reports.saveSettings", settings={"header_right": ["جمهورية العراق", "جامعة بغداد"],
                                                   "subtitle": "الامتحانات النهائية — الدور الأول",
                                                   "orientation": "landscape", "font_size": 11})
    assert s["logos"]["logo"].startswith("data:image/png") and s["orientation"] == "landscape"
    for kind in ("distribution", "cards", "staff"):
        pdf = call(d, "reports.export", kind=kind, format="pdf", path=str(tmp_path / f"{kind}.pdf"))
        assert (tmp_path / f"{kind}.pdf").read_bytes()[:4] == b"%PDF" and pdf["bytes"] > 1000
        docx = call(d, "reports.export", kind=kind, format="docx")
        raw = base64.b64decode(docx["base64"])
        assert raw[:2] == b"PK"
        from docx import Document
        text = "\n".join(c.text for t in Document(io.BytesIO(raw)).tables for row in t.rows for c in row.cells)
        assert "جامعة بغداد" in text
    prev = call(d, "reports.preview", kind="distribution", max_pages=1)
    assert prev["pages"][0].startswith("data:image/png") and prev["total"] >= 1
    x = call(d, "reports.exportExcel")
    assert base64.b64decode(x["base64"])[:2] == b"PK"
    with pytest.raises(ServiceError) as e:
        call(d, "reports.setLogo", slot="logo", data=base64.b64encode(b"not an image").decode())
    assert e.value.code == "bad_image"


def test_logo_position(d, tmp_path):
    call(d, "demo.load")
    png = base64.b64encode(_tiny_png()).decode()
    call(d, "reports.setLogo", slot="logo", data="data:image/png;base64," + png)
    for pos in ("right", "left", "center"):
        assert call(d, "reports.saveSettings", settings={"logo_position": pos})["logo_position"] == pos
        for lang in ("ar", "en"):
            call(d, "reports.saveSettings", settings={"lang": lang})
            assert call(d, "reports.export", kind="distribution", format="pdf")["bytes"] > 1000
            raw = base64.b64decode(call(d, "reports.export", kind="distribution", format="docx")["base64"])
            assert raw[:2] == b"PK"
    with pytest.raises(ServiceError):
        call(d, "reports.saveSettings", settings={"logo_position": "top"})


def test_backup_restore(d, tmp_path):
    call(d, "staff.create", data={"name": "باقٍ"})
    b = call(d, "data.backup", path=str(tmp_path / "b.unisched"))
    call(d, "staff.create", data={"name": "جديد"})
    call(d, "data.restore", path=b["path"])
    assert [s["name"] for s in call(d, "staff.list")] == ["باقٍ"]


def test_errors_are_clean(d):
    r = d.handle({"id": 9, "method": "nope.nothing"})
    assert r["error"]["code"] == "unknown_method"
    r = d.handle({"id": 9, "method": "app.echo", "params": {"text": "مرحبا"}})
    assert json.loads(json.dumps(r, ensure_ascii=False))["result"]["text"] == "مرحبا"


def test_dashboard(d):
    assert call(d, "app.dashboard")["empty"] is True
    call(d, "demo.load")
    db = call(d, "app.dashboard")
    assert db["staff"] > 10 and db["locations"] == 2 and db["exempt"] == 2 and db["distribution"]["filled"] > 0
    assert call(d, "app.search", query="قاعة")


def _tiny_png():
    import zlib, struct
    def chunk(t, data):
        return struct.pack(">I", len(data)) + t + data + struct.pack(">I", zlib.crc32(t + data))
    raw = b"\x00" + b"\x1f\x72\x50" * 4
    data = b"".join(raw for _ in range(4))
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", 4, 4, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(data)) + chunk(b"IEND", b""))


def test_own_department_rule(d):
    h = call(d, "halls.create", data={"name": "A", "proctors_needed": 2,
                                      "rows": [{"kind": "specialty", "label": "التحليلات المرضية", "seats": 5}]})
    ana = call(d, "staff.create", data={"name": "ana", "specialty": "التحليلات"})["id"]
    med = call(d, "staff.create", data={"name": "med", "specialty": "الطب"})["id"]
    assert call(d, "dist.rules")["strict_specialty"] is True
    with pytest.raises(ServiceError) as e:  # whole-word match: التحليلات ⊂ التحليلات المرضية
        call(d, "dist.assign", hall_id=h["id"], staff_id=ana)
    assert e.value.code == "own_specialty"
    call(d, "dist.assign", hall_id=h["id"], staff_id=med)  # الطب is not المرضية
    c = {x["name"]: x for x in call(d, "dist.candidates", hall_id=h["id"])}
    assert c["ana"]["specialty_blocked"] and not c["med"]["specialty_blocked"]
    # turning the rule off allows it; turning it on again removes the clash, with undo
    call(d, "dist.setRules", strict_specialty=False)
    call(d, "dist.assign", hall_id=h["id"], staff_id=ana)
    r = call(d, "dist.setRules", strict_specialty=True)
    assert r["removed"] == 1 and len(call(d, "halls.get", id=h["id"])["proctors"]) == 1


def test_inactive_halls_and_locations(d):
    loc = call(d, "locations.create", name="فوق النادي")
    a = call(d, "halls.create", data={"name": "A", "proctors_needed": 1, "location_id": loc["id"]})
    b = call(d, "halls.create", data={"name": "B", "proctors_needed": 1})
    c = call(d, "halls.create", data={"name": "C", "proctors_needed": 1})
    for i in range(5):
        call(d, "staff.create", data={"name": f"p{i}"})
    call(d, "halls.setActive", ids=[c["id"]], active=False)
    r = call(d, "dist.auto", seed=3)
    assert r["filled"] == 2 and call(d, "halls.get", id=c["id"])["proctors"] == []
    s = call(d, "dist.summary")
    assert s["needed"] == 2 and s["inactive_halls"] == 1
    with pytest.raises(ServiceError) as e:
        call(d, "dist.assign", hall_id=c["id"], staff_id=call(d, "dist.candidates")[0]["id"])
    assert e.value.code == "hall_inactive"
    # a location switched off frees its halls' invigilators; undo puts them back
    r = call(d, "locations.setActive", id=loc["id"], active=False)
    assert r["freed"] == 1 and call(d, "dist.summary")["needed"] == 1
    call(d, "locations.setActive", id=loc["id"], active=True)
    call(d, "dist.restore", assignments=r["previous"])
    assert len(call(d, "halls.get", id=a["id"])["proctors"]) == 1
    # auto limited to some locations (0 = halls without a location)
    call(d, "dist.clear")
    r = call(d, "dist.auto", location_ids=[loc["id"]], seed=1)
    assert r["filled"] == 1 and len(call(d, "halls.get", id=b["id"])["proctors"]) == 0
    # the printout lists only halls in the exam
    assert [h["name"] for h in call(d, "halls.list", live_only=True)] == ["A", "B"]


def test_drop_on_full_hall_adds_a_place(d):
    loc = call(d, "locations.create", name="L")
    a = call(d, "halls.create", data={"name": "A", "location_id": loc["id"], "floor": 0, "proctors_needed": 2})
    b = call(d, "halls.create", data={"name": "B", "location_id": loc["id"], "floor": 0, "proctors_needed": 1})
    ids = [call(d, "staff.create", data={"name": f"P{i}", "role": "teacher"})["id"] for i in range(3)]
    call(d, "dist.assign", hall_id=a["id"], staff_id=ids[0])
    call(d, "dist.assign", hall_id=a["id"], staff_id=ids[1])
    call(d, "dist.assign", hall_id=b["id"], staff_id=ids[2])
    with pytest.raises(ServiceError) as e:
        call(d, "dist.assign", hall_id=a["id"], staff_id=ids[2], move=True)
    assert e.value.code == "hall_full"
    r = call(d, "dist.assign", hall_id=a["id"], staff_id=ids[2], move=True, grow=True)
    assert r["grew_from"] == 2 and r["slot"] == 3 and r["moved_from"] == "B"
    halls = {h["name"]: h for h in call(d, "halls.list")}
    assert halls["A"]["proctors_needed"] == 3 and len(halls["A"]["proctors"]) == 3
    assert halls["B"]["proctors"] == []


def _setup_two_halls(d):
    loc = call(d, "locations.create", name="L")
    a = call(d, "halls.create", data={"name": "A", "location_id": loc["id"], "floor": 0, "proctors_needed": 2})
    b = call(d, "halls.create", data={"name": "B", "location_id": loc["id"], "floor": 0, "proctors_needed": 2})
    ids = [call(d, "staff.create", data={"name": f"P{i}", "role": "teacher"})["id"] for i in range(6)]
    return a, b, ids


def test_sessions_keep_their_own_distribution(d):
    a, b, ids = _setup_two_halls(d)
    st = call(d, "sessions.state")
    first = st["session"]["id"]
    call(d, "dist.assign", hall_id=a["id"], staff_id=ids[0])
    new = call(d, "sessions.create", day="2026-12-06", period="evening")
    assert new["session"]["id"] != first and new["session"]["period"] == "evening"
    assert call(d, "dist.summary")["filled"] == 0  # a new session starts empty
    call(d, "dist.assign", hall_id=b["id"], staff_id=ids[1])
    call(d, "sessions.open", id=first)
    names = {h["name"]: [p["name"] for p in h["proctors"]] for h in call(d, "halls.list")}
    assert names == {"A": ["P0"], "B": []}
    call(d, "sessions.open", id=new["session"]["id"])
    names = {h["name"]: [p["name"] for p in h["proctors"]] for h in call(d, "halls.list")}
    assert names == {"A": [], "B": ["P1"]}
    counts = {s["id"]: s["filled"] for s in call(d, "sessions.list")}
    assert counts == {first: 1, new["session"]["id"]: 1}
    with pytest.raises(ServiceError) as e:
        call(d, "sessions.create", day="2026-12-06", period="evening")
    assert e.value.code == "session_exists"
    # copy a session's distribution into a new one
    c = call(d, "sessions.create", day="2026-12-07", period="morning", copy_from=new["session"]["id"])
    assert c["session"]["filled"] == 1
    call(d, "sessions.delete", id=c["session"]["id"])
    assert call(d, "sessions.state")["session"]["id"] != c["session"]["id"]


def test_fair_auto_distribution_across_sessions(d):
    a, b, ids = _setup_two_halls(d)  # 4 places, 6 people
    call(d, "dist.auto", seed=1)
    first = {p["id"] for h in call(d, "halls.list") for p in h["proctors"]}
    assert len(first) == 4
    call(d, "sessions.create", day="2026-12-08", period="morning")
    call(d, "dist.auto", seed=2)
    second = {p["id"] for h in call(d, "halls.list") for p in h["proctors"]}
    # the two people left out the first time are in the second session
    assert set(ids) - first <= second
    stats = call(d, "sessions.stats")
    duties = sorted(p["duties"] for p in stats["people"])
    assert duties == [1, 1, 1, 1, 2, 2] and stats["max"] - stats["min"] == 1


def test_hall_head_and_substitute(d):
    a, b, ids = _setup_two_halls(d)
    call(d, "dist.assign", hall_id=a["id"], staff_id=ids[0])
    call(d, "dist.assign", hall_id=a["id"], staff_id=ids[1])
    call(d, "dist.setHead", hall_id=a["id"], staff_id=ids[0])
    with pytest.raises(ServiceError):
        call(d, "dist.setHead", hall_id=a["id"], staff_id=ids[2])
    hall = next(h for h in call(d, "halls.list") if h["name"] == "A")
    assert [p["head"] for p in hall["proctors"]] == [True, False]
    # P0 is absent: P2 takes the place and the head role
    r = call(d, "dist.substitute", staff_id=ids[0], substitute_id=ids[2], note="مريض")
    hall = next(h for h in call(d, "halls.list") if h["name"] == "A")
    assert [(p["name"], p["head"]) for p in hall["proctors"]] == [("P2", True), ("P1", False)]
    ab = call(d, "dist.absences")
    assert ab[0]["name"] == "P0" and ab[0]["substitute_name"] == "P2"
    st = {p["name"]: p for p in call(d, "sessions.stats")["people"]}
    assert st["P0"]["absences"] == 1 and st["P0"]["duties"] == 0 and st["P2"]["substitutions"] == 1
    assert st["P2"]["heads"] == 1
    with pytest.raises(ServiceError):
        call(d, "dist.substitute", staff_id=ids[1], substitute_id=ids[2])  # P2 is already in a hall
    call(d, "dist.unsubstitute", absence_id=r["absence_id"])
    hall = next(h for h in call(d, "halls.list") if h["name"] == "A")
    assert [p["name"] for p in hall["proctors"]] == ["P0", "P1"] and call(d, "dist.absences") == []
    x = call(d, "sessions.exportStats")
    assert base64.b64decode(x["base64"])[:2] == b"PK"


def test_exam_archive(d):
    a, b, ids = _setup_two_halls(d)
    call(d, "dist.assign", hall_id=a["id"], staff_id=ids[0])
    first_exam = call(d, "sessions.state")["exam"]["id"]
    call(d, "exams.update", id=first_exam, name="الدور الأول")
    new = call(d, "exams.create", name="الدور الثاني", copy_from=first_exam, copy_assignments=True)
    assert new["exam"]["name"] == "الدور الثاني" and new["session"]["filled"] == 1
    exams = {e["name"]: e for e in call(d, "exams.list")}
    assert exams["الدور الثاني"]["current"] and exams["الدور الأول"]["duties"] == 1
    with pytest.raises(ServiceError) as e:
        call(d, "exams.delete", id=new["id"])
    assert e.value.code == "current_exam"
    call(d, "exams.open", id=first_exam)
    assert call(d, "sessions.state")["exam"]["name"] == "الدور الأول"
    call(d, "exams.delete", id=new["id"])
    assert [e["name"] for e in call(d, "exams.list")] == ["الدور الأول"]


def test_migration_keeps_old_distribution(tmp_path):
    import sqlite3
    from unisched.db.schema import MIGRATIONS, Database
    path = tmp_path / "old.db"
    conn = sqlite3.connect(path)
    for stmts in MIGRATIONS[:2]:
        for st in stmts:
            conn.execute(st)
    conn.execute("PRAGMA user_version = 2")
    conn.execute("INSERT INTO staff (id, name) VALUES (1, 'X')")
    conn.execute("INSERT INTO halls (id, name) VALUES (1, 'H')")
    conn.execute("INSERT INTO assignments (hall_id, staff_id, slot) VALUES (1, 1, 1)")
    conn.commit()
    conn.close()
    db = Database(path)
    assert db.scalar("SELECT COUNT(*) FROM assignments") == 1
    assert db.scalar("SELECT value FROM kv WHERE key = 'current_session'") == "1"
    assert db.scalar("SELECT COUNT(*) FROM sessions") == 1



def test_several_sessions_in_a_morning_with_hours(d):
    """Three sessions in one morning; people repeat in a day only when there are not enough,
    and nobody is in two sessions whose hours overlap."""
    ids = [call(d, "staff.create", data={"name": f"T{i}", "role": "teacher"})["id"] for i in range(4)]
    hall = call(d, "halls.create", data={"name": "A", "proctors_needed": 3})
    day = "2026-12-06"
    first = call(d, "sessions.state")["session"]["id"]
    call(d, "sessions.update", id=first, day=day, period="morning", start_time="09:00", end_time="10:30")
    call(d, "dist.auto", seed=1)
    on1 = {p["id"] for p in call(d, "halls.list")[0]["proctors"]}
    s2 = call(d, "sessions.create", day=day, period="morning", start_time="11:00", end_time="12:30")
    assert s2["session"]["start_time"] == "11:00"
    call(d, "dist.auto", seed=2)
    on2 = {p["id"] for p in call(d, "halls.list")[0]["proctors"]}
    assert len(on1) == len(on2) == 3
    assert set(ids) - on1 <= on2  # whoever sat out the first session goes first in the second
    left = next(c for c in call(d, "dist.candidates") if c["id"] in on1 and c["hall_id"] is None) \
        if len(on1 - on2) else None
    assert left is None or left["same_day"] == 1
    for bad, code in (({"start_time": "11:00", "end_time": "12:00"}, "session_exists"),
                      ({"start_time": "13:00", "end_time": "12:00"}, "bad_time"),
                      ({"start_time": "9:5"}, "bad_time")):
        with pytest.raises(ServiceError) as e:
            call(d, "sessions.create", day=day, period="morning", **bad)
        assert e.value.code == code
    # 12:00-13:00 overlaps 11:00-12:30: its people are left out, and cannot be put in by hand
    call(d, "sessions.create", day=day, period="morning", start_time="12:00", end_time="13:00")
    call(d, "dist.auto", seed=3)
    on3 = {p["id"] for p in call(d, "halls.list")[0]["proctors"]}
    assert on3 and not (on3 & on2)
    with pytest.raises(ServiceError) as e:
        call(d, "dist.assign", hall_id=hall["id"], staff_id=next(iter(on2)), grow=True)
    assert e.value.code == "time_clash"
    assert all(c["clash"] == "11:00-12:30" for c in call(d, "dist.candidates") if c["id"] in on2)
    assert [s["start_time"] for s in call(d, "sessions.list")] == ["09:00", "11:00", "12:00"]


def test_each_session_uses_its_own_halls(d):
    a, b, ids = _setup_two_halls(d)
    first = call(d, "sessions.state")["session"]["id"]
    call(d, "dist.auto", seed=1)
    assert call(d, "dist.summary")["needed"] == 4
    # the second shift uses hall A only
    s2 = call(d, "sessions.create", day="2026-12-06", period="morning", start_time="11:00", hall_ids=[a["id"]])
    assert s2["session"]["hall_ids"] == [a["id"]]
    sm = call(d, "dist.summary")
    assert sm["needed"] == 2 and sm["outside_session"] == 1 and sm["inactive_halls"] == 0
    call(d, "dist.auto", seed=2)
    live = {h["name"]: len(h["proctors"]) for h in call(d, "halls.list") if h["live"]}
    assert live == {"A": 2}
    with pytest.raises(ServiceError) as e:
        call(d, "dist.assign", hall_id=b["id"], staff_id=ids[5])
    assert e.value.code == "hall_inactive"
    # back in the first session every hall is used, and its distribution is intact
    call(d, "sessions.open", id=first)
    assert call(d, "dist.summary")["filled"] == 4
    # taking B out of the open session frees its invigilators, for undo
    r = call(d, "sessions.update", id=first, hall_ids=[a["id"]])
    assert r["freed"] == 2 and {p["hall_id"] for p in r["previous"]} == {b["id"]}
    assert call(d, "dist.summary")["filled"] == 2
    # picking every hall is the same as none: all halls
    r = call(d, "sessions.update", id=first, hall_ids=[a["id"], b["id"]])
    assert r["session"]["hall_ids"] == [] and call(d, "dist.summary")["needed"] == 4
    # a copy keeps the halls of the session it copies
    c = call(d, "sessions.create", day="2026-12-07", period="evening", copy_from=s2["session"]["id"])
    assert c["session"]["hall_ids"] == [a["id"]] and c["session"]["filled"] == 2


def _rows(n, seats=10):
    return [{"kind": "stage", "label": "الأولى", "seats": seats} for _ in range(n)]


def test_invigilators_follow_the_number_of_students(d):
    small = call(d, "halls.create", data={"name": "S", "rows": _rows(4), "proctors_needed": 2})  # 40
    big = call(d, "halls.create", data={"name": "B", "rows": _rows(12), "proctors_needed": 2})  # 120
    hand = call(d, "halls.create", data={"name": "H", "rows": _rows(12), "proctors_needed": 6, "proctors_auto": False})
    assert call(d, "halls.proctorRule")["enabled"] is False
    r = call(d, "halls.setProctorRule", enabled=True,
             tiers=[{"from": 1, "n": 2}, {"from": 61, "n": 3}, {"from": 101, "n": 4}])
    assert r["changed"] == 1
    n = {h["name"]: h["proctors_needed"] for h in call(d, "halls.list")}
    assert n == {"S": 2, "B": 4, "H": 6}  # H was set by hand
    # changing the rows follows the rule
    call(d, "halls.update", id=small["id"], data={"rows": _rows(7)})  # 70
    assert call(d, "halls.get", id=small["id"])["proctors_needed"] == 3
    # a new hall follows it from the start
    assert call(d, "halls.create", data={"name": "N", "rows": _rows(11)})["proctors_needed"] == 4
    # a lower count frees the extra invigilators
    ids = [call(d, "staff.create", data={"name": f"P{i}", "role": "teacher"})["id"] for i in range(4)]
    for i in ids:
        call(d, "dist.assign", hall_id=big["id"], staff_id=i)
    r = call(d, "halls.setProctorRule", tiers=[{"from": 1, "n": 2}])
    assert r["freed"] == 2 and call(d, "halls.get", id=big["id"])["proctors_needed"] == 2
    assert call(d, "halls.setProctorRule", reset_manual=True)["changed"] == 1  # H too now
    with pytest.raises(ServiceError) as e:
        call(d, "halls.setProctorRule", tiers=[{"from": 0, "n": 2}])
    assert e.value.code == "bad_rule"
    assert hand["proctors_auto"] is False


def test_split_a_big_hall_into_sectors_and_merge(d):
    rows = _rows(6, 9)
    h = call(d, "halls.create", data={"name": "القاعة الكبرى", "rows": rows, "proctors_needed": 6})
    other = call(d, "halls.create", data={"name": "X", "rows": _rows(2)})
    first = call(d, "sessions.state")["session"]["id"]
    call(d, "sessions.update", id=first, hall_ids=[h["id"]])  # this session picks the big hall only
    ids = [call(d, "staff.create", data={"name": f"P{i}", "role": "teacher"})["id"] for i in range(6)]
    for i in ids:
        call(d, "dist.assign", hall_id=h["id"], staff_id=i)
    r = call(d, "halls.split", id=h["id"], sectors=[{"name": "القطاع أ", "rows": 2}, {"name": "القطاع ب", "rows": 2},
                                                     {"name": "القطاع ج", "rows": 2}])
    names = [x["name"] for x in r["halls"]]
    assert names == ["القاعة الكبرى — القطاع أ", "القاعة الكبرى — القطاع ب", "القاعة الكبرى — القطاع ج"]
    assert [x["proctors_needed"] for x in r["halls"]] == [2, 2, 2]
    assert [len(x["rows"]) for x in r["halls"]] == [2, 2, 2]
    assert all(x["group_id"] == h["id"] and x["group_name"] == "القاعة الكبرى" for x in r["halls"])
    assert len(call(d, "halls.get", id=h["id"])["proctors"]) == 2  # the first sector keeps its first two
    live = [x["name"] for x in call(d, "halls.list") if x["live"]]
    assert len(live) == 3 and "X" not in live  # every sector stays in the session that picked the hall
    for bad in ([{"name": "a", "rows": 5}, {"name": "b", "rows": 2}], [{"name": "a", "rows": 2}]):
        with pytest.raises(ServiceError):
            call(d, "halls.split", id=other["id"], sectors=bad)
    with pytest.raises(ServiceError) as e:
        call(d, "halls.split", id=r["ids"][1], sectors=[{"name": "a", "rows": 1}, {"name": "b", "rows": 1}])
    assert e.value.code == "already_split"
    m = call(d, "halls.merge", id=r["ids"][2])
    assert m["hall"]["name"] == "القاعة الكبرى" and len(m["hall"]["rows"]) == 6
    assert m["hall"]["proctors_needed"] == 6 and m["removed"] == 2 and m["hall"]["group_id"] is None
    assert len(call(d, "halls.list")) == 2


# ---------------------------------------------------------------- students & planner

def _near(grid):
    """Pairs of seats next to each other: side by side (same seat, next row) and front/back."""
    for r, row in enumerate(grid):
        for s, g in enumerate(row):
            if s and row[s - 1] is not None and g is not None:
                yield row[s - 1], g
            if r and s < len(grid[r - 1]) and grid[r - 1][s] is not None and g is not None:
                yield grid[r - 1][s], g


def test_planner_seats_students_seat_by_seat(d):
    hs = [call(d, "halls.create", data={"name": f"ق{i}", "rows": [{"kind": "stage", "label": "", "seats": 6}] * 4})["id"]
          for i in range(3)]
    saved = call(d, "students.save", items=[
        {"department": "تحليلات", "stage": "الثانية", "students": 20},
        {"department": "تحليلات", "stage": "الثالثة", "students": 20},
        {"department": "حاسبات", "stage": "الثانية", "students": 12},
    ])
    assert [x["students"] for x in saved] == [20, 20, 12]
    with pytest.raises(ServiceError) as e:
        call(d, "students.save", items=[{"department": "أ", "stage": "1", "students": 1}] * 2)
    assert e.value.code == "duplicate_group"

    groups = [{"department": x["department"], "stage": x["stage"], "students": x["students"]} for x in saved]
    # one shift, mixing stages of a specialty forbidden: the two analytics stages may not sit together
    p = call(d, "planner.preview", groups=groups, shifts=[{"start_time": "08:30", "end_time": "10:30"}],
             options={"mix": "forbid"})
    sh = p["shifts"][0]
    seated = sum(h["students"] for h in sh["halls"])
    assert seated + p["unplaced"] == 52 and p["clashes"] == 0
    gs = p["groups"]
    for h in sh["halls"]:
        for a, b in _near(h["grid"]):
            assert gs[a] != gs[b] and gs[a]["specialty"] != gs[b]["specialty"]
    # allowing it seats everyone, and still no two of one stage of a department together
    p2 = call(d, "planner.preview", groups=groups, shifts=[{"start_time": "08:30", "end_time": "10:30"}],
              options={"mix": "allow"})
    assert p2["unplaced"] == 0 and p2["clashes"] == 0
    assert p2["unplaced"] <= p["unplaced"]
    for h in p2["shifts"][0]["halls"]:
        for a, b in _near(h["grid"]):
            assert a != b

    # two shifts: each group stays whole in one shift
    p3 = call(d, "planner.preview", groups=groups, shifts=[{"start_time": "08:30", "end_time": "10:30"},
                                                            {"start_time": "11:00", "end_time": "13:00"}],
              options={"mix": "auto"})
    owners = {}
    for i, s in enumerate(p3["shifts"]):
        for gi in s["counts"]:
            owners.setdefault(gi, set()).add(i)
    assert all(len(v) == 1 for v in owners.values()) and p3["unplaced"] == 0

    # apply: a session per shift, with its halls seated its own way
    r = call(d, "planner.apply", day="2026-12-06", groups=groups,
             shifts=[{"start_time": "08:30", "end_time": "10:30"}, {"start_time": "13:00", "end_time": "15:00"}],
             options={"mix": "allow"})
    assert r["created"] == 2
    ses = [s for s in call(d, "sessions.list") if s["day"] == "2026-12-06"]
    assert {s["start_time"] for s in ses} == {"08:30", "13:00"} and {s["period"] for s in ses} == {"morning", "evening"}
    call(d, "sessions.open", id=r["planned"][0])
    used = [h for h in call(d, "halls.list") if h["live"]]
    assert used and all(h["own_seating"] for h in used)
    assert sum(h["seats"] for h in used) == sum(r2["students"] for r2 in call(d, "planner.preview", groups=groups,
        shifts=[{"start_time": "08:30", "end_time": "10:30"}, {"start_time": "13:00", "end_time": "15:00"}],
        options={"mix": "allow"})["shifts"][0]["halls"])
    assert any(row["seq"] for row in used[0]["rows"])
    # the hall's own structure is untouched, and the session can go back to it
    call(d, "halls.resetSeating", id=used[0]["id"])
    h = call(d, "halls.get", id=used[0]["id"])
    assert not h["own_seating"] and h["seats"] == 24 and all(row["seq"] is None for row in h["rows"])
    # applying again reuses the sessions at those hours
    r2 = call(d, "planner.apply", day="2026-12-06", groups=groups,
              shifts=[{"start_time": "08:30", "end_time": "10:30"}], options={"mix": "allow"})
    assert r2["reused"] == 1 and r2["created"] == 0


def test_row_stage_and_mix_setting(d):
    h = call(d, "halls.create", data={"name": "ق", "rows": [
        {"kind": "specialty", "label": "تحليلات", "stage": "الثانية", "seats": 5},
        {"kind": "specialty", "label": "تحليلات", "stage": "الثالثة", "seats": 5},
    ]})
    assert h["rows"][0]["stage"] == "الثانية" and h["mix_rule"] == "auto" and h["mixed"] is True
    h = call(d, "halls.update", id=h["id"], data={"mix_stages": "forbid"})
    assert h["mix_rule"] == "forbid" and h["mixed"] is False
    assert call(d, "seating.setRules", data={"mix": "allow"})["mix"] == "allow"
    assert call(d, "halls.update", id=h["id"], data={"mix_stages": ""})["mix_rule"] == "allow"
    assert "الثانية" in call(d, "halls.suggestions")["stage"]


def test_planner_row_by_row(d):
    for i in range(2):
        call(d, "halls.create", data={"name": f"ق{i}", "rows": [{"kind": "stage", "label": "", "seats": 5}] * 6})
    groups = [{"department": "تحليلات", "stage": "الثانية", "students": 22},
              {"department": "حاسبات", "stage": "الثانية", "students": 18},
              {"department": "", "stage": "الأولى", "students": 12}]
    p = call(d, "planner.preview", groups=groups, shifts=[{"start_time": "08:30", "end_time": "10:30"}],
             options={"mode": "row", "mix": "forbid"})
    assert p["unplaced"] == 0 and p["clashes"] == 0 and p["options"]["mode"] == "row"
    for h in p["shifts"][0]["halls"]:
        held = [{g for g in row if g is not None} for row in h["grid"]]
        assert all(len(x) <= 1 for x in held)  # one group a row
        for a, b in zip(held, held[1:]):
            assert not (a and b and a == b)  # the row beside holds another group
    # halls fill one after another: the first is full before the second is used
    first = p["shifts"][0]["halls"][0]
    assert first["students"] == first["capacity"]
    assert call(d, "seating.setRules", data={"mode": "row"})["mode"] == "row"
    with pytest.raises(ServiceError):
        call(d, "planner.preview", groups=groups, shifts=[{"start_time": "", "end_time": ""}], options={"mode": "column"})


def test_timetable_drives_the_day(d):
    from unisched.services.timetable import parse_day, parse_time
    assert parse_time("8:30 ص") == "08:30" and parse_time("1:30 م") == "13:30" and parse_time("٢:٠٠") == "14:00"
    assert parse_time("13:15") == "13:15" and parse_time("12:00 م") == "12:00" and parse_time("x") == ""
    assert parse_day("6/12/2026") == "2026-12-06" and parse_day("2026/12/6") == "2026-12-06" and parse_day("31/2/2026") == ""

    for i in range(3):
        call(d, "halls.create", data={"name": f"عامة{i}", "rows": [{"kind": "stage", "label": "", "seats": 6}] * 5})
    own = call(d, "halls.create", data={"name": "قاعة الفيزياء", "department": "فيزياء",
                                         "rows": [{"kind": "stage", "label": "", "seats": 6}] * 5})
    assert own["department"] == "فيزياء"
    call(d, "students.save", items=[
        {"department": "حاسوب", "stage": "الثانية", "students": 30},
        {"department": "رياضيات", "stage": "الأولى", "students": 25},
        {"department": "فيزياء", "stage": "الثالثة", "students": 20},
    ])
    r = call(d, "timetable.import", rows=[
        {"day": "6/12/2026", "start_time": "8:30 ص", "end_time": "10:30 ص", "department": "حاسوب", "stage": "الثانية", "subject": "برمجة"},
        {"day": "2026-12-06", "start_time": "9:00", "end_time": "11:00", "department": "رياضيات", "stage": "الأولى", "subject": "تفاضل"},
        {"day": "2026-12-06", "start_time": "12:00 م", "end_time": "2:00 م", "department": "فيزياء", "stage": "الثالثة", "subject": "كهرباء"},
        {"day": "غلط", "start_time": "9", "end_time": "10", "department": "س", "stage": "1"},
    ])
    assert r["added"] == 3 and len(r["skipped"]) == 1
    assert call(d, "timetable.import", rows=[{"day": "2026-12-06", "start_time": "09:00", "end_time": "11:00",
                                              "department": "رياضيات", "stage": "الأولى", "subject": "تفاضل"}])["added"] == 0
    days = call(d, "timetable.days")
    assert len(days) == 1 and [(b["start_time"], b["end_time"], b["students"]) for b in days[0]["blocks"]] == \
        [("08:30", "11:00", 55), ("12:00", "14:00", 20)]
    assert call(d, "timetable.problems") == []

    # a stage with two exams at once is a problem
    x = call(d, "timetable.create", data={"day": "2026-12-06", "start_time": "10:00", "end_time": "11:30",
                                          "department": "حاسوب", "stage": "الثانية", "subject": "شبكات"})
    assert [p["code"] for p in call(d, "timetable.problems")] == ["double"]
    call(d, "timetable.delete", ids=[x["id"]])

    p = call(d, "planner.previewDay", day="2026-12-06", options={"mix": "allow"})
    s1, s2 = p["shifts"]
    assert (s1["start_time"], s1["end_time"], s1["students"]) == ("08:30", "11:00", 55)
    assert s2["students"] == 20 and p["unplaced"] == 0
    # physics fills its own hall first
    assert s2["halls"][0]["name"] == "قاعة الفيزياء"
    assert p["groups"][0]["subject"] == "برمجة"

    r = call(d, "planner.applyDay", day="2026-12-06", options={"mix": "allow"})
    assert r["created"] == 2
    ses = {s["start_time"]: s for s in call(d, "sessions.list") if s["day"] == "2026-12-06"}
    assert ses["08:30"]["end_time"] == "11:00" and "برمجة" in ses["08:30"]["note"] and ses["12:00"]["note"] == "كهرباء"
    # the seats keep the subject for the door cards
    call(d, "sessions.open", id=ses["12:00"]["id"])
    h = call(d, "halls.get", id=own["id"])
    assert any(g and g.get("subject") == "كهرباء" for row in h["rows"] for g in (row["seq"] or []))
    x = call(d, "timetable.exportExcel")
    assert x["bytes"] > 1000
