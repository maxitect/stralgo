from fastapi.testclient import TestClient

from learner.app import create_app
from learner.machine import memory_bytes, processors

from .test_score import reader


def test_the_limits_of_the_control_group_win_over_the_host(tmp_path):
    (tmp_path / "cpu.max").write_text("150000 100000\n")
    (tmp_path / "memory.max").write_text(str(4 * 2**30))
    assert processors(tmp_path) == 1.5
    assert memory_bytes(tmp_path) == 4 * 2**30


def test_no_limit_leaves_what_the_host_has(tmp_path):
    (tmp_path / "cpu.max").write_text("max 100000\n")
    (tmp_path / "memory.max").write_text("max\n")
    assert processors(tmp_path) >= 1
    assert memory_bytes(tmp_path) > 0


def test_health_names_the_machine():
    found = TestClient(create_app(reader)).get("/health").json()
    assert found["status"] == "ok" and found["device"] == "cpu" and len(found["version"]) == 64


def test_the_check_runs_a_trial_on_made_up_rows():
    client = TestClient(create_app(reader))
    found = client.get("/machine", params={"model": "stand-in", "min_memory_bytes": 0}).json()
    assert found["trial"]["fit_seconds"] > 0 and found["trial"]["block_seconds"] > 0
    assert found["error"] is None and found["gpu"] is None


def test_too_little_memory_runs_no_trial(monkeypatch):
    def loaded(*_):
        raise AssertionError("the model was loaded")

    monkeypatch.setattr("learner.machine.trial", loaded)
    client = TestClient(create_app(reader))
    found = client.get("/machine", params={"model": "tabpfn-open", "min_memory_bytes": 2**60}).json()
    assert found["trial"] is None and found["error"] is None


def test_the_check_refuses_an_unknown_model():
    client = TestClient(create_app(reader))
    assert client.get("/machine", params={"model": "other", "min_memory_bytes": 0}).status_code == 400


def test_the_catalogue_is_read_again_when_the_vectors_change():
    reads = []
    stamps = iter(["a", "a", "b"])

    def counting(model):
        reads.append(model)
        return reader(model)

    client = TestClient(create_app(counting, stamp=lambda _: next(stamps)))
    body = {
        "model": "stand-in",
        "embeddingModel": "invented",
        "dimensions": 0,
        "rows": [
            {"titleId": "tt0000001", "liked": True, "weight": 1.0},
            {"titleId": "tt0000021", "liked": False, "weight": 1.0},
        ],
        "candidates": ["tt0000002"],
    }
    for _ in range(3):
        assert client.post("/score", json=body).status_code == 200
    assert len(reads) == 2
