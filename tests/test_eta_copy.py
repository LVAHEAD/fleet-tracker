"""НекстБилд: клик по времени ETA в ячейке копирует его в буфер."""
import unittest

from tests.appjs import APP_JS


class EtaCopy(unittest.TestCase):
    def test_click_copies_eta_time(self):
        self.assertIn("function copyEtaTime(el)", APP_JS)
        self.assertIn('.eta-cell .eta-tacho, .eta-cell .eta-x-t, .eta-cell .eta-arr', APP_JS)
        self.assertIn("navigator.clipboard.writeText(text)", APP_JS)
        self.assertIn('"Скопировано: " + text', APP_JS)


if __name__ == "__main__":
    unittest.main()
