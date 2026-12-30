"""Exercise video upload -> PyCOLMAP -> graph -> restore -> unseen frame on synthetic parallax."""

import os
import secrets
import tempfile
import time
from pathlib import Path
import sys

import numpy as np
import cv2
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
rng = np.random.default_rng(123)
img = rng.integers(0, 256, (480, 1200, 3), np.uint8)
img = cv2.GaussianBlur(img, (3, 3), 0.7)


def frame(i):
    return np.vstack(
        [img[j * 160 : (j + 1) * 160, int(i * s) : int(i * s) + 640] for j, s in enumerate([8, 12, 18])]
    ).copy()


def run(t):
    os.environ["INDNAV_DATA"] = t
    password = secrets.token_hex(20)
    os.environ["INDNAV_ADMIN_PASSWORD"] = password
    os.environ["INDNAV_ADMIN_USER"] = "testadmin"
    os.environ["INDNAV_HOSTS"] = "testserver"
    import app

    path = t + "/synthetic.avi"
    w = cv2.VideoWriter(path, cv2.VideoWriter_fourcc(*"MJPG"), 4, (640, 480))
    for i in range(12):
        w.write(frame(2 * i))
    w.release()
    with TestClient(app.app, base_url="https://testserver", headers={"x-indnav": "1"}) as c:
        c.post("/api/login", json={"username": "testadmin", "password": password}).raise_for_status()
        eid = c.post("/api/admin/buildings", json={"name": "Hall"}).raise_for_status().json()["environment_id"]
        url = "/api/admin/" + eid
        job = (
            c.post(url + "/video?floor=Ground", files={"file": ("video.avi", Path(path).read_bytes(), "video/avi")})
            .raise_for_status()
            .json()["id"]
        )
        for _ in range(240):
            r = c.get("/api/admin/jobs/" + job).json()
            if r["status"] not in ("queued", "running"):
                break
            time.sleep(1)
        assert r["status"] == "completed", r
        print(r["result"])
        data = c.get(url + "/backup").raise_for_status().content
        restored = (
            c.post("/api/admin/restore", files={"file": ("map.zip", data)}).raise_for_status().json()["environment_id"]
        )
        detail = c.get("/api/buildings/" + restored).raise_for_status().json()
        assert len(detail["nodes"]) == r["result"]["nodes_created"] >= 2
        out = (
            c.post(
                "/api/buildings/" + restored + "/frame",
                data={"settings": '{"floor":"Ground","stream":"test_123456789"}'},
                files={"file": ("query.png", cv2.imencode(".png", frame(5))[1].tobytes(), "image/png")},
            )
            .raise_for_status()
            .json()
        )
        print(out)
        assert out["mode"] == "PnP" and out["node"] in {n["location_id"] for n in detail["nodes"]}


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as t:
        run(t)
