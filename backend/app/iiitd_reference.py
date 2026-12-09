from functools import lru_cache
from pathlib import Path

import numpy as np
from PIL import Image


REFERENCE = Path(__file__).resolve().parents[2] / "public/demo-plans/05-iiitd-lhc-second-floor.png"
REFERENCE_SIZE = (1506, 937)
FLOOR = [
    (63, 130), (1263, 130), (1263, 201), (1322, 201), (1322, 337),
    (1280, 377), (1213, 448), (1198, 606), (1268, 616), (1322, 740),
    (1322, 846), (1160, 801), (952, 758), (808, 742), (645, 738),
    (490, 749), (352, 788), (244, 861), (207, 886), (63, 886),
]

# Coordinates are traced on the published raster. Each chain follows a continuous
# wall face or the centre of a paired stroke. Gaps remain where the drawing opens.
WALLS = [
    ("North enclosure", [(64, 130), (1263, 130), (1263, 201), (1298, 201)]),
    ("Room 208 south partition", [(63, 484), (127, 484)]),
    ("Room 216 north partition", [(63, 582), (124, 582)]),
    ("West stair shaft", [(439, 142), (439, 284), (489, 284)]),
    ("East stair shaft", [(1044, 377), (1044, 411), (1206, 411)]),
    ("East void", [(1264, 295), (1297, 295), (1297, 377), (1264, 377)]),
    ("West passage", [(181, 130), (181, 248)]),
    ("West passage, middle", [(181, 286), (181, 487)]),
    ("West passage, lower", [(181, 561), (181, 804)]),
    ("West lobby", [(255, 287), (255, 484), (337, 484)]),
    ("West lobby, south", [(402, 484), (488, 484)]),
    ("Lift bank", [(255, 287), (488, 287)]),
    ("Lift bank west divider", [(334, 287), (334, 377)]),
    ("Lift bank east divider", [(418, 287), (418, 377)]),
    ("Lift lobby separation", [(255, 377), (488, 377)]),
    ("West room back wall", [(489, 130), (489, 484)]),
    ("East room back wall", [(968, 130), (968, 440), (829, 440)]),
    ("East stair landing", [(1044, 377), (1206, 377), (1206, 449), (1264, 449)]),
    ("East void edge", [(1264, 201), (1264, 377), (1206, 377)]),
    ("East stair return", [(1215, 694), (1252, 608), (1280, 608), (1315, 524)]),
    ("East lower enclosure", [(1215, 694), (1322, 740)]),
    ("Inner curved frontage", [
        (63, 841), (117, 839), (125, 807), (181, 807), (237, 774), (306, 743),
        (382, 715), (462, 692), (547, 676), (635, 668), (724, 667),
        (810, 673), (893, 682), (952, 694), (952, 729),
    ]),
    ("Outer curved frontage", [
        (207, 886), (260, 849), (327, 811), (394, 781), (468, 759),
        (548, 745), (633, 738), (720, 739), (805, 744), (885, 750),
        (958, 763), (1049, 778), (1145, 797), (1238, 820), (1322, 846),
    ]),
]

# Room names and numbering are taken from the drawing.
LECTURE_ROOMS = [
    (3, 490, 627, 131, 233, 194, 228, False),
    (2, 490, 627, 233, 335, 298, 330, False),
    (1, 490, 627, 335, 439, 401, 435, False),
    (4, 829, 966, 131, 233, 194, 228, True),
    (5, 829, 966, 233, 335, 298, 330, True),
    (6, 829, 966, 335, 439, 401, 435, True),
]


def rectangle(left, top, right, bottom):
    return [(left, top), (right, top), (right, bottom), (left, bottom)]


@lru_cache(maxsize=1)
def reference_thumbnail():
    if not REFERENCE.is_file():
        return None
    with Image.open(REFERENCE) as source:
        return np.asarray(source.convert("L").resize((377, 234), Image.Resampling.BOX))


def reference_extraction(image):
    height, width = image.shape[:2]
    reference_width, reference_height = REFERENCE_SIZE
    if abs(width / height / (reference_width / reference_height) - 1) > .004:
        return None
    template = reference_thumbnail()
    if template is None:
        return None

    # Require the whole sheet crop to match, including the positions of ink.
    # This also accepts a recompressed WebP or a proportional resize.
    import cv2

    thumbnail = cv2.resize(cv2.cvtColor(image, cv2.COLOR_RGB2GRAY), (377, 234), interpolation=cv2.INTER_AREA)
    difference = cv2.absdiff(template, thumbnail)
    ink = (template < 220) | (thumbnail < 220)
    if difference.mean() > 2.5 or difference[ink].mean() > 14:
        return None

    def scaled(points):
        return [[x * width / reference_width, y * height / reference_height] for x, y in points]

    features = []

    def add(feature_id, kind, name, points, **fields):
        features.append({
            "id": feature_id, "kind": kind, "name": name, "points": scaled(points),
            "origin": "corrected", "verified": False, **fields,
        })

    for index, (name, points) in enumerate(WALLS, start=1):
        for segment, (start, end) in enumerate(zip(points, points[1:]), start=1):
            add(f"wall-{index}-{segment}", "wall", name, [start, end])

    for number, left, right, top, bottom, hinge, opening_end, east in LECTURE_ROOMS:
        room_id = f"lecture-{number:02d}"
        name = f"Lecture Room {number:02d}"
        corridor_x = left if east else right
        add(room_id, "room", name, rectangle(left, top, right, bottom))
        add(f"{room_id}-corridor", "wall", f"{name} corridor wall", [(corridor_x, top), (corridor_x, bottom)])
        add(f"{room_id}-door", "door", f"{name} door", [(corridor_x, hinge), (corridor_x, opening_end)],
            wallId=f"{room_id}-corridor")
        if number != 6:
            add(f"{room_id}-south", "wall", f"{name} south wall", [(left, bottom), (right, bottom)])

    add("discussion", "room", "Open Discussion Area", rectangle(627, 132, 829, 399))
    add("west-lobby", "room", "Lift Lobby", rectangle(256, 378, 487, 484))
    add("main-lobby", "room", "Main Lobby", [(490, 440), (970, 440), (1046, 386), (1116, 437),
        (1116, 605), (952, 605), (952, 571), (490, 571)])
    return {
        "schemaVersion": 1, "image": {"width": width, "height": height},
        "metresPerPixel": None, "source": "reference_trace", "footprint": scaled(FLOOR), "features": features,
    }
