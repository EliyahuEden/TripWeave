from datetime import UTC, date, datetime
from itertools import permutations

import pytest

from tripweave.intercity import Estimate, route_orders


@pytest.mark.parametrize("keep_endpoints", [False, True])
def test_intercity_orders_match_exhaustive_search_with_one_way_missing_edges(keep_endpoints):
    names = list("ABCDEF")
    edges = {}
    for origin, destination in permutations(names, 2):
        minutes = (ord(origin) * 17 + ord(destination) * 23) % 211
        if minutes % 5 != 0:
            edges[origin, destination] = Estimate(
                origin=origin, destination=destination, minutes=minutes + 1, mode="train", source="Test fixture",
                checked_on=date(2026, 12, 1), valid_through=date(2026, 12, 2),
                recorded_at=datetime(2026, 12, 1, tzinfo=UTC),
            )
    exhaustive = []
    for option in permutations(names):
        if list(option) == names or keep_endpoints and (option[0], option[-1]) != (names[0], names[-1]):
            continue
        legs = list(zip(option, option[1:]))
        if all(leg in edges for leg in legs):
            exhaustive.append((sum(edges[leg].minutes for leg in legs), option))
    actual = route_orders(names, edges, keep_endpoints)
    assert [(row.total_minutes, tuple(row.cities)) for row in actual] == sorted(exhaustive)[:3]
    assert all(list(zip(row.cities, row.cities[1:])) == [(leg.origin, leg.destination) for leg in row.legs] for row in actual)
    assert len({row.id for row in actual}) == len(actual)
    assert route_orders(names, {}, keep_endpoints) == []
