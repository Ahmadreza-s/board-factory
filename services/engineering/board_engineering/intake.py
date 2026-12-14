"""Bounded Persian/English requirements intake with exact source spans and blockers."""

import re

from pydantic import ValidationError

from .config import ROOT, digest
from .models import (
    IntakeFact,
    IntakeQuestion,
    PilotSpec,
    PromptAssessment,
    PromptRequest,
)
from .pilot_model import (
    FilterSelectionError,
    PinPlanningError,
    library,
    plan_pins,
    select_filter,
    synthesize,
)

NUMBER = r"\d+(?:\.\d+)?"
UNIT_V = r"(?:v(?:olts?)?|ولت)\b"
DEFAULTS = {
    "adc_channels": 1,
    "cutoff_tolerance_pct": 5.0,
    "uart_baud": 9600,
    "width_mm": 60.0,
    "height_mm": 40.0,
    "sample_rate_hz": 10,
    "sensor_current_ma": 20.0,
}
EXAMPLE_PROMPT = "Design an STM32F030K6 sensor and control board with a regulated 5 V supply, 1 analog input from 0 to 3.0 V, a nominal filter cutoff of 160 Hz, I2C at 100 kHz, UART at 9600 baud, SWD and one logic control output. Board size 60 x 40 mm."


def normalized(text):
    # One-codepoint substitutions preserve evidence character offsets.
    return text.translate(
        str.maketrans("۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩٫−–—×يك", "01234567890123456789.---xیک")
    )


