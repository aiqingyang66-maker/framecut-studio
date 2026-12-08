"""FrameCut's local YuNet, SFace and template-matching worker."""
import json
import sys
from pathlib import Path

import cv2
import numpy as np


def unit(vector):
    return vector / max(float(np.linalg.norm(vector)), 1e-8)


class Faces:
    def __init__(self, models):
        self.detector = cv2.FaceDetectorYN.create(
            str(models / "face_detection_yunet_2023mar.onnx"), "", (320, 320), 0.75, 0.3, 100
        )
        self.recognizer = cv2.FaceRecognizerSF.create(
            str(models / "face_recognition_sface_2021dec.onnx"), ""
        )

    def detect(self, image):
        height, width = image.shape[:2]
        self.detector.setInputSize((width, height))
        _, rows = self.detector.detect(image)
        if rows is None:
            return []
        faces = []
        for row in sorted(rows, key=lambda row: float(row[14]), reverse=True)[:30]:
            x, y, w, h = row[:4]
            x0, y0 = max(0, round(float(x))), max(0, round(float(y)))
            x1, y1 = min(width, round(float(x + w))), min(height, round(float(y + h)))
            if min(x1 - x0, y1 - y0) < 12:
                continue
            aligned = self.recognizer.alignCrop(image, row)
            embedding = unit(self.recognizer.feature(aligned).flatten())
            faces.append(((x0, y0, x1 - x0, y1 - y0), float(row[14]), embedding))
        return faces


def frames():
    for file in sorted(Path("frames").glob("*.jpg")):
        image = cv2.imread(str(file), cv2.IMREAD_COLOR)
        if image is None:
            raise ValueError("Could not decode sampled frame")
        yield image


def group_faces(engine):
    groups = []
    result = []
    for index, image in enumerate(frames()):
        height, width = image.shape[:2]
        assigned = set()
        for (x, y, w, h), score, embedding in engine.detect(image):
            similarities = [(float(vector @ embedding), i) for i, vector in enumerate(groups) if i not in assigned]
            similarity, group = max(similarities, default=(-1, -1))
            # Higher than SFace's published LFW verification cutoff (0.363) to reduce false merges.
            if similarity < 0.45:
                group = len(groups)
                groups.append(embedding)
            else:
                groups[group] = unit(groups[group] * 0.85 + embedding * 0.15)
            assigned.add(group)
            result.append({"index": index, "person": group + 1, "score": score,
                           "x": x / width, "y": y / height, "width": w / width, "height": h / height})
    return result


def center(box):
    x, y, w, h = box
    return (x + w / 2, y + h / 2)


def template_match(image, template, box):
    height, width = image.shape[:2]
    x, y, w, h = box
    margin = max(w, h)
    left, top = max(0, x - margin), max(0, y - margin)
    right, bottom = min(width, x + w + margin), min(height, y + h + margin)
    search = image[top:bottom, left:right]
    if search.shape[0] < h or search.shape[1] < w or float(template.std()) < 4:
        return None
    matches = cv2.matchTemplate(search, template, cv2.TM_CCOEFF_NORMED)
    _, peak, _, (dx, dy) = cv2.minMaxLoc(matches)
    if peak < 0.68:
        return None
    return (left + dx, top + dy, w, h)


def track_face(engine, x, y):
    identity = None
    template = None
    box = None
    last_verified = -100
    result = []
    for index, image in enumerate(frames()):
        height, width = image.shape[:2]
        grey = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
        detections = engine.detect(image)
        detected = None
        if index == 0:
            if not detections:
                return []
            box, _, identity = min(detections, key=lambda face: (
                (center(face[0])[0] - x * width) ** 2 + (center(face[0])[1] - y * height) ** 2
            ))
            detected = box
        elif detections:
            ranked = sorted(((float(identity @ row[2]), i) for i, row in enumerate(detections)), reverse=True)
            similarity, best = ranked[0]
            if similarity >= 0.45 and (len(ranked) == 1 or similarity - ranked[1][0] >= 0.06):
                detected = detections[best][0]

        if detected is not None:
            box = detected
            bx, by, bw, bh = box
            template = grey[by:by + bh, bx:bx + bw].copy()
            last_verified = index
        elif template is not None and box is not None and index - last_verified <= 3:
            box = template_match(grey, template, box)
        else:
            box = None
        if box is not None:
            cx, cy = center(box)
            result.append({"index": index, "x": cx / width, "y": cy / height})
    return result


def main():
    mode, models = sys.argv[1:3]
    cv2.setNumThreads(2)
    engine = Faces(Path(models))
    if mode == "probe":
        engine.detect(np.zeros((320, 320, 3), np.uint8))
        engine.recognizer.feature(np.zeros((112, 112, 3), np.uint8))
        return
    result = group_faces(engine) if mode == "scan" else track_face(engine, float(sys.argv[3]), float(sys.argv[4]))
    Path("result.json").write_text(json.dumps(result, allow_nan=False), encoding="utf-8")


if __name__ == "__main__":
    main()
