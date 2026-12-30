"""Single-origin website. Only explicitly published environments are public."""

import io

import math
import os
import secrets
import shutil
import threading
import time
import zipfile
from collections import deque
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Literal

import cv2
import numpy as np
from fastapi import APIRouter, FastAPI, HTTPException, Request, Response, UploadFile, Form, Depends
from fastapi.responses import HTMLResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from PIL import Image, ImageOps, UnidentifiedImageError
from pydantic import BaseModel, ConfigDict, Field
from starlette.middleware.trustedhost import TrustedHostMiddleware

from config import BASE_DIR, VIDEOS_DIR
from modules.storage import StorageManager
from modules.jobs import JobManager
from modules.security import validate_video_upload, validate_image_upload
from modules.video_pipeline import run_video_to_map_pipeline
from modules.vis_3d import render_3d_map_html
from modules.guidance import build_turn_instructions, estimate_walking_metrics
from modules.calibration import calibrate_from_checkerboard_images
from modules.scale import calibrate_scale_two_points, apply_scale_to_map, detect_aruco_scale
from modules.web_vision import Vision, assets, invalidate

sessions = {}
attempts = {}
jobs = JobManager(max_workers=1)
vision = Vision()
gate = threading.Lock()


@asynccontextmanager
async def lifespan(app):
    global db
    db = StorageManager()
    password = os.getenv("INDNAV_ADMIN_PASSWORD", "")
    if not db.has_any_users():
        if len(password) < 12 or password == "change-me-strong-password":
            raise RuntimeError("Set a unique INDNAV_ADMIN_PASSWORD of at least 12 characters for first startup.")
        db.create_user(os.getenv("INDNAV_ADMIN_USER", "admin"), password, "admin")
    sessions.clear()
    cv2.setNumThreads(2)
    yield
    sessions.clear()


app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
app.add_middleware(
    TrustedHostMiddleware, allowed_hosts=os.getenv("INDNAV_HOSTS", "localhost,127.0.0.1,testserver").split(",")
)


def fail(condition, message, status=400):
    if condition:
        raise HTTPException(status, message)


def logged(req):
    return sessions.get(req.cookies.get("indnav", ""), 0) > time.monotonic()


def admin(req: Request):
    fail(not logged(req), "Sign in again.", 401)


@app.middleware("http")
async def policy(req, call_next):
    if req.method not in ("GET", "HEAD"):
        if req.headers.get("x-indnav") != "1" or req.headers.get("sec-fetch-site") == "cross-site":
            return JSONResponse({"detail": "Same-origin request required"}, 403)
        limit = 501 if logged(req) else 4
        if req.method != "DELETE" and (
            not req.headers.get("content-length", "").isdigit() or int(req.headers["content-length"]) > limit * 1024**2
        ):
            return JSONResponse({"detail": "Invalid upload size"}, 413)
    if req.url.path.startswith("/api/admin/") and not logged(req):
        return JSONResponse({"detail": "Sign in required"}, 401)
    res = await call_next(req)
    res.headers["X-Content-Type-Options"] = "nosniff"
    res.headers["Referrer-Policy"] = "no-referrer"
    res.headers["Permissions-Policy"] = "camera=(self), microphone=(), geolocation=()"
    res.headers["X-Frame-Options"] = "SAMEORIGIN"
    if req.url.path.startswith("/api/"):
        res.headers["Cache-Control"] = "no-store"
    if not req.url.path.endswith("/scene"):
        res.headers["Content-Security-Policy"] = (
            "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; media-src 'self' blob:; frame-ancestors 'self'; object-src 'none'; base-uri 'none'"
        )
    return res


@app.exception_handler(ValueError)
async def invalid(request, exc):
    return JSONResponse({"detail": str(exc)[:250]}, 422)


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False, str_max_length=160, str_strip_whitespace=True)


class Login(BaseModel):
    username: str = Field(max_length=80)
    password: str = Field(max_length=256)


@app.post("/api/login")
def login(data: Login, req: Request, response: Response):
    now = time.monotonic()
    with gate:
        recent = attempts.setdefault(req.client.host, deque())
        while recent and recent[0] < now - 60:
            recent.popleft()
        fail(len(recent) >= 8, "Too many attempts. Try again in a minute.", 429)
        recent.append(now)
    user = db.authenticate_user(data.username, data.password)
    fail(not user or user["role"] != "admin", "Invalid administrator credentials.", 401)
    token = secrets.token_urlsafe(32)
    with gate:
        for k, v in list(sessions.items()):
            if v <= now:
                sessions.pop(k, None)
        sessions[token] = now + 28800
    response.set_cookie(
        "indnav",
        token,
        httponly=True,
        secure=req.url.scheme == "https" or os.getenv("INDNAV_HTTPS") == "1",
        samesite="strict",
        max_age=28800,
    )
    return {"admin": True}


