from io import BytesIO
from pathlib import Path
from importlib.util import find_spec
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient
from PIL import Image, ImageDraw

from app.main import app
from app.extraction import ExtractionError, decode_image, extract_plan


def fixture(image_format="PNG", orientation=None, walls=True):
    image = Image.new("RGB", (320, 180), "white")
    if walls:
        draw = ImageDraw.Draw(image)
        draw.line((30, 50, 280, 50), fill="black", width=7)
        draw.line((80, 80, 80, 155), fill="black", width=5)
    output = BytesIO()
    options = {}
    if orientation:
        exif = image.getexif()
        exif[274] = orientation
        options["exif"] = exif
    image.save(output, format=image_format, **options)
    return output.getvalue()


class ImageContractTests(unittest.TestCase):
    def test_demo_rooms_and_warehouse_diagonal(self):
        root = Path(__file__).resolve().parents[2] / "public/demo-plans"
        for plan, count in zip(sorted(root.glob("0[1-4]*.png")), (5, 5, 11, 3), strict=True):
            features = extract_plan(plan.read_bytes())["features"]
            rooms = [f for f in features if f["kind"] == "room"]
            self.assertEqual(len(rooms), count, plan.name)
            self.assertTrue(all(not room["name"].startswith("Room ") for room in rooms))
            if plan.name.startswith("04"):
                walls = [f["points"] for f in features if f["kind"] == "wall"]
                self.assertTrue(any(abs(x-u) > 150 and abs(y-v) > 100 for (x,y),(u,v) in walls))

    def test_oriented_dimensions(self):
        self.assertEqual(decode_image(fixture("JPEG", orientation=6)).shape, (320, 180, 3))

    def test_unsupported_and_invalid_images(self):
        for data, status in ((fixture("GIF"), 415), (b"invalid", 422)):
            with self.subTest(status=status), self.assertRaises(ExtractionError) as error:
                decode_image(data)
            self.assertEqual(error.exception.status, status)

    def test_limits_before_decode(self):
        output = BytesIO()
        Image.new("1", (5001, 5000)).save(output, format="PNG")
        for data in (output.getvalue(), b"0" * (15 * 1024 * 1024 + 1)):
            with self.assertRaises(ExtractionError) as error:
                decode_image(data)
            self.assertEqual(error.exception.status, 413)

    def test_extraction_response_contract(self):
        with patch("app.extraction.detect_wall_segments", return_value=[[[30, 50], [280, 50]]]):
            payload = extract_plan(fixture("WEBP"))
        self.assertEqual(payload, {
            "schemaVersion": 1,
            "image": {"width": 320, "height": 180},
            "metresPerPixel": None,
            "features": [{
                "id": "wall-0001",
                "kind": "wall",
                "points": [[30, 50], [280, 50]],
                "origin": "detected",
                "verified": False,
            }],
        })

    def test_health_and_invalid_content_type(self):
        client = TestClient(app)
        self.assertEqual(client.get("/health").json(), {"status": "ok"})
        response = client.post("/extract", json={"image": "invalid"})
        self.assertEqual(response.status_code, 422)
        self.assertEqual(response.json()["code"], "invalid_upload")


