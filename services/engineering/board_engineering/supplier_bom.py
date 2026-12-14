"""Transient, exact-MPN Mouser Search API observations for an accepted BOM."""

import hashlib
import http.client
import io
import json
import re
import socket
import ssl
import threading
import time
import zipfile
from datetime import UTC, datetime
from decimal import Decimal
from urllib.parse import urlencode, urlsplit, urlunsplit

import truststore

from .review import validate_review_zip

MOUSER_API_HOST = "api.mouser.com"
SEARCH_PATH = "/api/v1/search/partnumber"
API_KEY_ENV = "BOARD_FACTORY_MOUSER_API_KEY"
MAX_BOM_PARTS = 500
MAX_MPN_COUNT = 40
BATCH_SIZE = 5
MAX_RESPONSE_BYTES = 512 * 1024
MAX_ARCHIVE_BYTES = 64 * 1024 * 1024
MAX_RESULTS = 50
MAX_SECONDS = 12.0
RETRYABLE = {500, 502, 503, 504}
MPN = re.compile(r"[\x20-\x7e]{3,40}")
COUNT = re.compile(r"(?:[0-9]{1,9}|[0-9]{1,3}(?:,[0-9]{3}){1,2})")


class SupplierUnavailable(RuntimeError):
    """Public, bounded diagnostic. Provider URLs/bodies can contain credentials."""

    def __init__(self, reason, *, terminal=False):
        super().__init__(reason)
        self.reason = reason
        self.terminal = terminal


def _connection(*, timeout):
    tls = truststore.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    return http.client.HTTPSConnection(MOUSER_API_HOST, timeout=timeout, context=tls)


def _interrupt_io(sock):
    try:
        sock.shutdown(socket.SHUT_RDWR)
    except OSError:
        pass


def _object(value):
    if not isinstance(value, dict):
        raise SupplierUnavailable("invalid_provider_response")
    return value


def _response_parts(value):
    data = _object(value)
    if data.get("Errors"):
        # Refuse to expose provider messages because the API key appears in the
        # query string prescribed by the provider.
        raise SupplierUnavailable("provider_rejected_search", terminal=True)
    search = _object(data.get("SearchResults"))
    total = search.get("NumberOfResult")
    parts = search.get("Parts")
    if total == 0 and parts is None:
        parts = []
    if (
        type(total) is not int
        or total < 0
        or not isinstance(parts, list)
        or len(parts) > MAX_RESULTS
        or total < len(parts)
    ):
        raise SupplierUnavailable("invalid_provider_response")
    return [_object(part) for part in parts], total > len(parts)


class MouserClient:
    def __init__(
        self, connection=_connection, *, sleep=time.sleep, clock=time.monotonic
    ):
        self.connection = connection
        self.sleep = sleep
        self.clock = clock

    def search(self, mpns, api_key, *, deadline):
        body = json.dumps(
            {
                "SearchByPartRequest": {
                    "mouserPartNumber": "|".join(mpns),
                    "partSearchOptions": "Exact",
                }
            }
        ).encode()
        # The fixed HTTPS connection deliberately does not follow redirects or
        # log request URLs. The key stays out of reports and exceptions.
        target = SEARCH_PATH + "?" + urlencode({"apiKey": api_key})
        for attempt in range(2):
            timeout = min(3.0, deadline - self.clock())
            if timeout <= 0:
                raise SupplierUnavailable("lookup_deadline", terminal=True)
            connection = self.connection(timeout=timeout)
            interrupt = None
            try:
                connection.connect()
                remaining = deadline - self.clock()
                if remaining <= 0:
                    raise SupplierUnavailable("lookup_deadline", terminal=True)
                if connection.sock is not None:
                    # Inactivity timeouts alone cannot interrupt a response
                    # that sends bytes continuously at a very low rate.
                    interrupt = threading.Timer(
                        remaining, _interrupt_io, (connection.sock,)
                    )
                    interrupt.daemon = True
                    interrupt.start()
                connection.request(
                    "POST",
                    target,
                    body=body,
                    headers={
                        "Content-Type": "application/json",
                        "Accept": "application/json",
                    },
                )
                response = connection.getresponse()
                status = response.status
                retry_after = response.getheader("Retry-After")
                if status == 200:
                    payload = response.read(MAX_RESPONSE_BYTES + 1)
                    if self.clock() >= deadline:
                        raise SupplierUnavailable("lookup_deadline", terminal=True)
                    if len(payload) > MAX_RESPONSE_BYTES:
                        raise SupplierUnavailable("oversized_provider_response")
                    try:
                        result = json.loads(payload, parse_float=Decimal)
                    except (ValueError, RecursionError):
                        raise SupplierUnavailable("invalid_provider_response") from None
                    return _response_parts(result)
            except (OSError, http.client.HTTPException):
                status, retry_after = 503, None
            finally:
                if interrupt is not None:
                    interrupt.cancel()
                connection.close()

            if self.clock() >= deadline:
                raise SupplierUnavailable("lookup_deadline", terminal=True)
            if status == 429:
                raise SupplierUnavailable("provider_rate_limited", terminal=True)
            if status in {401, 403}:
                raise SupplierUnavailable(
                    "provider_authentication_failed", terminal=True
                )
            if status not in RETRYABLE:
                raise SupplierUnavailable("provider_http_error", terminal=True)
            wait = 0.25
            if retry_after is not None:
                wait = _count(retry_after)
                if wait is None or wait > 2:
                    raise SupplierUnavailable(
                        "provider_temporarily_unavailable", terminal=True
                    )
            if attempt or self.clock() + wait >= deadline:
                break
            self.sleep(wait)
        raise SupplierUnavailable("provider_temporarily_unavailable", terminal=True)