@app.post("/api/logout")
def logout(req: Request, response: Response):
    sessions.pop(req.cookies.get("indnav", ""), None)
    response.delete_cookie("indnav")
    return {"admin": False}


@app.get("/api/health")
def health():
    with db._connect() as conn:
        conn.execute("SELECT 1 FROM environments LIMIT 1")
    return {"ok": True, "detector": vision.detector}


@app.get("/api/buildings")
def buildings(req: Request):
    return dict(
        admin=logged(req),
        buildings=db.list_environments(published_only=not logged(req)),
        cameras=[{"id": c["camera_id"], "name": c["name"]} for c in db.list_camera_profiles()],
        detector=vision.detector,
    )


def check(eid, req):
    env = db.get_environment(eid)
    fail(not env or not (env["is_published"] or logged(req)), "Building unavailable.", 404)
    return env


def own(record, eid):
    fail(not record or record["environment_id"] != eid, "Item unavailable.", 404)
    return record


def draft(eid):
    env = db.get_environment(eid)
    fail(not env, "Unknown building.", 404)
    fail(env["is_published"], "Unpublish before editing.", 409)
    invalidate()
    return env


def problems(eid):
    m = db.load_indoor_map(eid)
    errors = []
    if len(m.locations) < 2:
        errors.append("Add at least two places.")
    entrances = [k for k, n in m.locations.items() if "entrance" in n["category"].lower()]
    if not entrances:
        errors.append("Mark an entrance.")
    if any(not n["confirmed"] or n["x"] is None or n["y"] is None for n in m.locations.values()):
        errors.append("Review all places and set coordinates.")
    if any(not e["confirmed"] for e in db.list_connections(eid)):
        errors.append("Review every connection, including closed paths.")
    codes = [n["qr_code"].upper() for n in m.locations.values() if n["qr_code"]]
    if len(codes) != len(set(codes)):
        errors.append("Use unique QR codes.")
    seen = set()
    todo = list(entrances[:1])
    while todo:
        u = todo.pop()
        if u in seen:
            continue
        seen.add(u)
        todo.extend(v for v in m.connections[u] if not m.edge_details[u, v]["disabled"])
    if seen != set(m.locations):
        errors.append("Connect all places to the entrance with open paths.")
    return errors


@app.get("/api/buildings/{eid}")
def details(eid: str, req: Request):
    env = check(eid, req)
    priv = logged(req)
    nodes = db.list_locations(eid)
    if not priv:
        for node in nodes:
            node.pop("qr_code", None)
    maps = db.list_slam_maps(eid)
    for m in maps:
        m.pop("map_dir")
    return dict(
        env=env,
        nodes=nodes,
        edges=db.list_connections(eid),
        maps=maps,
        calibrated=db.load_indoor_map(eid).is_scale_calibrated,
        issues=problems(eid) if priv else [],
        history=db.list_history(eid) if priv else [],
        references=(
            [
                {k: r[k] for k in ("location_id", "image_id", "angle_label")}
                for r in db.list_reference_images(environment_id=eid)
            ]
            if priv
            else []
        ),
        signs=db.list_ocr_detections(eid) if priv else [],
    )


class Route(Input):
    start: str
    end: str = ""
    nearest: Literal["", "exit", "elevator", "restroom"] = ""
    accessible: bool = False
    stairs: bool = False
    algorithm: Literal["A*", "Dijkstra"] = "A*"
    avoid: list[tuple[str, str]] = Field(default_factory=list, max_length=100)


@app.post("/api/buildings/{eid}/route")
def route(eid: str, data: Route, req: Request):
    check(eid, req)
    m = db.load_indoor_map(eid)
    opts = dict(
        algorithm=data.algorithm, accessible_only=data.accessible, avoid_stairs=data.stairs, avoid_edges=set(data.avoid)
    )
    end = data.end
    if data.nearest:
        end = m.find_nearest_by_category(data.start, (data.nearest,), **opts).get("destination_id")
    plan = m.plan_route(data.start, end, **opts)
    fail(not plan["found"], plan["message"], 422)
    plan["directions"] = build_turn_instructions(m, plan["route"])
    plan.update(estimate_walking_metrics(plan["total_distance"], m.is_scale_calibrated))
    db.record_history(eid, "route", data.start, end, status="planned")
    return plan


