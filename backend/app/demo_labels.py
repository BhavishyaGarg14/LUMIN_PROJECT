"""Reviewed label positions on the four bundled synthetic sheets, in source pixels."""
from hashlib import sha256

import cv2
import numpy as np


LABELS = {
    "e54ae5e7d385bf593fd02db85f42db3f1d094445928823816718a18a3017f07a": [
        ("Bedroom", 340, 350), ("Bath", 595, 310), ("Study", 820, 350),
        ("Living / Dining", 450, 635), ("Kitchen", 820, 515)],
    "dba9742af0eaaa8554356a744507359017d061c50f5e31e708ae60cd9a111bc9": [
        ("West Gallery", 260, 475), ("North Gallery", 600, 265), ("East Gallery", 935, 475),
        ("Open Courtyard", 600, 465), ("Entry / South Gallery", 600, 700)],
    "03fc42e57c07b403782f2c0905917787df153c88ef5eb3a67383ff97d6e3b620": [
        ("Reception", 185, 323), ("Waiting", 185, 620), ("Main Corridor", 600, 460),
        *[(f"Exam {i+1:02d}", x, 323) for i, x in enumerate((385, 590, 795, 1000))],
        *[(f"Exam {i+5:02d}", x, 620) for i, x in enumerate((385, 590, 795, 1000))]],
    "9d09aef75cd4d0c9a4c16b1763f18582d9a2942cace000315cbe8a6101d4ff24": [
        ("Open Storage / Loading Bays", 550, 425), ("Office", 285, 600), ("Packing", 550, 620)],
}


def apply_demo_labels(data, rooms):
    labels = LABELS.get(sha256(data).hexdigest(), [])
    for room in rooms:
        polygon = np.asarray(room["points"], dtype=np.float32)
        matches = [name for name, x, y in labels if cv2.pointPolygonTest(polygon, (x, y), False) > 0]
        if len(matches) == 1:
            room["name"] = matches[0]
