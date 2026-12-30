"""Bounded camera processing. No user frames written to disk."""

import math
import os
import threading
import time
from functools import lru_cache

import cv2
import numpy as np
from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field

from modules.guidance import evaluate_live_navigation_progress, compute_heading_error_deg, estimate_walking_metrics
from modules.live_localizer import LiveCameraLocalizer, LiveLocalizationConfig, _nearest_graph_node
from modules.localization import ORBVisualLocalizer, build_reference_records
from modules.ocr import get_ocr_backend
from modules.pipeline import analyze_local_frame
from modules.qr_anchor import detect_qr_anchor


class Frame(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False, str_max_length=160)
    stream: str = Field(min_length=12)
    floor: str
    camera: str = ""
    end: str = ""
    start: str = ""
    accessible: bool = False
    stairs: bool = False
    avoid: list[tuple[str, str]] = Field(default_factory=list, max_length=100)
    steps: int = Field(default=0, ge=0, le=8)
    stride: float = Field(default=0.7, ge=0.3, le=1.3)
    compass: float | None = None


@lru_cache(maxsize=3)
def assets(db, eid, floor):
    meta = next((m for m in db.list_slam_maps(eid) if m["floor"] == floor), None)
    model = db.load_slam_map_result(meta["map_id"]) if meta else None
    refs = build_reference_records(db, eid)
    return model, [r for r in refs if r["floor"] == floor]


@lru_cache(maxsize=8)
def graph(db, eid):
    return db.load_indoor_map(eid)


def invalidate():
    assets.cache_clear()
    graph.cache_clear()
    tracks.cache_clear()


class Track:
    def __init__(self):
        self.fix = None
        self.heading = None
        self.offset = None
        self.time = 0
        self.prev = None
        self.arrivals = 0
        self.origin = None
        self.steps = 0
        self.conflicts = 0
        backend = get_ocr_backend() if os.getenv("INDNAV_OCR") == "1" else None
        self.loc = LiveCameraLocalizer(
            ocr_backend=backend, config=LiveLocalizationConfig(min_confidence=0.5, use_qr_cue=False)
        )

    def flow(self, rgb):
        """Estimate relative rotation from tracked corners, never absolute metric displacement."""
        gray = cv2.resize(cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY), (240, 160))
        prev, self.prev = self.prev, gray
        if prev is None:
            return None
        pts = cv2.goodFeaturesToTrack(prev, 90, 0.015, 8)
        if pts is None or len(pts) < 16:
            return None
        new, status, _ = cv2.calcOpticalFlowPyrLK(prev, gray, pts, None)
        good = status.ravel() == 1
        if good.sum() < 15:
            return None
        dx = (new - pts)[good, 0, 0]
        if np.median(np.abs(dx - np.median(dx))) > 4:
            return None
        return math.degrees(math.atan(float(np.median(dx)) / 190))


@lru_cache(maxsize=32)
def tracks(db, eid, stream, floor, camera, start, end, accessible, stairs, avoid):
    return Track()