@app.get("/api/buildings/{eid}/scene", response_class=HTMLResponse)
def scene(
    eid: str,
    req: Request,
    floor: str,
    path: str = "",
    x: float | None = None,
    y: float | None = None,
    heading: float | None = None,
):
    check(eid, req)
    model, _ = assets(db, eid, floor)
    return render_3d_map_html(
        db.load_indoor_map(eid),
        model,
        path.split(",") if path else [],
        (x, y) if x is not None and y is not None else None,
        heading,
        floor,
    )


def image(upload, limit=12):
    data = upload.file.read(limit * 1024**2 + 1)
    validate_image_upload(upload.filename or "", data, limit)
    try:
        with Image.open(io.BytesIO(data)) as raw:
            fail(raw.width * raw.height > 16_000_000, "Image resolution too high.", 413)
            return np.asarray(ImageOps.exif_transpose(raw).convert("RGB"))
    except (UnidentifiedImageError, OSError, Image.DecompressionBombError):
        raise ValueError("Unreadable image")


@app.post("/api/buildings/{eid}/frame")
def analyze(eid: str, req: Request, file: UploadFile, settings: str = Form(..., max_length=12000)):
    check(eid, req)
    return vision.process(db, eid, image(file, 3), settings)


manage = APIRouter(prefix="/api/admin", dependencies=[Depends(admin)])


class Building(Input):
    name: str = Field(min_length=1)
    building_type: str = "College / University"


@manage.post("/buildings")
def create(data: Building):
    return db.create_environment(**data.model_dump())


@manage.delete("/{eid}/building")
def remove(eid: str):
    draft(eid)
    return db.delete_environment(eid)


@manage.post("/{eid}/publish")
def publish(eid: str, value: bool):
    with db.transaction():
        if value:
            errors = problems(eid)
            fail(errors, " ".join(errors), 422)
        invalidate()
        return db.publish_environment(eid, value)


class Node(Input):
    name: str = Field(min_length=1)
    floor: str = Field(min_length=1)
    category: str
    x: float = Field(ge=-100000, le=100000)
    y: float = Field(ge=-100000, le=100000)
    qr_code: str = ""
    confirmed: bool = True


@manage.post("/{eid}/nodes")
def save_node(eid: str, data: Node, id: str = ""):
    with db.transaction():
        draft(eid)
        if id:
            old = own(db.get_location(id), eid)
            fail(old["floor"] != data.floor and old["map_id"], "Cannot move a reconstructed node to another floor.")
            return db.update_location(id, **data.model_dump())
        mid = next((m["map_id"] for m in db.list_slam_maps(eid) if m["floor"] == data.floor), "")
        return db.add_location(eid, map_id=mid, **data.model_dump())


class Edge(Input):
    source_id: str
    target_id: str
    distance: float = Field(gt=0, le=100000)
    connection_type: Literal[
        "corridor", "door", "stairs", "elevator", "ramp", "escalator", "walkway", "junction", "hallway"
    ]
    accessible: bool = True
    bidirectional: bool = True
    disabled: bool = False
    confirmed: bool = True
    notes: str = ""


@manage.post("/{eid}/edges")
def save_edge(eid: str, data: Edge):
    with db.transaction():
        draft(eid)
        a, b = [own(db.get_location(i), eid) for i in (data.source_id, data.target_id)]
        if a["floor"] != b["floor"]:
            fail(data.connection_type not in ("stairs", "elevator", "ramp", "escalator"), "Specify a floor transition.")
        if data.connection_type in ("stairs", "escalator"):
            data.accessible = False
        return db.add_connection(eid, **data.model_dump())


@manage.delete("/{eid}/items/{kind}/{id}")
def delete(eid: str, kind: Literal["nodes", "edges", "photos"], id: str):
    with db.transaction():
        draft(eid)
        get, remove = {
            "nodes": (db.get_location, db.delete_location),
            "edges": (db.get_connection, db.delete_connection),
            "photos": (db.get_reference_image, db.delete_reference_image),
        }[kind]
        own(get(id), eid)
        return remove(id)


@manage.post("/{eid}/merge")
def merge(eid: str, remove: str, keep: str):
    with db.transaction():
        draft(eid)
        a, b = [own(db.get_location(i), eid) for i in (remove, keep)]
        fail(a["floor"] != b["floor"], "Select places on the same floor.")
        return db.merge_locations(eid, remove, keep)


@manage.post("/{eid}/photos")
def reference(eid: str, id: str, file: UploadFile):
    im = image(file)
    with db.transaction():
        draft(eid)
        own(db.get_location(id), eid)
        return {"id": db.add_reference_image(id, im)["image_id"]}