def _text(value, key, *, max_length=160):
    if isinstance(value, str) and len(value) <= max_length and value.isprintable():
        return value.replace(key, "[redacted]").strip()
    return None


def _count(value, *, minimum=0):
    if isinstance(value, str) and COUNT.fullmatch(value.strip()):
        value = int(value.strip().replace(",", ""))
    return value if type(value) is int and minimum <= value <= 999_999_999 else None


def _price_breaks(item, key):
    prices = item.get("PriceBreaks")
    if not isinstance(prices, list):
        return []
    parsed = []
    for row in prices[:50]:
        if not isinstance(row, dict):
            continue
        units = _count(row.get("Quantity"), minimum=1)
        currency = _text(row.get("Currency"), key, max_length=3)
        display = _text(row.get("Price"), key, max_length=40)
        amount = row.get("RawPrice")
        if type(amount) is int:
            amount = Decimal(amount)
        raw_price = None
        if (
            isinstance(amount, Decimal)
            and amount.is_finite()
            and 0 <= amount <= 1_000_000_000
            and amount.as_tuple().exponent >= -10
        ):
            raw_price = format(amount, "f")
        if units and (display or raw_price is not None):
            parsed.append(
                {
                    "minimum_quantity": units,
                    "currency": currency
                    if currency and re.fullmatch(r"[A-Z]{3}", currency)
                    else None,
                    "unit_price": raw_price,
                    "supplier_display_price": display,
                }
            )
    return sorted(
        parsed, key=lambda row: (row["currency"] or "", row["minimum_quantity"])
    )


def _product_url(value, key):
    value = _text(value, key, max_length=500)
    if not value:
        return None
    try:
        url = urlsplit(value)
        host = url.hostname
        if (
            url.scheme == "https"
            and host
            and (host == "mouser.com" or host.endswith(".mouser.com"))
            and url.username is None
            and url.password is None
            and url.port is None
        ):
            return urlunsplit((url.scheme, url.netloc, url.path, "", ""))
    except ValueError:
        pass
    return None


def _offer(part, key):
    sku = _text(part.get("MouserPartNumber"), key, max_length=80)
    if not sku:
        return None
    return {
        "supplier_sku": sku,
        "manufacturer": _text(part.get("Manufacturer"), key),
        "product_url": _product_url(part.get("ProductDetailUrl"), key),
        "stock_quantity": _count(part.get("AvailabilityInStock")),
        "availability_text": _text(part.get("Availability"), key),
        "minimum_order_quantity": _count(part.get("Min"), minimum=1),
        "order_multiple": _count(part.get("Mult"), minimum=1),
        "lead_time": _text(part.get("LeadTime"), key),
        "price_breaks": _price_breaks(part, key),
    }


def _group_parts(parts):
    grouped = {}
    unidentifiable = []
    excluded = []
    seen = set()
    if not isinstance(parts, list) or not 1 <= len(parts) <= MAX_BOM_PARTS:
        raise ValueError(f"BOM must contain between 1 and {MAX_BOM_PARTS} parts")
    for part in parts:
        if not isinstance(part, dict):
            raise ValueError("Invalid BOM part")  # noqa: TRY004 - uniform input validation contract
        reference = part.get("reference")
        if (
            not isinstance(reference, str)
            or not reference
            or len(reference) > 80
            or not reference.isprintable()
            or reference in seen
        ):
            raise ValueError("BOM contains an invalid or repeated reference")
        seen.add(reference)
        if (
            reference.startswith("H")
            or part.get("populated") is False
            or part.get("dnp") is True
        ):
            excluded.append(reference)
            continue
        number = part.get("manufacturer_part_number")
        if (
            isinstance(number, str)
            and MPN.fullmatch(number.strip())
            and "|" not in number
        ):
            number = number.strip()
            item = grouped.setdefault(
                number.casefold(), {"mpn": number, "references": []}
            )
            item["references"].append(reference)
        else:
            unidentifiable.append(reference)
    if len(grouped) > MAX_MPN_COUNT:
        raise ValueError(
            f"At most {MAX_MPN_COUNT} distinct MPNs can be observed at once"
        )
    return grouped, sorted(unidentifiable), sorted(excluded)


