from fetat.domain.routing_rules import BAD_SEGEBERG, pick_waypoints_by_country, waypoints_label

JYLHA, DELTA, HAMBURG = (53.8995, 10.8063), (53.7379, 9.9844), (53.5408, 10.0251)


def wps(a, b):
    return pick_waypoints_by_country("DE", a[0], a[1], "DE", b[0], b[1])


def test_jylha_delta_both_ways():
    assert wps(JYLHA, DELTA) == [BAD_SEGEBERG] == wps(DELTA, JYLHA)
    assert waypoints_label(wps(JYLHA, DELTA)) == "через Bad Segeberg"


def test_other_pairs_untouched():
    assert wps(JYLHA, HAMBURG) is None
    assert wps(HAMBURG, DELTA) is None