@manage.post("/{eid}/sign")
def confirm(eid: str, id: str, node: str, text: str):
    with db.transaction():
        draft(eid)
        own(db.get_location(node), eid)
        fail(not any(r["ocr_id"] == id for r in db.list_ocr_detections(eid)), "Unknown sign")
        return db.confirm_ocr_detection(id, edited_text=text, nearest_node_id=node)


@manage.post("/camera")
def calibrate(files: list[UploadFile], name: str, square: float):
    fail(not 5 <= len(files) <= 20 or not 0 < square < 1, "Use 5–20 photos and a square size in metres.")
    result = calibrate_from_checkerboard_images([image(f) for f in files], square_size_m=square, camera_name=name)
    fail(not result.success, result.message)
    return db.save_camera_profile(result.intrinsics)


@manage.post("/{eid}/scale")
def scale(eid: str, mid: str, metres: float, a: str = "", b: str = ""):
    draft(eid)
    fail(not math.isfinite(metres) or not 0 < metres < 10000, "Invalid physical distance")
    own(db.get_slam_map(mid), eid)
    model = db.load_slam_map_result(mid)
    if a and b:
        nodes = [own(db.get_location(i), eid) for i in (a, b)]
        fail(any(n["map_id"] != mid for n in nodes), "Select two places on the chosen map.")
        result = calibrate_scale_two_points(*[(n["x"], n["y"]) for n in nodes], metres, model.scale_factor)
    else:
        result = detect_aruco_scale(model.keyframes, model.intrinsics, metres, current_scale=model.scale_factor)
    fail(not result.success, result.message)
    apply_scale_to_map(model, result.scale_factor)
    with db.transaction():
        draft(eid)
        db.update_slam_map_scale(mid, model, result.method)
    return {"message": result.message}


@manage.get("/{eid}/backup")
def backup(eid: str, kind: Literal["json", "zip"] = "zip"):
    return Response(
        db.create_backup_zip(eid) if kind == "zip" else db.export_environment_json(eid),
        media_type="application/" + kind,
    )


@manage.post("/restore")
def restore(file: UploadFile):
    data = file.file.read()
    try:
        with db.transaction():
            env = (
                db.import_backup_zip(data)
                if data.startswith(b"PK")
                else db.import_environment_json(data.decode("utf8"))
            )
            return db.publish_environment(env["environment_id"], False)
    except (KeyError, TypeError, zipfile.BadZipFile, cv2.error, OSError) as exc:
        raise ValueError("Incomplete or invalid map archive") from exc


@manage.post("/{eid}/video")
def video(eid: str, file: UploadFile, floor: str, camera: str = "", ocr: bool = False, marker: float = 0):
    draft(eid)
    fail(not floor.strip() or any(m["floor"] == floor for m in db.list_slam_maps(eid)), "Use a new floor name.")
    fail(any(j["status"] in ("queued", "running") for j in jobs.list_jobs()), "Another mapping task is running.", 409)
    fail(file.size is None or file.size > 500 * 1024**2, "Maximum video size is 500 MB.", 413)
    name = validate_video_upload(file.filename or "", file.file.read(128))
    file.file.seek(0)
    VIDEOS_DIR.mkdir(exist_ok=True, parents=True)
    dest = VIDEOS_DIR / (secrets.token_hex(16) + Path(name).suffix)
    with dest.open("wb") as out:
        shutil.copyfileobj(file.file, out)
    vid = db.record_walkthrough_video(eid, name, dest, file.size / 1024**2)

    def task(report, cancel):
        try:
            result = run_video_to_map_pipeline(
                db,
                eid,
                dest,
                floor=floor,
                camera_id=camera,
                aruco_marker_size_m=marker,
                run_ocr=ocr,
                progress_cb=report,
                cancel_event=cancel,
            )
            invalidate()
            db.update_walkthrough_video_status(vid["video_id"], "ready")
            return {k: v for k, v in result.items() if k != "map"}
        except Exception:
            db.update_walkthrough_video_status(vid["video_id"], "failed")
            raise

    return {"id": jobs.submit(f"Map {floor}", task)}


@manage.get("/jobs/{id}")
def job(id: str):
    return jobs.get(id)


@manage.delete("/jobs/{id}")
def cancel(id: str):
    return jobs.cancel(id)


app.include_router(manage)
dist = BASE_DIR / "web" / "dist"
if dist.is_dir():
    app.mount("/", StaticFiles(directory=dist, html=True), name="website")