def observe_bom(parts, *, design_revision, api_key, board_quantity=1, client=None):
    """Fetch an ephemeral quote for exact accepted MPNs. Only MPNs leave the host."""
    if type(board_quantity) is not int or not 1 <= board_quantity <= 100_000:
        raise ValueError("Board quantity must be an integer from 1 through 100000")
    if not isinstance(design_revision, str) or not 1 <= len(design_revision) <= 128:
        raise ValueError("A valid design revision is required")
    if not isinstance(api_key, str) or not api_key.strip():
        raise SupplierUnavailable("supplier_not_configured", terminal=True)
    api_key = api_key.strip()
    grouped, unidentifiable, excluded = _group_parts(parts)
    client = MouserClient() if client is None else client
    deadline = client.clock() + MAX_SECONDS
    lines = []
    failures = 0
    results = 0
    observation_time = None
    terminal_reason = None
    keys = sorted(grouped)
    for offset in range(0, len(keys), BATCH_SIZE):
        batch = keys[offset : offset + BATCH_SIZE]
        try:
            if terminal_reason:
                raise SupplierUnavailable(terminal_reason, terminal=True)
            rows, incomplete = client.search(
                [grouped[part]["mpn"] for part in batch],
                api_key,
                deadline=deadline,
            )
        except SupplierUnavailable as failure:
            if failure.terminal:
                terminal_reason = failure.reason
            failures += len(batch)
            lines.extend(
                _line(
                    grouped[part], board_quantity, "unavailable", reason=failure.reason
                )
                for part in batch
            )
            continue
        observed_at = _now()
        observation_time = observed_at
        failures += int(incomplete)
        for part in batch:
            matches = []
            for candidate in rows:
                number = _text(candidate.get("ManufacturerPartNumber"), api_key)
                if not number or number.casefold() != part:
                    continue
                offer = _offer(candidate, api_key)
                if offer is not None and offer not in matches:
                    matches.append(offer)
            status = (
                "matched" if matches else ("incomplete" if incomplete else "not_found")
            )
            results += 1
            lines.append(
                _line(
                    grouped[part],
                    board_quantity,
                    status,
                    offers=matches,
                    observed_at=observed_at,
                    reason="result_limit" if incomplete else None,
                )
            )
    return {
        "schema_version": 1,
        "status": ("partial" if failures else "complete") if results else "unavailable",
        "provider": "Mouser Electronics",
        "source": "https://" + MOUSER_API_HOST + SEARCH_PATH,
        "observed_at": observation_time,
        "design_revision": design_revision,
        "board_quantity": board_quantity,
        "parts_without_searchable_mpn": unidentifiable,
        "excluded_non_bom_references": excluded,
        "lines": lines,
    }


def _now():
    return datetime.now(UTC).isoformat(timespec="seconds")


def _line(item, board_quantity, status, *, offers=None, observed_at=None, reason=None):
    return {
        **item,
        "required_quantity": len(item["references"]) * board_quantity,
        "status": status,
        "observed_at": observed_at,
        "reason": reason,
        "supplier_offers": offers if offers is not None else [],
    }


def parts_from_review(archive, expected_zip_sha256):
    """Read the exact BOM identity from a verified prototype review archive."""
    if not isinstance(expected_zip_sha256, str) or not re.fullmatch(
        r"[a-f0-9]{64}", expected_zip_sha256
    ):
        raise ValueError(
            "An external 64-character lowercase review ZIP digest is required"
        )
    if archive.stat().st_size > MAX_ARCHIVE_BYTES:
        raise ValueError("Review archive exceeds the bounded BOM import size")
    verified = validate_review_zip(archive, expected_zip_sha256=expected_zip_sha256)
    with archive.open("rb") as handle:
        evidence = handle.read(MAX_ARCHIVE_BYTES + 1)
    if (
        len(evidence) > MAX_ARCHIVE_BYTES
        or hashlib.sha256(evidence).hexdigest() != expected_zip_sha256
    ):
        raise ValueError("The review ZIP changed while reading its BOM")
    with zipfile.ZipFile(io.BytesIO(evidence)) as source:
        design = json.loads(source.read("design.json"))
    return verified["design_revision"], design["parts"]
