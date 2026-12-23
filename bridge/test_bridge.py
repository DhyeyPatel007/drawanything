"""Unit tests for the DrawAnything OS bridge protocol handler.

Run: python -m unittest discover -s bridge -p 'test_*.py'
(On non-Windows the bridge is dry-run, so importing it is side-effect
free apart from a banner print.)
"""

import importlib.util
import math
import pathlib
import unittest

_spec = importlib.util.spec_from_file_location(
    "drawanything_bridge", pathlib.Path(__file__).with_name("drawanything_bridge.py")
)
bridge = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(bridge)


class BridgeHandleTest(unittest.TestCase):
    def setUp(self):
        self.calls = []
        self._orig = (bridge.do_vol, bridge.do_keydown, bridge.do_keyup)
        bridge.do_vol = lambda v: self.calls.append(("vol", v))
        bridge.do_keydown = lambda k: self.calls.append(("keydown", k))
        bridge.do_keyup = lambda k: self.calls.append(("keyup", k))

    def tearDown(self):
        bridge.do_vol, bridge.do_keydown, bridge.do_keyup = self._orig

    def test_non_finite_and_bool_volume_refused(self):
        # NaN/Infinity arrive via json.loads literals; the old clamp
        # turned NaN into max volume and True into full volume.
        for v in (math.nan, math.inf, -math.inf, True, False, "0.5", None):
            self.assertFalse(bridge.handle({"t": "vol", "v": v}), f"v={v!r}")
        self.assertEqual(self.calls, [])

    def test_finite_volume_accepted(self):
        self.assertTrue(bridge.handle({"t": "vol", "v": 0.5}))
        self.assertTrue(bridge.handle({"t": "vol", "v": 1}))
        self.assertEqual(self.calls, [("vol", 0.5), ("vol", 1)])

    def test_held_keys_tracked_and_released_on_disconnect(self):
        held = set()
        self.assertTrue(bridge.handle({"t": "keydown", "key": "W"}, held))
        self.assertTrue(bridge.handle({"t": "keydown", "key": "A"}, held))
        self.assertTrue(bridge.handle({"t": "keyup", "key": "A"}, held))
        self.assertEqual(held, {"W"})
        bridge.release_held(held)  # what on_client's finally does
        self.assertEqual(held, set())
        self.assertEqual(
            self.calls,
            [("keydown", "W"), ("keydown", "A"), ("keyup", "A"), ("keyup", "W")],
        )

    def test_rogue_messages_refused(self):
        held = set()
        self.assertFalse(bridge.handle({"t": "keydown", "key": "F13"}, held))
        self.assertFalse(bridge.handle({"t": "key", "key": "rm"}, held))
        self.assertFalse(bridge.handle({"t": "exec", "cmd": "calc"}, held))
        self.assertEqual(held, set())
        self.assertEqual(self.calls, [])


if __name__ == "__main__":
    unittest.main()
