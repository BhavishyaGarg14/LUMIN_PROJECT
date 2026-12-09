import cv2
import numpy as np


def oblique_walls(image):
    """Fit centrelines between supported parallel edges of oblique strokes."""
    height, width = image.shape[:2]
    ratio = min(1.0, 1400 / max(width, height))
    if min(width, height) < 8:
        return []
    size = (max(1, round(width * ratio)), max(1, round(height * ratio)))
    gray = cv2.cvtColor(cv2.resize(image, size, interpolation=cv2.INTER_AREA), cv2.COLOR_RGB2GRAY)
    if min(gray.shape) < 8:
        return []
    lines = cv2.createLineSegmentDetector().detect(gray)[0]
    if lines is None:
        return []
    minimum = max(18, min(gray.shape) * .045)
    edges = []
    for x, y, u, v in lines.reshape(-1, 4):
        a = np.array([x, y])
        delta = np.array([u - x, v - y])
        length = np.linalg.norm(delta)
        if length < minimum or min(abs(delta)) < .09 * length:
            continue
        edges.append((length, a, delta / length))
    edges.sort(key=lambda edge: -edge[0])
    used = set()
    walls = []
    for i, (length, a, along) in enumerate(edges[:500]):
        if i in used:
            continue
        normal = np.array([-along[1], along[0]])
        for j, (other_length, b, direction) in enumerate(edges[i+1:500], i+1):
            if j in used or along @ direction > -.998:
                continue
            end = b + direction * other_length
            separation = (b - a) @ normal
            if not 2 <= abs(separation) <= 20 or abs((end - b) @ normal) > 3:
                continue
            start_t = max(0, (end - a) @ along)
            end_t = min(length, (b - a) @ along)
            if end_t - start_t < max(minimum, .75 * other_length):
                continue
            center = a + normal * separation / 2
            samples = center + np.linspace(start_t, end_t, 16)[:, None] * along
            def brightness(points):
                xx, yy = np.rint(points).astype(int).T
                return np.median(gray[yy.clip(0, gray.shape[0]-1), xx.clip(0, gray.shape[1]-1)])
            offset = normal * (abs(separation)/2 + 2)
            if brightness(samples) + 24 > min(brightness(samples + offset), brightness(samples - offset)):
                continue
            points = np.array([center + start_t * along, center + end_t * along]) / ratio
            walls.append(np.clip(points, [0, 0], [width-1, height-1]).round(2).tolist())
            used.update((i, j))
            break
    return walls


def enclosed_rooms(segments, width, height, limit):
    if not segments or limit <= 0:
        return []
    ratio = min(1.0, 1400 / max(width, height))
    mask = np.zeros((max(1, round(height*ratio)), max(1, round(width*ratio))), np.uint8)
    horizontal = np.zeros_like(mask)
    vertical = np.zeros_like(mask)
    for points in segments:
        a, b = np.rint(np.asarray(points)*ratio).astype(int)
        layer = horizontal if a[1] == b[1] else vertical if a[0] == b[0] else mask
        cv2.line(layer, tuple(a), tuple(b), 255, 3)
    # Only join collinear runs. Closing the combined mask can fill narrow
    # corridors between parallel walls. Padding preserves rooms at sheet edges.
    gap = max(5, round(min(mask.shape) * .13)) | 1
    for layer, size in [(horizontal, (gap, 1)), (vertical, (1, gap))]:
        padded = cv2.copyMakeBorder(layer, gap, gap, gap, gap, cv2.BORDER_CONSTANT, value=0)
        closed = cv2.morphologyEx(padded, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_RECT, size))
        bridges = closed[gap:-gap, gap:-gap] & ~layer
        other = vertical if layer is horizontal else horizontal
        count, labels, stats, _ = cv2.connectedComponentsWithStats(bridges)
        for index in range(1, count):
            x, y, w, h, _ = stats[index]
            # Two partitions ending at opposite corridor edges are separate walls.
            if layer is horizontal:
                ends = [(x, y + h//2), (x+w-1, y + h//2)]
            else:
                ends = [(x + w//2, y), (x + w//2, y+h-1)]
            if all(np.any(other[max(0, py-9):py+10, max(0, px-9):px+10]) for px, py in ends):
                bridges[y:y+h, x:x+w][labels[y:y+h, x:x+w] == index] = 0
        mask |= layer | bridges
    def extract_polygons(binary_mask):
        contours, hierarchy = cv2.findContours(binary_mask, cv2.RETR_CCOMP, cv2.CHAIN_APPROX_SIMPLE)
        if hierarchy is None:
            return []
        found = []
        for contour, entry in zip(contours, hierarchy[0]):
            if entry[3] < 0 or cv2.contourArea(contour) < max(100, binary_mask.size * .002):
                continue
            polygon = cv2.approxPolyDP(contour, 2, True).reshape(-1, 2)
            if 3 <= len(polygon) <= 256:
                found.append((polygon / ratio).round(2).tolist())
        return found

    polygons = extract_polygons(mask)
    if not polygons and len(segments) >= 6:
        ys, xs = np.nonzero(mask)
        if len(xs) and len(ys):
            framed = mask.copy()
            cv2.rectangle(framed, (int(xs.min()), int(ys.min())), (int(xs.max()), int(ys.max())), 255, 3)
            polygons = extract_polygons(framed)
    polygons.sort(key=lambda p: min((y, x) for x, y in p))
    return [{"id": f"room-{i}", "name": f"Room {i}", "kind": "room", "points": p,
             "origin": "inferred", "verified": False} for i, p in enumerate(polygons[:limit], 1)]