class Vision:
    def __init__(self):
        self.lock = threading.Lock()
        self.orb = ORBVisualLocalizer()
        self.model = os.getenv("INDNAV_YOLO")
        self.detector = "YOLO" if self.model else "OpenCV pedestrian detection"
        self.hog = cv2.HOGDescriptor()
        self.hog.setSVMDetector(cv2.HOGDescriptor_getDefaultPeopleDetector())

    def obstacles(self, rgb):
        h, w = rgb.shape[:2]
        if self.model:
            try:
                result = analyze_local_frame(
                    rgb,
                    model_name=self.model,
                    use_segmentation=os.getenv("INDNAV_SEGMENT") == "1",
                    use_depth=os.getenv("INDNAV_DEPTH") == "1",
                )
                items = [d for d in result["detections"]["detections"] if d["obstacle"]]
                boxes = [
                    dict(label=d["class_name"], rect=[v / s for v, s in zip(d["box"], (w, h, w, h))]) for d in items
                ]
                return result["safety"]["severity"], boxes
            except (ImportError, RuntimeError, cv2.error):
                return "unknown", []
        scale = min(1, 480 / max(h, w))
        small = cv2.resize(rgb, None, fx=scale, fy=scale)
        h, w = small.shape[:2]
        boxes = []
        if w >= 64 and h >= 128 and small.std() > 12:
            rects, _ = self.hog.detectMultiScale(cv2.cvtColor(small, cv2.COLOR_RGB2GRAY), winStride=(8, 8), scale=1.08)
            boxes = [dict(label="person", rect=[x / w, y / h, (x + a) / w, (y + b) / h]) for x, y, a, b in rects]
        return ("warning" if boxes else "unknown"), boxes

    def process(self, db, eid, rgb, settings):
        f = Frame.model_validate_json(settings)
        if not self.lock.acquire(timeout=0.55):
            raise HTTPException(429, "Camera processor busy. Retrying.")
        try:
            h, w = rgb.shape[:2]
            if min(w, h) < 64:
                raise ValueError("Camera image too small.")
            if max(w, h) > 960:
                rgb = cv2.resize(rgb, None, fx=960 / max(w, h), fy=960 / max(w, h), interpolation=cv2.INTER_AREA)
            return self._analyze(db, eid, rgb, f)
        finally:
            self.lock.release()

    def _analyze(self, db, eid, rgb, f):
        now = time.monotonic()
        m = graph(db, eid)
        t = tracks(db, eid, f.stream, f.floor, f.camera, f.start, f.end, f.accessible, f.stairs, tuple(f.avoid))
        model, refs = assets(db, eid, f.floor)
        severity, boxes = self.obstacles(rgb)
        turn = t.flow(rgb)
        res = dict(
            severity=severity,
            boxes=boxes,
            mode="lost",
            status="lost",
            instruction="Scan a landmark or QR anchor.",
            confidence=0,
            position=None,
            heading=None,
            node=None,
        )
        qr = detect_qr_anchor(rgb)
        ids = [
            k
            for k, n in m.locations.items()
            if qr and n["qr_code"] and n["qr_code"].strip().upper() == qr.payload.strip().upper()
        ]
        node = pos = heading = None
        mode = "lost"
        if len(ids) == 1:
            node = ids[0]
            mode = "QR"
            res["confidence"] = 0.9
        elif model is not None:
            profile = db.get_camera_profile(f.camera) if f.camera else None
            hit = t.loc.localize_frame(
                rgb,
                model,
                m,
                db.list_ocr_detections(eid) if t.loc.ocr_backend else [],
                intrinsics=profile,
                floor=f.floor,
            )
            if hit["localized"] and hit["position_xyz"] is not None:
                node = hit["nearest_node_id"]
                pos = hit["position_xyz"][:2]
                heading = hit["heading_deg"]
                mode = "PnP"
                res["confidence"] = hit["confidence"]
            else:
                res["instruction"] = hit["reason"] or res["instruction"]
        if not node and refs:
            hit = self.orb.localize(rgb, refs)
            if hit["localized"] and hit["inliers"] >= 10:
                node = hit["location_id"]
                mode = "reference"
                res["confidence"] = hit["confidence"]
        if node and node in m.locations:
            n = m.locations[node]
            if n["floor"] != f.floor:
                return dict(res, instruction="Switch to floor " + n["floor"] + " and scan again.")
            if pos is None and n["x"] is not None and n["y"] is not None:
                pos = [n["x"], n["y"]]
            if (
                mode == "PnP"
                and t.fix
                and m.is_scale_calibrated
                and now - t.time < 4
                and math.dist(t.fix, pos) > 2.5 + 2 * (now - t.time)
            ):
                t.arrivals = 0
                t.loc.pose_filter.reset()
                return dict(res, instruction="Position jump. Hold still and scan again.")
            if heading is not None and f.compass is not None:
                t.offset = heading + f.compass
            t.fix, t.heading, t.time, t.steps = pos, heading, now, 0
        elif (
            t.fix
            and t.heading is not None
            and now - t.time < 2.5
            and m.is_scale_calibrated
            and t.steps + f.steps <= 4
            and f.steps
        ):
            if f.compass is not None and t.offset is not None:
                heading = t.offset - f.compass
            elif turn is not None:
                heading = t.heading + turn
            if heading is not None:
                r = math.radians(heading)
                pos = [a + f.steps * f.stride * b for a, b in zip(t.fix, (math.cos(r), math.sin(r)))]
                node = _nearest_graph_node(np.array(pos), m, f.floor)
                t.steps += f.steps
                t.fix, t.heading = pos, heading
                mode = "estimate"
        if not node:
            t.arrivals = 0
            if now - t.time > 3:
                t.loc.pose_filter.reset()
            return res
        res.update(
            node=node, mode=mode, position=pos, heading=heading, status="located", instruction="Location identified"
        )
        if not f.end:
            return res
        opts = dict(algorithm="A*", accessible_only=f.accessible, avoid_stairs=f.stairs, avoid_edges=set(f.avoid))
        origin = t.origin or f.start or node
        route = m.find_route(origin, f.end, **opts)
        if not route:
            return dict(res, status="disconnected", instruction="No available path.")
        progress = evaluate_live_navigation_progress(m, route, f.end, pos, node, **opts)
        if progress["status"] == "rerouted":
            t.origin = node
        status = progress["status"]
        cue = progress["next_instruction"]
        if status == "arrived":
            t.arrivals = t.arrivals + 1 if mode in ("QR", "PnP") and (mode == "QR" or m.is_scale_calibrated) else 0
            if t.arrivals < 2:
                status = "confirm"
                cue = "Verify the destination. Scan its QR or hold the camera steady."
            else:
                cue = "You have reached your destination."
        else:
            t.arrivals = 0
        plan = progress.get("plan")
        tail = plan["route"] if plan else []
        if status == "lost":
            tail = []
        if severity == "danger":
            cue = "Stop and check for obstacles."
        dist = progress.get("remaining_distance")
        metrics = estimate_walking_metrics(dist, m.is_scale_calibrated) if dist is not None else {}
        err = (
            compute_heading_error_deg(m, tail, pos, heading)
            if len(tail) > 1 and m.locations[tail[1]]["floor"] == f.floor
            else None
        )
        return dict(
            res,
            status=status,
            instruction=cue,
            remaining=progress["remaining_label"],
            eta=metrics.get("eta_text"),
            route=tail,
            error=err,
            latency=round(1000 * (time.monotonic() - now)),
        )
