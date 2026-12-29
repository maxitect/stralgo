import json

import numpy as np
import pytest
from fastapi.testclient import TestClient

from learner.app import create_app
from learner.vectors import Catalogue

TITLES = [f"tt{n:07d}" for n in range(1, 41)]
# The first half points one way along the first axis, the second half the other
VECTORS = np.random.default_rng(0).standard_normal((40, 8)).astype(np.float32)
VECTORS[:20, 0] += 4
VECTORS[20:, 0] -= 4


def reader(embedding_model):
    if embedding_model != "invented":
        return [], np.empty((0, 0), dtype=np.float32)
    return TITLES, VECTORS


@pytest.fixture
def client():
    return TestClient(create_app(reader))


def request(**changes):
    rows = [{"titleId": t, "liked": True, "weight": 1.0} for t in TITLES[:6]]
    rows += [{"titleId": t, "liked": False, "weight": 0.5} for t in TITLES[20:26]]
    return {
        "model": "stand-in",
        "embeddingModel": "invented",
        "dimensions": 0,
        "rows": rows,
        "candidates": [TITLES[30], TITLES[10], TITLES[31]],
        **changes,
    }


def test_health(client):
    assert client.get("/health").status_code == 200


@pytest.mark.parametrize("dimensions", [0, 4])
def test_a_value_for_every_candidate_in_the_order_asked(client, dimensions):
    reply = client.post("/score", json=request(dimensions=dimensions))
    assert reply.status_code == 200
    values = reply.json()["values"]
    assert [value["titleId"] for value in values] == request()["candidates"]
    assert values[1]["value"] > 0.5 > values[0]["value"]


def test_equal_rows_in_another_order_give_equal_values(client):
    turned = request(rows=request()["rows"][::-1])
    assert client.post("/score", json=turned).json() == client.post("/score", json=request()).json()


def test_no_candidate_has_no_value(client):
    assert client.post("/score", json=request(candidates=[])).json() == {"values": []}


def row(title, liked=True, weight=1.0):
    return {"titleId": title, "liked": liked, "weight": weight}


@pytest.mark.parametrize(
    "changes, sentence",
    [
        ({"model": "other"}, "unknown model"),
        ({"embeddingModel": "other"}, "no vector of other"),
        ({"candidates": ["tt9999999"]}, "no vector of invented"),
        ({"rows": request()["rows"] + [row(TITLES[0])]}, "twice among the rows"),
        ({"candidates": [TITLES[30], TITLES[30]]}, "twice among the candidates"),
        ({"candidates": [TITLES[0]]}, "both a row and a candidate"),
        ({"rows": [row(TITLES[0])]}, "at least one liked row and at least one other"),
        ({"rows": [row(TITLES[0], liked=False)]}, "at least one liked row and at least one other"),
        ({"rows": [row(TITLES[0], weight=0), row(TITLES[20], liked=False)]}, "finite number above 0"),
        ({"rows": [row(TITLES[0], weight=-1), row(TITLES[20], liked=False)]}, "finite number above 0"),
        ({"rows": [row(TITLES[0], weight=float("nan")), row(TITLES[20], liked=False)]}, "finite number above 0"),
        ({"rows": [row(TITLES[0], weight=float("inf")), row(TITLES[20], liked=False)]}, "finite number above 0"),
        ({"rows": [row(TITLES[0], weight="1"), row(TITLES[20], liked=False)]}, "rows.0.weight"),
        ({"dimensions": 9}, "dimensions must be from 0 to 8"),
        ({"dimensions": -1}, "dimensions must be from 0 to 8"),
    ],
)
def test_it_refuses_with_a_sentence(client, changes, sentence):
    # `json.dumps` writes NaN and Infinity, which a JSON reply could not carry
    reply = client.post("/score", content=json.dumps(request(**changes)), headers={"content-type": "application/json"})
    assert reply.status_code == 400
    assert sentence in reply.json()["error"]
    assert client.post("/score", json=request()).status_code == 200


def test_version_2_takes_500_features_at_most():
    wide = np.random.default_rng(0).standard_normal((600, 768)).astype(np.float32)
    titles = [f"tt{n:07d}" for n in range(600)]
    client = TestClient(create_app(lambda _: (titles, wide)))
    body = request(model="tabpfn-open", rows=[row(titles[0]), row(titles[1], liked=False)], candidates=titles[2:4])
    for dimensions in (0, 501):
        reply = client.post("/score", json={**body, "dimensions": dimensions})
        assert reply.status_code == 400
        assert "at most 500 features" in reply.json()["error"]


def test_components_are_those_of_the_unit_vectors_in_title_order():
    one = Catalogue(TITLES, VECTORS)
    other = Catalogue(TITLES[::-1], VECTORS[::-1] * 3)
    np.testing.assert_allclose(np.linalg.norm(one.features(0), axis=1), 1, rtol=1e-6)
    np.testing.assert_allclose(one.features(3), other.features(3), atol=1e-5)
    assert one.features(3).shape == (40, 3)
    assert one.features(3) is one.features(3)
