"""НекстБилд: ↻ у строки обновляет открытый ⏱ (карту и км) для той же машины."""
import unittest

from tests.appjs import APP_JS


class EcResync(unittest.TestCase):
    def test_refresh_button_resyncs_calc(self):
        js = APP_JS
        self.assertIn("function ecResync(id)", js)
        self.assertIn("Promise.resolve(calcRow(id)).finally(() => ecResync(id))", js)
        self.assertIn("window.etaCalcUnit !== row.unit", js)       # только если ⏱ работает с этой машиной
        self.assertIn("ecLast = { id, k: k != null ? k : null }", js)   # точка (k), выбранная в ⏱, сохраняется


if __name__ == "__main__":
    unittest.main()
