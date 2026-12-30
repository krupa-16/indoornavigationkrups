import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import cv2
import numpy as np
from fastapi.testclient import TestClient

import app
from modules.storage import StorageManager
from tests.test_localization import _make_textured_scene


class TestApi(unittest.TestCase):
    def setUp(self):
        root = tempfile.TemporaryDirectory()
        self.addCleanup(root.cleanup)
        self.db = StorageManager(*[Path(root.name) / str(i) for i in range(6)])
        self.db.create_user("admin", "test-user-password", "admin")
        self.enterContext(patch.object(app, "StorageManager", return_value=self.db))
        self.c = self.enterContext(TestClient(app.app, headers={"x-indnav": "1"}))

    def post(self, url, **data):
        r = self.c.post("/api/" + url, json=data)
        self.assertEqual(r.status_code, 200, r.text)
        return r.json()

    def build(self):
        self.post("login", username="admin", password="test-user-password")
        self.eid = self.post("admin/buildings", name="Campus")["environment_id"]
        self.base = "admin/" + self.eid + "/"
        self.a, self.b = [
            self.post(self.base + "nodes", name=k, floor="G", x=x, y=0, category=cat, qr_code="code" + k)["location_id"]
            for k, x, cat in (("A", 0, "Entrance / Exit"), ("B", 20, "Room"))
        ]
        self.post(self.base + "edges", source_id=self.a, target_id=self.b, distance=20, connection_type="corridor")
        self.url = "buildings/" + self.eid

    def test_publication_and_auth(self):
        self.assertEqual(self.c.post("/api/admin/buildings", json={"name": "x"}).status_code, 401)
        self.build()
        self.assertEqual(self.c.get("/api/" + self.url).json()["issues"], [])
        self.post("logout")
        self.assertEqual(self.c.get("/api/" + self.url).status_code, 404)
        self.post("login", username="admin", password="test-user-password")
        self.post(self.base + "publish?value=true")
        self.assertEqual(self.c.delete("/api/" + self.base + "items/nodes/" + self.a).status_code, 409)
        self.post("logout")
        self.assertEqual(self.post(self.url + "/route", start=self.a, end=self.b)["total_distance"], 20)
        self.assertNotIn("qr_code", self.c.get("/api/" + self.url).json()["nodes"][0])
        self.assertIn("THREE.PerspectiveCamera", self.c.get("/api/" + self.url + "/scene?floor=G").text)

    def frame(self, image):
        r = self.c.post(
            "/api/" + self.url + "/frame",
            data={"settings": json.dumps(dict(stream="a" * 16, floor="G", start=self.a, end=self.b))},
            files={"file": ("frame.png", cv2.imencode(".png", image)[1].tobytes(), "image/png")},
        )
        self.assertEqual(r.status_code, 200, r.text)
        return r.json()

    def test_qr_and_loss(self):
        self.build()
        qr = cv2.QRCodeEncoder_create().encode("codeB")
        im = cv2.resize(np.pad(qr, 6, constant_values=255), (480, 480), interpolation=cv2.INTER_NEAREST)
        self.assertEqual(self.frame(im)["status"], "confirm")
        self.assertEqual(self.frame(im)["status"], "arrived")
        lost = self.frame(np.zeros_like(im))
        self.assertEqual(lost["status"], "lost")
        self.assertEqual(lost["severity"], "unknown")

    def test_reference(self):
        self.build()
        im = _make_textured_scene(7)
        self.db.add_reference_image(self.a, im)
        hit = self.frame(cv2.cvtColor(im, cv2.COLOR_RGB2BGR))
        self.assertEqual(hit["mode"], "reference")
        self.assertEqual(hit["node"], self.a)
