"""'Try an example': realistic sample data that walks the whole flow."""
from __future__ import annotations

from . import distribution, halls, locations, staff

NAMES = [
    ("أ.د. سعد عبد الكريم الجبوري", "head", "التحليلات المرضية"),
    ("م.د. هالة محمود العبيدي", "rapporteur", "المختبرات الطبية"),
    ("م.م. علي حسين الربيعي", "teacher", "هندسة الحاسوب"),
    ("م. زينب قاسم الموسوي", "teacher", "التحليلات المرضية"),
    ("م.م. مصطفى جاسم الدليمي", "teacher", "المختبرات الطبية"),
    ("م.د. نور الهدى صباح", "teacher", "هندسة الحاسوب"),
    ("م.م. أحمد كاظم التميمي", "teacher", "الكيمياء الحياتية"),
    ("م. فاطمة عباس الشمري", "teacher", "الأحياء المجهرية"),
    ("م.م. حسن رعد الخفاجي", "teacher", "هندسة الحاسوب"),
    ("م.م. سارة نبيل الحيدري", "teacher", "التحليلات المرضية"),
    ("م. محمد فلاح العزاوي", "teacher", "الفيزياء الطبية"),
    ("م.م. رقية ستار الكعبي", "teacher", "المختبرات الطبية"),
    ("م.م. يوسف ماجد البياتي", "teacher", "هندسة الحاسوب"),
    ("م.د. إيناس طارق السامرائي", "teacher", "الكيمياء الحياتية"),
    ("م.م. عمر خالد النعيمي", "teacher", "الأحياء المجهرية"),
    ("م.م. مريم صلاح الزبيدي", "teacher", "الفيزياء الطبية"),
    ("كرار حيدر عبد الله", "employee", ""),
    ("هدى سلمان داود", "employee", ""),
    ("عباس جبار مهدي", "employee", ""),
    ("ليلى عدنان كريم", "employee", ""),
    ("م. باسم وليد العاني", "teacher", "هندسة الحاسوب"),
    ("م.م. دعاء رحيم اللامي", "teacher", "التحليلات المرضية"),
]
EXEMPT = {"م. محمد فلاح العزاوي": "إجازة مرضية", "هدى سلمان داود": "إيفاد"}
GROUND_ONLY = {"م. زينب قاسم الموسوي", "م.م. سارة نبيل الحيدري"}  # pregnant: ground floor only


def load(ctx) -> dict:
    """Adds sample data next to whatever exists; names already present are skipped."""
    added = 0
    for name, role, spec in NAMES:
        try:
            staff.create(ctx, {"name": name, "role": role, "specialty": spec,
                               "exempt": name in EXEMPT, "exempt_reason": EXEMPT.get(name, ""),
                               "ground_only": name in GROUND_ONLY})
            added += 1
        except Exception:
            pass

    def loc(name):
        for l in locations.list_(ctx):
            if l["name"] == name:
                return l["id"]
        return locations.create(ctx, name)["id"]

    new_b, club = loc("البناية الجديدة"), loc("فوق النادي")
    two_stages = [{"kind": "stage", "label": "المرحلة الأولى", "seats": 8},
                  {"kind": "stage", "label": "المرحلة الثانية", "seats": 8},
                  {"kind": "stage", "label": "المرحلة الأولى", "seats": 8},
                  {"kind": "stage", "label": "المرحلة الثانية", "seats": 8},
                  {"kind": "empty", "label": "", "seats": 0},
                  {"kind": "stage", "label": "المرحلة الثالثة", "seats": 6}]
    mixed = [{"kind": "specialty", "label": "التحليلات المرضية", "seats": 10},
             {"kind": "specialty", "label": "المختبرات الطبية", "seats": 10},
             {"kind": "specialty", "label": "هندسة الحاسوب", "seats": 10},
             {"kind": "specialty", "label": "التحليلات المرضية", "seats": 10}]
    subj = [{"kind": "subject", "label": "الكيمياء الحياتية", "seats": 7},
            {"kind": "subject", "label": "الأحياء المجهرية", "seats": 7},
            {"kind": "subject", "label": "الكيمياء الحياتية", "seats": 7}]
    made = 0
    if not halls.list_(ctx, location_id=new_b):
        halls.create(ctx, {"name": "قاعة 101", "location_id": new_b, "floor": 0, "proctors_needed": 3, "rows": two_stages})
        halls.create(ctx, {"name": "قاعة 102", "location_id": new_b, "floor": 1, "proctors_needed": 2, "rows": mixed})
        halls.create(ctx, {"name": "قاعة 103", "location_id": new_b, "floor": 2, "proctors_needed": 2, "rows": subj})
        made += 3
    if not halls.list_(ctx, location_id=club):
        halls.create(ctx, {"name": "القاعة الكبرى", "location_id": club, "floor": 1, "proctors_needed": 4,
                           "rows": two_stages + two_stages[:2]})
        halls.create(ctx, {"name": "قاعة النادي 2", "location_id": club, "floor": 1, "proctors_needed": 2, "rows": mixed[:3]})
        made += 2
    result = distribution.auto(ctx, seed=7)
    return {"staff": added, "halls": made, "filled": result["filled"]}
