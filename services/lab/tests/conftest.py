import pytest
from fastapi.testclient import TestClient
from lab_app.api import create_app
from lab_app.settings import LabSettings


@pytest.fixture
def settings(tmp_path):
    return LabSettings(data=tmp_path / "lab", lease_seconds=4)


@pytest.fixture
def app(settings):
    return create_app(settings)


@pytest.fixture
def client(app):
    with TestClient(app) as value:
        yield value
