import json
import threading
from urllib.parse import parse_qs, urlsplit

import pytest
from board_engineering import supplier_bom
from board_engineering.supplier_bom import (
    MAX_RESPONSE_BYTES,
    MouserClient,
    SupplierUnavailable,
    observe_bom,
)

KEY = "test-key-not-a-production-credential"


class Response:
    def __init__(self, *, status=200, json_body=None, raw=None, retry_after=None):
        self.status = status
        self.raw = raw if raw is not None else json.dumps(json_body).encode()
        self.retry_after = retry_after

    def getheader(self, name):
        assert name == "Retry-After"
        return self.retry_after

    def read(self, size):
        assert size == MAX_RESPONSE_BYTES + 1
        return self.raw[:size]


class ControlledTransport:
    sock = None

    def __init__(self, *responses):
        self.responses = iter(responses)
        self.requests = []
        self.waits = []
        self.closed = 0

    def request(self, method, target, *, body, headers):
        self.requests.append((method, target, json.loads(body), headers))

    def connect(self, *, timeout=None):
        if timeout is not None:
            assert 0 < timeout <= 3.0
        return self

    def getresponse(self):
        response = next(self.responses)
        if isinstance(response, Exception):
            raise response
        return response

    def close(self):
        self.closed += 1

    def client(self):
        return MouserClient(self.connect, sleep=self.waits.append, clock=lambda: 0.0)


def part(ref, mpn):
    return {"reference": ref, "manufacturer_part_number": mpn}


def provider_response(*rows, count=None):
    return Response(
        json_body={
            "Errors": [],
            "SearchResults": {
                "NumberOfResult": len(rows) if count is None else count,
                "Parts": rows,
            },
        }
    )


def offer(**changes):
    return {
        "ManufacturerPartNumber": "STM32F030K6T6TR",
        "Manufacturer": "STMicroelectronics",
        "MouserPartNumber": "511-STM32F030K6T6TR",
        "Availability": "6,302 In Stock",
        "AvailabilityInStock": "6,302",
        "Min": "5",
        "Mult": 10,
        "LeadTime": "8 Weeks",
        "PriceBreaks": [
            {"Quantity": 10, "Currency": "EUR", "RawPrice": 1.15, "Price": "1,15 €"},
            {"Quantity": 1, "Currency": "USD", "RawPrice": 1.82, "Price": "$1.82"},
        ],
        "ProductDetailUrl": f"https://www.mouser.com/ProductDetail/test?apiKey={KEY}#tracking",
        **changes,
    }


def test_exact_mpn_grouping_sends_only_numbers_and_retains_supplier_evidence():
    http = ControlledTransport(
        provider_response(
            offer(ManufacturerPartNumber="stm32f030k6t6tr"),
            offer(ManufacturerPartNumber="STM32F030K6T6"),
            offer(ManufacturerPartNumber="STM32-F030K6T6TR"),
            offer(ManufacturerPartNumber="STM32F030K6T6TR", MouserPartNumber="511-R"),
        )
    )
    report = observe_bom(
        [
            part("U2", "STM32F030K6T6TR"),
            part("U1", "stm32f030k6t6tr"),
            part("H1", None),
        ],
        design_revision="local-only-r1",
        board_quantity=3,
        api_key=KEY,
        client=http.client(),
    )
    assert len(http.requests) == http.closed == 1
    method, target, body, headers = http.requests[0]
    assert method == "POST"
    assert headers["Accept"] == "application/json"
    assert body == {
        "SearchByPartRequest": {
            "mouserPartNumber": "STM32F030K6T6TR",
            "partSearchOptions": "Exact",
        }
    }
    url = urlsplit(target)
    assert url.path == "/api/v1/search/partnumber"
    assert parse_qs(url.query) == {"apiKey": [KEY]}
    assert report["status"] == "complete" and report["observed_at"].endswith("+00:00")
    assert KEY not in json.dumps(report)
    assert report["parts_without_searchable_mpn"] == []
    assert report["excluded_non_bom_references"] == ["H1"]
    line = report["lines"][0]
    assert line["required_quantity"] == 6 and line["status"] == "matched"
    assert line["references"] == ["U2", "U1"]
    assert len(line["supplier_offers"]) == 2
    result = line["supplier_offers"][0]
    assert result["stock_quantity"] == 6302
    assert result["minimum_order_quantity"] == 5 and result["order_multiple"] == 10
    assert result["product_url"] == "https://www.mouser.com/ProductDetail/test"
    assert result["price_breaks"] == [
        {
            "minimum_quantity": 10,
            "currency": "EUR",
            "unit_price": "1.15",
            "supplier_display_price": "1,15 €",
        },
        {
            "minimum_quantity": 1,
            "currency": "USD",
            "unit_price": "1.82",
            "supplier_display_price": "$1.82",
        },
    ]