@unittest.skipUnless(find_spec("python_multipart"), "python-multipart is required")
class ExtractionTests(unittest.TestCase):
    client = TestClient(app)

    def upload(self, data, mime="image/png"):
        return self.client.post("/extract", files={"image": ("plan", data, mime)})

    @unittest.skipUnless(find_spec("cv2"), "OpenCV is required")
    def test_merges_scan_break_but_preserves_opening_and_parallel_wall(self):
        image = Image.new("L", (640, 320), 240)
        draw = ImageDraw.Draw(image)
        draw.line((30, 60, 149, 60), fill=30, width=7)
        draw.line((152, 60, 289, 60), fill=30, width=7)
        draw.line((320, 60, 550, 60), fill=30, width=7)
        draw.line((30, 78, 550, 78), fill=30, width=5)
        draw.line((200, 160, 200, 280), fill=30, width=7)
        draw.line((30, 120, 550, 120), fill=30, width=1)
        output = BytesIO()
        image.save(output, format="PNG")

        response = self.upload(output.getvalue())
        self.assertEqual(response.status_code, 200)
        self.assertEqual([feature["points"] for feature in response.json()["features"]], [
            [[30, 60], [289, 60]],
            [[30, 78], [550, 78]],
            [[200, 160], [200, 280]],
            [[320, 60], [550, 60]],
        ])

    @unittest.skipUnless(find_spec("cv2"), "OpenCV is required")
    def test_low_contrast_scanner_stripe_is_not_a_wall(self):
        image = Image.new("L", (640, 320), 247)
        ImageDraw.Draw(image).line((30, 120, 550, 120), fill=235, width=7)
        output = BytesIO()
        image.save(output, format="PNG")
        response = self.upload(output.getvalue())
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["features"], [])

    @unittest.skipUnless(find_spec("cv2"), "OpenCV is required")
    def test_detects_walls_on_original_grid(self):
        for image_format in ("PNG", "JPEG", "WEBP"):
            with self.subTest(image_format=image_format):
                response = self.upload(fixture(image_format))
                self.assertEqual(response.status_code, 200)
                payload = response.json()
                self.assertEqual(payload["schemaVersion"], 1)
                self.assertEqual(payload["image"], {"width": 320, "height": 180})
                self.assertIsNone(payload["metresPerPixel"])
                self.assertEqual(len(payload["features"]), 2)
                self.assertEqual(len({wall["id"] for wall in payload["features"]}), 2)
                horizontal = next(wall for wall in payload["features"]
                                  if wall["points"][0][1] == wall["points"][1][1])
                self.assertAlmostEqual(horizontal["points"][0][1], 50, delta=1)
                for wall in payload["features"]:
                    self.assertEqual(wall["kind"], "wall")
                    self.assertEqual(wall["origin"], "detected")
                    self.assertIs(wall["verified"], False)
                    self.assertEqual(len(wall["points"]), 2)

    @unittest.skipUnless(find_spec("cv2"), "OpenCV is required")
    def test_rotated_jpeg_matches_oriented_pixel_grid(self):
        response = self.upload(fixture("JPEG", orientation=6), "image/jpeg")
        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertEqual(payload["image"], {"width": 180, "height": 320})
        vertical = next(wall for wall in payload["features"]
                        if wall["points"][0][0] == wall["points"][1][0])
        self.assertAlmostEqual(vertical["points"][0][0], 129, delta=1)

    @unittest.skipUnless(find_spec("cv2"), "OpenCV is required")
    def test_iiitd_reference_matches_png_and_recompressed_webp(self):
        plan = Path(__file__).resolve().parents[2] / "public/demo-plans/05-iiitd-lhc-second-floor.png"
        webp = BytesIO()
        with Image.open(plan) as source:
            source.save(webp, format="WEBP", quality=85)
        for data, mime in [(plan.read_bytes(), "image/png"), (webp.getvalue(), "image/webp")]:
            with self.subTest(mime=mime):
                response = self.upload(data, mime)
                self.assertEqual(response.status_code, 200)
                result = response.json()
                self.assertEqual(result["image"], {"width": 1506, "height": 937})
                self.assertIsNone(result["metresPerPixel"])
                self.assertEqual(result["source"], "reference_trace")
                self.assertGreater(len(result["footprint"]), 10)
                rooms = {feature["name"] for feature in result["features"] if feature["kind"] == "room"}
                self.assertTrue({"Lecture Room 01", "Lecture Room 06", "Open Discussion Area", "Main Lobby"} <= rooms)
                self.assertEqual(sum(feature["kind"] == "door" for feature in result["features"]), 6)
                walls = [feature["points"] for feature in result["features"] if feature["kind"] == "wall"]
                self.assertTrue(any(x1 != x2 and y1 != y2 for (x1, y1), (x2, y2) in walls))
                for x1, y, x2 in [(491, 234, 629), (827, 335, 964), (491, 438, 629)]:
                    self.assertTrue(any(
                        abs(a[0] - x1) < 6 and abs(a[1] - y) < 6 and abs(b[0] - x2) < 6
                        for a, b in walls
                    ), (x1, y, x2))

    def test_unrelated_image_in_reference_aspect_uses_automatic_extraction(self):
        output = BytesIO()
        Image.new("RGB", (1506, 937), "white").save(output, format="PNG")
        result = self.upload(output.getvalue()).json()
        self.assertNotIn("source", result)
        self.assertEqual(result["features"], [])

    def test_blank_plan_returns_empty_features(self):
        response = self.upload(fixture(walls=False))
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["features"], [])

    def test_room_without_semantic_evidence_is_unclassified(self):
        image = Image.new("RGB", (320, 180), "white")
        ImageDraw.Draw(image).rectangle((30, 30, 290, 150), outline="black", width=5)
        output = BytesIO()
        image.save(output, format="PNG")

        response = self.upload(output.getvalue())
        self.assertEqual(response.status_code, 200)
        rooms = [feature for feature in response.json()["features"] if feature["kind"] == "room"]
        self.assertTrue(rooms)
        self.assertTrue(all(room["name"].startswith("Unclassified Room") for room in rooms))

    def test_unsupported_format_checked_from_bytes(self):
        response = self.upload(fixture("GIF"))
        self.assertEqual(response.status_code, 415)
        self.assertEqual(response.json()["code"], "unsupported_image")

    def test_invalid_image(self):
        response = self.upload(b"invalid")
        self.assertEqual(response.status_code, 422)
        self.assertEqual(response.json()["code"], "invalid_image")

    def test_multipart_requires_exactly_one_image(self):
        response = self.client.post("/extract", files=[
            ("image", ("one.png", fixture())), ("image", ("two.png", fixture())),
        ])
        self.assertEqual(response.status_code, 422)
        self.assertEqual(response.json()["code"], "invalid_upload")

    def test_oversized_file(self):
        response = self.upload(b"0" * (15 * 1024 * 1024 + 1))
        self.assertEqual(response.status_code, 413)
        self.assertEqual(response.json()["code"], "image_too_large")

    def test_oversized_image_dimensions(self):
        output = BytesIO()
        Image.new("1", (5001, 5000)).save(output, format="PNG")
        response = self.upload(output.getvalue())
        self.assertEqual(response.status_code, 413)
        self.assertEqual(response.json()["code"], "image_too_large")
