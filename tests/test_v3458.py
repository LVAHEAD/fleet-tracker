"""v3.458: таргет по имени объекта Mapon (нет в адресной базе) и добавление адреса в лист «Адреса»."""
import unittest
from unittest import mock

from fetat.domain import points
from fetat.services import address_edit
from fetat.services.address_edit import AddressEditError, add_address

DAX = {"name": "LAD - FR Dax parking (TNT apprvd) TRAVIS", "c": (43.71312, -1.23033), "poly": [], "bbox": (0, 0, 0, 0), "gid": ""}
HEAD = ["Name", "Alias", "Country", "GPS", "Full address", "Type", "Open", "Notes", "Client", "Supplier"]


class MaponFallback(unittest.TestCase):
    def test_find_by_name_exact(self):
        with mock.patch.object(points, "MAPON_API_KEY", "k"), mock.patch.object(points, "mapon_objects", return_value=[DAX]):
            self.assertIs(points.find_mapon_object_by_name("lad - fr dax parking (tnt apprvd) travis"), DAX)
            self.assertIsNone(points.find_mapon_object_by_name("LAD - FR Dax parking"))
            self.assertIsNone(points.find_mapon_object_by_name(""))

    def test_two_objects_same_name_is_none(self):
        with mock.patch.object(points, "MAPON_API_KEY", "k"), mock.patch.object(points, "mapon_objects", return_value=[DAX, dict(DAX)]):
            self.assertIsNone(points.find_mapon_object_by_name(DAX["name"]))

    def test_fleet_target_uses_zone_center(self):
        with mock.patch.object(points, "MAPON_API_KEY", "k"), mock.patch.object(points, "mapon_objects", return_value=[DAX]), \
                mock.patch.object(points, "find_address", return_value=None):
            t = points.resolve_fleet_target(DAX["name"], [], None)
        self.assertEqual((t["lat"], t["lng"]), (43.71312, -1.23033))
        self.assertEqual(t["target_mapon"], DAX["name"])


class AddAddress(unittest.TestCase):
    def run_add(self, fields, existing=(), values=None):
        values = values or [HEAD, ["Alpha", "", "ES", "36.7, -2.6", "", "load", "", "", "", ""]]
        written = []
        new_item = {"row": len(values) + 1, "name": fields.get("name", "")}
        with mock.patch.object(address_edit, "read_sheet_values", return_value=values), \
                mock.patch.object(address_edit, "write_cells", side_effect=lambda sheet, cells: written.extend(cells)), \
                mock.patch.object(address_edit, "get_addresses", side_effect=[list(existing), [new_item]]):
            res = add_address(fields)
        return res, written

    def test_appends_row_after_last(self):
        res, written = self.run_add({"name": "Dax", "country": "fr", "gps": "43.71312,-1.23033"})
        self.assertEqual(sorted(written), [("A3", "Dax"), ("C3", "FR"), ("D3", "43.71312, -1.23033")])
        self.assertEqual(res["row"], 3)

    def test_required_fields(self):
        for bad in ({"name": "X", "country": "FR"}, {"name": "X", "gps": "43.7, -1.2"}, {"country": "FR", "gps": "43.7, -1.2"}):
            with self.assertRaises(AddressEditError):
                self.run_add(bad)

    def test_duplicate_name_is_conflict(self):
        with self.assertRaises(AddressEditError) as cm:
            self.run_add({"name": "alpha", "country": "ES", "gps": "36.7, -2.6"}, existing=[{"name": "Alpha", "alias": "", "row": 2}])
        self.assertEqual(cm.exception.code, 409)


if __name__ == "__main__":
    unittest.main()