def test_reports_explicit_zero_but_does_not_infer_stock_or_price():
    http = ControlledTransport(
        provider_response(
            offer(
                AvailabilityInStock="factory order",
                Min="",
                Mult=False,
                ProductDetailUrl="https://mouser.com.attacker.invalid/listing",
                PriceBreaks=[{"Quantity": 1, "Currency": "EUR", "Price": "1.234,56 €"}],
            ),
            offer(AvailabilityInStock=0, MouserPartNumber="511-R"),
        )
    )
    report = observe_bom(
        [part("U1", "STM32F030K6T6TR")],
        design_revision="r1",
        api_key=KEY,
        client=http.client(),
    )
    unknown, empty = report["lines"][0]["supplier_offers"]
    assert (
        unknown["stock_quantity"]
        is unknown["minimum_order_quantity"]
        is unknown["order_multiple"]
        is None
    )
    assert unknown["product_url"] is None
    assert unknown["price_breaks"][0]["unit_price"] is None
    assert empty["stock_quantity"] == 0


def test_retries_transient_network_and_http_authorization_stops_future_queries():
    http = ControlledTransport(
        OSError(f"connection might contain {KEY}"),
        provider_response(),
        Response(status=401),
    )
    report = observe_bom(
        [part(str(index), f"REF-{index:02d}") for index in range(12)],
        design_revision="r1",
        api_key=KEY,
        client=http.client(),
    )
    assert len(http.requests) == http.closed == 3 and http.waits == [0.25]
    assert report["status"] == "partial"
    assert [line["status"] for line in report["lines"]] == ["not_found"] * 5 + [
        "unavailable"
    ] * 7
    assert {line["reason"] for line in report["lines"][5:]} == {
        "provider_authentication_failed"
    }
    assert KEY not in json.dumps(report)


@pytest.mark.parametrize(
    ("http_response", "public_reason"),
    [
        (Response(status=429, retry_after="1"), "provider_rate_limited"),
        (Response(status=503, retry_after="120"), "provider_temporarily_unavailable"),
        (Response(status=307), "provider_http_error"),
        (Response(raw=b"{" * (MAX_RESPONSE_BYTES + 1)), "oversized_provider_response"),
        (Response(raw=b'{"invalid'), "invalid_provider_response"),
        (
            Response(json_body={"Errors": [{"Message": f"denied: {KEY}"}]}),
            "provider_rejected_search",
        ),
    ],
)
def test_failures_are_distinguished_from_stock_and_redact_upstream(
    http_response, public_reason
):
    http = ControlledTransport(http_response)
    report = observe_bom(
        [part("U1", "STM32F030K6T6TR")],
        design_revision="r1",
        api_key=KEY,
        client=http.client(),
    )
    assert report["status"] == "unavailable"
    assert report["lines"][0]["reason"] == public_reason
    assert report["lines"][0]["supplier_offers"] == [] and report["observed_at"] is None
    assert KEY not in json.dumps(report)
    assert http.closed == 1 and not http.waits


def test_truncated_result_does_not_infer_exact_match_absence():
    http = ControlledTransport(provider_response(offer(), count=55))
    report = observe_bom(
        [part("U1", "STM32F030K6T6TR"), part("U2", "STM32F030K6T6")],
        design_revision="r1",
        api_key=KEY,
        client=http.client(),
    )
    assert report["status"] == "partial"
    assert [line["status"] for line in report["lines"]] == ["incomplete", "matched"]
    assert {line["reason"] for line in report["lines"]} == {"result_limit"}


def test_unconfigured_and_invalid_bom_never_contact_mouser():
    http = ControlledTransport()
    with pytest.raises(SupplierUnavailable, match="supplier_not_configured"):
        observe_bom(
            [part("U1", "STM32")],
            design_revision="r1",
            api_key="",
            client=http.client(),
        )
    with pytest.raises(ValueError, match="repeated reference"):
        observe_bom(
            [part("U1", "STM32"), part("U1", "STM32")],
            design_revision="r1",
            api_key=KEY,
            client=http.client(),
        )
    with pytest.raises(ValueError, match="Board quantity"):
        observe_bom(
            [part("U1", "STM32")],
            design_revision="r1",
            api_key=KEY,
            board_quantity=True,
            client=http.client(),
        )
    assert not http.requests


def test_non_bom_and_unsearchable_parts_never_leave_the_host():
    http = ControlledTransport(provider_response())
    report = observe_bom(
        [
            part("U1", "STM32"),
            part("H1", "HARDWARE-PART"),
            {**part("R2", "DO-NOT-POPULATE"), "dnp": True},
            {**part("R3", "NOT-POPULATED"), "populated": False},
            part("R4", "A|B-UNSAFE"),
            part("R5", None),
        ],
        design_revision="r1",
        api_key=KEY,
        client=http.client(),
    )
    assert http.requests[0][2]["SearchByPartRequest"]["mouserPartNumber"] == "STM32"
    assert report["parts_without_searchable_mpn"] == ["R4", "R5"]
    assert report["excluded_non_bom_references"] == ["H1", "R2", "R3"]


def test_shared_deadline_interrupts_a_stalled_transport(monkeypatch):
    stopped = threading.Event()

    class Socket:
        def shutdown(self, _mode):
            stopped.set()

    class Stalled(ControlledTransport):
        sock = Socket()

        def getresponse(self):
            assert stopped.wait(2)
            raise OSError("closed by deadline")

    monkeypatch.setattr(supplier_bom, "MAX_SECONDS", 0.05)
    http = Stalled()
    report = observe_bom(
        [part("U1", "STM32")],
        design_revision="r1",
        api_key=KEY,
        client=MouserClient(http.connect),
    )
    assert stopped.is_set() and len(http.requests) == http.closed == 1
    assert report["lines"][0]["reason"] == "lookup_deadline"
