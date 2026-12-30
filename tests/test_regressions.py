import tempfile
import unittest
from pathlib import Path

import numpy as np
from modules.indoor_map import IndoorMap
from modules.guidance import evaluate_live_navigation_progress
from modules.realtime_nav import RealtimeNavigationController
from modules.storage import StorageManager
from modules.scale import apply_scale_to_map
from modules.map_builder import generate_navigation_graph
from tests.test_slam_and_scale import _make_synthetic_map


class NavigationRegressions(unittest.TestCase):
    def setUp(self):
        self.m = IndoorMap(is_scale_calibrated=True)
        for key, x, y in [("a", 0, 0), ("b", 20, 0), ("c", 20, 10)]:
            self.m.add_location(key, key, x=x, y=y)
        self.m.connect("a", "b", 20, "stairs")
        self.m.connect("b", "c", 10)
        self.m.connect("a", "c", 40)

    def test_distance_and_node_snap(self):
        for x in (0, 9, 11, 17):
            r = evaluate_live_navigation_progress(self.m, ["a", "b"], "b", [x, 0, 0], "b" if x > 10 else "a")
            self.assertEqual(r["remaining_distance"], 20 - x)
            self.assertEqual(r["status"], "on_route")
        self.assertEqual(evaluate_live_navigation_progress(self.m, ["a", "b"], "b", [0, 9, 0], "a")["status"], "lost")

    def test_lost_and_preference_change(self):
        c = RealtimeNavigationController(self.m, "c")
        c.set_anchor_plan("a")
        c.update_routing_target("c", avoid_stairs=True)
        self.assertEqual(c.get_snapshot()["plan"]["route"], ["a", "c"])
        state = c.process_frame(np.zeros((320, 480, 3), np.uint8), force=True)
        self.assertEqual(state["route_status"], "lost")
        self.assertEqual(state["safety"]["severity"], "unknown")
        self.assertIsNone(state["remaining_distance"])

    def test_floors_scale_and_restore(self):
        with tempfile.TemporaryDirectory() as tmp:
            s = StorageManager(*[Path(tmp) / str(i) for i in range(6)])
            e = s.create_environment("College")["environment_id"]
            for f in ("G", "1"):
                a = _make_synthetic_map()
                graph = generate_navigation_graph(a, floor=f)
                mid = s.save_slam_map(e, f, a)["map_id"]
                ids = s.save_auto_graph(e, mid, graph)
                self.assertIn(s.load_slam_map_result(mid).keyframes[0].node_id, ids.values())
            edges = s.list_connections(e)
            self.assertEqual(len(edges), 2 * len(graph["connections"]))
            apply_scale_to_map(a, 2)
            s.update_slam_map_scale(mid, a, "manual")
            self.assertFalse(s.load_indoor_map(e).is_scale_calibrated)
            for edge in edges:
                self.assertAlmostEqual(
                    s.get_connection(edge["connection_id"])["distance"],
                    edge["distance"] * (2 if edge["source_id"] in ids.values() else 1),
                )
            s.toggle_connection_disabled(edges[0]["connection_id"], True)
            s.add_reference_image(edges[0]["source_id"], np.zeros((60, 60, 3), np.uint8))
            restored = s.import_backup_zip(s.create_backup_zip(e))["environment_id"]
            self.assertEqual(len(s.list_reference_images(environment_id=restored)), 1)
            self.assertTrue(any(c["disabled"] and not c["confirmed"] for c in s.list_connections(restored)))
