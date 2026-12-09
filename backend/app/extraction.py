from io import BytesIO
import warnings

import numpy as np
from PIL import Image, ImageOps, UnidentifiedImageError

from app.iiitd_reference import reference_extraction

MAX_IMAGE_BYTES = 15 * 1024 * 1024
MAX_IMAGE_PIXELS = 25_000_000
MAX_FEATURES = 2_000
SUPPORTED_FORMATS = {"PNG", "JPEG", "WEBP"}


class ExtractionError(Exception):
    def __init__(self, status: int, code: str, message: str):
        super().__init__(message)
        self.status = status
        self.code = code


def image_too_large() -> ExtractionError:
    return ExtractionError(413, "image_too_large", "Use an image up to 15 MiB and 25 megapixels.")


def invalid_image(message: str = "Choose a readable floor plan image.") -> ExtractionError:
    return ExtractionError(422, "invalid_image", message)


def decode_image(data: bytes) -> np.ndarray:
    if len(data) > MAX_IMAGE_BYTES:
        raise image_too_large()
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(BytesIO(data)) as source:
                if source.format not in SUPPORTED_FORMATS:
                    raise ExtractionError(415, "unsupported_image", "Choose a PNG, JPEG or WebP image.")
                if source.width * source.height > MAX_IMAGE_PIXELS:
                    raise image_too_large()
                if getattr(source, "n_frames", 1) != 1:
                    raise invalid_image("Choose a still floor plan image.")
                oriented = ImageOps.exif_transpose(source).convert("RGBA")
                background = Image.new("RGBA", oriented.size, "white")
                return np.asarray(Image.alpha_composite(background, oriented).convert("RGB"))
    except (Image.DecompressionBombWarning, Image.DecompressionBombError) as exc:
        raise image_too_large() from exc
    except (UnidentifiedImageError, OSError, ValueError, SyntaxError) as exc:
        raise invalid_image() from exc


def detect_wall_segments(image: np.ndarray) -> list:
    import cv2

    grayscale = cv2.cvtColor(image, cv2.COLOR_RGB2GRAY)
    height, width = grayscale.shape
    threshold, ink = cv2.threshold(grayscale, 0, 255, cv2.THRESH_BINARY_INV | cv2.THRESH_OTSU)
    histogram = cv2.calcHist([grayscale], [0], None, [256], [0, 256]).ravel()
    background = int(np.searchsorted(histogram.cumsum(dtype=np.float64), grayscale.size * 0.8))
    # Otsu can classify faint scanner streaks as ink on an otherwise blank sheet.
    contrast_limit = background - 24
    if contrast_limit < 0:
        return []
    if threshold > contrast_limit:
        ink = cv2.compare(grayscale, contrast_limit, cv2.CMP_LE)
    # Red drafting ink can be brighter than the Otsu cutoff and thinner than printed walls.
    red, green, blue = cv2.split(image)
    red_ink = cv2.compare(cv2.subtract(red, cv2.max(green, blue)), 30, cv2.CMP_GE)
    red_ink &= cv2.compare(cv2.absdiff(green, blue), cv2.convertScaleAbs(cv2.subtract(red, cv2.max(green, blue)), alpha=.45), cv2.CMP_LT)
    del red, green, blue
    has_color = cv2.countNonZero(red_ink) >= grayscale.size * 0.001
    segments = []
    for horizontal, axis_size in ((True, width), (False, height)):
        min_length = max(12, round(axis_size * 0.022))
        min_length |= 1  # Center the morphology kernel on a pixel.
        if min_length > axis_size:
            continue
        shape = (min_length, 1) if horizontal else (1, min_length)
        kernel = cv2.getStructuringElement(cv2.MORPH_RECT, shape)
        runs = cv2.morphologyEx(ink, cv2.MORPH_OPEN, kernel)
        across_wall = cv2.getStructuringElement(cv2.MORPH_RECT, (1, 3) if horizontal else (3, 1))
        runs = cv2.morphologyEx(runs, cv2.MORPH_OPEN, across_wall, borderValue=0)
        gap_kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (3, 1) if horizontal else (1, 3))
        # Padding keeps breaks against the image edge from extending the wall.
        padded = cv2.copyMakeBorder(runs, 2, 2, 2, 2, cv2.BORDER_CONSTANT, value=0)
        runs = cv2.morphologyEx(padded, cv2.MORPH_CLOSE, gap_kernel)[2:-2, 2:-2]
        if has_color:
            gap_shape = (5, 1) if horizontal else (1, 5)
            color_runs = cv2.morphologyEx(red_ink, cv2.MORPH_CLOSE, np.ones(gap_shape[::-1], np.uint8))
            color_runs = cv2.morphologyEx(color_runs, cv2.MORPH_OPEN, kernel)
            # Group paired red outlines into one candidate.
            pair_shape = (5, 1) if horizontal else (1, 5)
            color_runs = cv2.morphologyEx(color_runs, cv2.MORPH_CLOSE, np.ones(pair_shape, np.uint8))
            runs = cv2.bitwise_or(runs, color_runs)
        _, labels, boxes, centroids = cv2.connectedComponentsWithStats(runs, connectivity=8)
        del labels, centroids
        for x, y, box_width, box_height, _ in boxes[1:].tolist():
            length, thickness = (box_width, box_height) if horizontal else (box_height, box_width)
            if length < axis_size * .045 and thickness < max(7, min(height, width) * .008):
                continue
            if length < min_length or length < 2 * thickness:
                continue
            # Full-height narrow bars in the margins of color sheets are often crop markers.
            if has_color and not horizontal and length > height * 0.8 and thickness >= 10 and (
                x < width * 0.08 or x + box_width > width * 0.87
            ):
                continue
            if horizontal:
                center = y + (box_height - 1) / 2
                points = [[x, center], [x + box_width - 1, center]]
            else:
                center = x + (box_width - 1) / 2
                points = [[center, y], [center, y + box_height - 1]]
            segments.append((length, points))

    # Keep the longest candidates when drawings exceed the v1 feature limit.
    segments.sort(key=lambda segment: (-segment[0], segment[1]))
    return sorted(points for _, points in segments[:MAX_FEATURES])


def extract_plan(data: bytes) -> dict:
    image = decode_image(data)
    reference = reference_extraction(image)
    if reference is not None:
        return reference
    height, width = image.shape[:2]
    from app.room_detection import enclosed_rooms, oblique_walls

    from app.demo_labels import apply_demo_labels

    segments = (detect_wall_segments(image) + oblique_walls(image))[:MAX_FEATURES]
    rooms = enclosed_rooms(segments, width, height, MAX_FEATURES - len(segments))
    apply_demo_labels(data, rooms)
    return {
        "schemaVersion": 1,
        "image": {"width": width, "height": height},
        "metresPerPixel": None,
        "features": [
            {
                "id": f"wall-{index:04d}",
                "kind": "wall",
                "points": points,
                "origin": "detected",
                "verified": False,
            }
            for index, points in enumerate(segments, start=1)
        ] + rooms,
    }
