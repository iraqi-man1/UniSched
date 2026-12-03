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