def assess(request: PromptRequest, root=ROOT):
    request_hash = digest(request.model_dump(mode="json"))
    facts, questions, unsupported, decisions = [], [], [], []
    values, overrides = {}, {}

    def fact(field, value, source_id, original, match):
        facts.append(
            IntakeFact(
                field=field,
                value=str(value),
                source_id=source_id,
                excerpt=original[match.start() : match.end()],
                start=match.start(),
                end=match.end(),
            )
        )
        values.setdefault(field, []).append(value)

    def blocked(field, message):
        if not any(q.field == field and q.message == message for q in questions):
            questions.append(IntakeQuestion(field=field, message=message))

    sources = [
        ("prompt", request.prompt),
        *[(document.id, document.text) for document in request.documents],
    ]
    for source_id, original in sources:
        text = normalized(original)
        for match in re.finditer(r"\bstm32[a-z0-9]+\b", text, re.IGNORECASE):
            if not re.fullmatch(
                r"stm32f030(?:k6(?:t6(?:tr)?)?)?", match.group(), re.IGNORECASE
            ):
                unsupported.append(
                    f"Unsupported exact MCU: {match.group()}; the reviewed package is STM32F030K6T6TR"
                )
        for pattern, label in [
            (
                r"\b(?:usb|ethernet|wifi|wireless|bluetooth|rf|canbus|can bus|rs485|spi|dac|differential|gps|esp32|stm32h7|anti[- ]?alias)\b|تفاضلی|بی.?سیم|آنتی.?الیاس",
                "Requested interface is outside the pilot",
            ),
            (
                r"\b(?:mains|230\s*v|220\s*v|motor|relay|high[- ]voltage|pwm)\b|برق شهر|رله|موتور|ولتاژ بالا",
                "Requested load or power domain is outside the low-voltage logic pilot",
            ),
        ]:
            for match in re.finditer(pattern, text, re.IGNORECASE):
                prefix = text[max(0, match.start() - 20) : match.start()]
                if not re.search(r"(?:no|without|بدون)\s*$", prefix, re.IGNORECASE):
                    unsupported.append(label + ": " + match.group())
        for pattern in [
            rf"(?:supply|power input|input power|تغذیه)\s*(?:of|at|is|:|=|با|با ولتاژ)?\s*({NUMBER})\s*{UNIT_V}",
            rf"({NUMBER})\s*{UNIT_V}\s*(?:regulated\s*)?(?:supply|input power|power input|input\b|تغذیه)",
        ]:
            for match in re.finditer(pattern, text, re.IGNORECASE):
                fact("supply_v", float(match[1]), source_id, original, match)
        for match in re.finditer(
            rf"(?:adc|analog(?: input)?|sensor input|ورودی آنالوگ|ورودی سنسور|آنالوگ)[^.;\n]{{0,70}}?({NUMBER})\s*(?:to|تا|-|\.\.)\s*({NUMBER})\s*{UNIT_V}",
            text,
            re.IGNORECASE,
        ):
            fact("adc_min_v", float(match[1]), source_id, original, match)
            fact("adc_max_v", float(match[2]), source_id, original, match)
        for match in re.finditer(
            rf"(?:cutoff|filter|فرکانس قطع|فیلتر)[^.;\n]{{0,45}}?({NUMBER})\s*(khz|hz|کیلوهرتز|هرتز)\b",
            text,
            re.IGNORECASE,
        ):
            multiplier = 1000 if match[2].lower() in ("khz", "کیلوهرتز") else 1
            fact("cutoff_hz", float(match[1]) * multiplier, source_id, original, match)
        for pattern in [
            r"(\d+)\s*(?:analog|adc)\s*(?:inputs?|channels?)",
            r"(\d+)\s*(?:ورودی|کانال)\s*آنالوگ",
            r"adc[_ ]channels?\s*[:=]\s*(\d+)",
        ]:
            for match in re.finditer(pattern, text, re.IGNORECASE):
                fact("adc_channels", int(match[1]), source_id, original, match)
        word_counts = {
            "one": 1,
            "two": 2,
            "three": 3,
            "four": 4,
            "یک": 1,
            "دو": 2,
            "سه": 3,
            "چهار": 4,
        }
        for pattern in [
            r"\b(one|two|three|four)\s+(?:analog|adc)\s+(?:inputs?|channels?)",
            r"(یک|دو|سه|چهار)\s*(?:ورودی|کانال)\s*آنالوگ",
        ]:
            for match in re.finditer(pattern, text, re.IGNORECASE):
                fact(
                    "adc_channels",
                    word_counts[match[1].lower()],
                    source_id,
                    original,
                    match,
                )
        if re.search(
            r"\b(?:4[- ]layer|four[- ]layer|external crystal|HSE)\b|چهار.?لایه|کریستال",
            text,
            re.IGNORECASE,
        ):
            unsupported.append(
                "The pilot has two copper layers and uses the internal 8 MHz HSI clock"
            )
        if re.search(
            r"\b(?:two|three|four)\s+(?:logic )?(?:control outputs?|gpio outputs?)|(?:دو|سه|چهار)\s*خروجی کنترل",
            text,
            re.IGNORECASE,
        ):
            unsupported.append("This pilot supports one logic control output")
        for match in re.finditer(
            rf"({NUMBER})\s*[x*]\s*({NUMBER})\s*(?:mm|میلی.?متر)\b", text, re.IGNORECASE
        ):
            fact("width_mm", float(match[1]), source_id, original, match)
            fact("height_mm", float(match[2]), source_id, original, match)
        patterns = [
            (
                "uart_baud",
                r"(?:uart|baud|سریال)[^.;\n]{0,20}?(\d+)\s*(?:baud|bps|بیت)",
                int,
            ),
            (
                "cutoff_tolerance_pct",
                rf"(?:nominal tolerance|cutoff tolerance|تلرانس اسمی)\s*[:=]?\s*({NUMBER})\s*%",
                float,
            ),
            (
                "sample_rate_hz",
                r"(?:sample rate|sampling|نرخ نمونه.?برداری)\s*[:=]?\s*(\d+)\s*(?:hz|هرتز)",
                int,
            ),
            (
                "sensor_current_ma",
                rf"(?:sensor current|sensor load|جریان سنسور)\s*[:=]?\s*({NUMBER})\s*(?:ma|میلی.?آمپر)",
                float,
            ),
        ]
        for field, pattern, convert in patterns:
            for match in re.finditer(pattern, text, re.IGNORECASE):
                fact(field, convert(match[1]), source_id, original, match)
        for match in re.finditer(
            rf"i[2²]c[^.;\n]{{0,15}}?({NUMBER})\s*(khz|hz|کیلوهرتز|هرتز)",
            text,
            re.IGNORECASE,
        ):
            frequency = float(match[1]) * (
                1000 if match[2].lower() in ("khz", "کیلوهرتز") else 1
            )
            if frequency != 100000:
                unsupported.append(
                    "Only 100 kHz I2C with a declared ≤100 pF bus is supported"
                )
        assigned_spans = []
        for match in re.finditer(
            r"\b(adc[01]|uart[_ ]?tx|uart[_ ]?rx|i2c[_ ]?scl|i2c[_ ]?sda|control|led|swdio|swclk)\s*[:=]\s*(P[ABF]\d{1,2})\b",
            text,
            re.IGNORECASE,
        ):
            role = match[1].lower().replace(" ", "_")
            role = {
                "uarttx": "uart_tx",
                "uartrx": "uart_rx",
                "i2cscl": "i2c_scl",
                "i2csda": "i2c_sda",
            }.get(role, role)
            pin = match[2].upper()
            if role in overrides and overrides[role] != pin:
                blocked(
                    "pin_assignments", f"Conflicting explicit assignments for {role}"
                )
            overrides[role] = pin
            fact("pin_assignments", f"{role}={pin}", source_id, original, match)
            assigned_spans.append((match.start(), match.end()))
        for match in re.finditer(r"\bP[ABF]\d{1,2}\b", text, re.IGNORECASE):
            if not any(a <= match.start() < b for a, b in assigned_spans):
                blocked(
                    "pin_assignments",
                    "Express pin requirements as role=GPIO, for example uart_tx=PA9; an unmatched pin request cannot be ignored",
                )
        for match in re.finditer(
            r"(?:accuracy|دقت)[^.;\n]{0,20}(\d+(?:\.\d+)?)\s*%", text, re.IGNORECASE
        ):
            unsupported.append(
                "Absolute analog/filter accuracy is not qualified by this passive nominal pilot; specify nominal cutoff tolerance and retain physical accuracy as open"
            )
        for match in re.finditer(
            r"\b(\d+)\s*(?:logic )?(?:control outputs?|GPIO outputs?)|([۰-۹\d]+)\s*خروجی کنترل",
            text,
            re.IGNORECASE,
        ):
            if int(match[1] or match[2]) != 1:
                unsupported.append("This pilot supports one logic control output")

    answers = request.answers.model_dump(exclude_none=True)
    overrides.update(answers.pop("pin_assignments", {}))
    resolved = {}
    for field in set(values) | set(answers):
        if field == "pin_assignments":
            continue
        if field in answers:
            resolved[field] = answers[field]
            facts.append(
                IntakeFact(
                    field=field,
                    value=str(answers[field]),
                    source_id="answers",
                    excerpt="Explicit user answer",
                    start=0,
                    end=0,
                )
            )
        elif len(set(values[field])) > 1:
            blocked(
                field,
                f"Conflicting source values for {field}; provide an explicit answer",
            )
        else:
            resolved[field] = values[field][0]
    for field, message in [
        (
            "supply_v",
            "State the regulated power input in volts (this family accepts 5 V)",
        ),
        ("adc_min_v", "State the minimum sensor input voltage"),
        (
            "adc_max_v",
            "State the maximum sensor input voltage (supported range: 0–3.0 V)",
        ),
        ("cutoff_hz", "State the nominal analog filter cutoff in Hz"),
    ]:
        if field not in resolved and not any(q.field == field for q in questions):
            blocked(field, message)
    for field, default in DEFAULTS.items():
        if field not in resolved:
            resolved[field] = default
            decisions.append(
                f"Reviewed profile default: {field}={default}; this is a declared design assumption"
            )
    spec, design = None, None
    if not questions and not unsupported:
        try:
            spec = PilotSpec.model_validate({**resolved, "pin_assignments": overrides})
        except ValidationError as error:
            unsupported.extend(
                f"{'.'.join(str(v) for v in item['loc'])}: {item['msg']}"
                for item in error.errors()
            )
        if spec:
            data, _hash = library(root)
            try:
                pins = plan_pins(spec, data)
                resistor, capacitor, cutoff = select_filter(spec, data)
                decisions.extend(
                    [
                        "Exact MCU/package: STM32F030K6T6TR / LQFP32",
                        f"Selected {data['parts'][resistor]['mpn']} and {data['parts'][capacitor]['mpn']}; nominal cutoff {cutoff:.6f} Hz",
                        "Pin plan: " + ", ".join(f"{r}={p}" for r, p in pins.items()),
                        "Native generation uses the reviewed two-layer template and actual independent checks",
                    ]
                )
                design = synthesize(spec, request_hash, root)
            except PinPlanningError as error:
                blocked("pin_assignments", str(error))
            except FilterSelectionError as error:
                blocked("cutoff_hz", str(error))
    return PromptAssessment(
        status="unsupported"
        if unsupported
        else "needs_clarification"
        if questions
        else "ready",
        request_hash=request_hash,
        spec=spec,
        design=design,
        facts=facts,
        questions=questions,
        unsupported=list(dict.fromkeys(unsupported)),
        decisions=decisions,
    )
