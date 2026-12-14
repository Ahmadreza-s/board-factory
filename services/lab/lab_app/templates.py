"""Curated starting briefs, revalidated against the actual deterministic intake."""

from board_engineering.intake import assess
from board_engineering.models import PilotSpec, PromptRequest

from .models import ProjectCreate, ProjectTemplate


def _spec(**values):
    return PilotSpec.model_validate(
        {
            "supply_v": 5.0,
            "adc_min_v": 0.0,
            "adc_max_v": 3.0,
            "adc_channels": 1,
            "cutoff_hz": 160.0,
            "cutoff_tolerance_pct": 5.0,
            "uart_baud": 9600,
            "width_mm": 60.0,
            "height_mm": 40.0,
            "sample_rate_hz": 10,
            "sensor_current_ma": 20.0,
            "pin_assignments": {},
            **values,
        }
    )


def _definitions():
    return [
        {
            "id": "sensor-control",
            "name": "Sensor & Control",
            "summary": "The reviewed single-channel STM32 starting point for an external analog sensor and a logic control signal.",
            "use_cases": [
                "External conditioned 0–3 V sensor monitoring",
                "UART telemetry and a low-current logic control interface",
                "A baseline for learning the reviewed design and verification flow",
            ],
            "spec": _spec(),
        },
        {
            "id": "slow-analog",
            "name": "Low-bandwidth Monitor",
            "summary": "A 0–1.8 V external analog interface with a nominal 160 Hz RC filter, 10 Hz reporting and a 5 mA external sensor budget.",
            "use_cases": [
                "Slow externally conditioned 0–1.8 V signals",
                "Low-rate environmental or process trend telemetry from external modules",
                "A nominal passive-filter study without an accuracy qualification claim",
            ],
            "spec": _spec(
                adc_max_v=1.8,
                width_mm=65.0,
                height_mm=45.0,
                sensor_current_ma=5.0,
                pin_assignments={"control": "PB1"},
            ),
        },
        {
            "id": "dual-acquisition",
            "name": "Dual Acquisition",
            "summary": "Two single-ended external analog inputs with nominal 1.6 kHz filters, a 37 Hz scan rate and 115200-baud telemetry.",
            "use_cases": [
                "Comparing two external conditioned analog signals",
                "Paired-channel acquisition with a shared scan/report schedule",
                "Testing the two-channel firmware contract and UART telemetry budget",
            ],
            "spec": _spec(
                adc_channels=2,
                cutoff_hz=1600.0,
                sample_rate_hz=37,
                uart_baud=115200,
                width_mm=65.0,
                height_mm=45.0,
            ),
        },
        {
            "id": "i2c-expansion",
            "name": "I2C Expansion Interface",
            "summary": "A 100 kHz, 3.3 V I2C header for external sensor modules, plus one analog input and a logic control interface.",
            "use_cases": [
                "Connecting separately selected 3.3 V I2C sensor modules",
                "Combining an external analog signal with the existing I2C interface",
                "An external-module connector workspace with 50 Hz analog reporting",
            ],
            "spec": _spec(
                cutoff_hz=3400.0,
                sample_rate_hz=50,
                uart_baud=115200,
                width_mm=65.0,
                height_mm=45.0,
                sensor_current_ma=10.0,
                pin_assignments={"control": "PB1"},
            ),
        },
    ]


def _request(spec):
    pins = " ".join(f"{role}={pin}." for role, pin in spec.pin_assignments.items())
    return PromptRequest(
        prompt=(
            "Design an STM32F030K6 sensor and control board with a regulated "
            f"{spec.supply_v:g} V supply, {spec.adc_channels} analog inputs from "
            f"{spec.adc_min_v:g} to {spec.adc_max_v:g} V, a nominal filter cutoff "
            f"of {spec.cutoff_hz:g} Hz. Cutoff tolerance {spec.cutoff_tolerance_pct:g}%. "
            f"I2C at 100 kHz, UART at {spec.uart_baud} baud, SWD and one logic "
            f"control output. Board size {spec.width_mm:g} x {spec.height_mm:g} mm. "
            f"Sample rate {spec.sample_rate_hz} Hz. Sensor current {spec.sensor_current_ma:g} mA. "
            "Analog signals and I2C devices are external modules; include no onboard sensors. "
            "The I2C interface uses 3.3 V logic with a bus capacitance limit of 100 pF. "
            "The control signal is logic only with a load limit of 2 mA. " + pins
        ).strip()
    )


def _validated(definition, root):
    expected = definition["spec"]
    request = _request(expected)
    assessment = assess(request, root)
    if (
        assessment.status != "ready"
        or assessment.spec != expected
        or assessment.design is None
        or assessment.questions
        or assessment.unsupported
    ):
        raise ValueError("A curated template no longer matches the supported intake")
    spec, design = assessment.spec, assessment.design
    return ProjectTemplate(
        **{key: definition[key] for key in ("id", "name", "summary", "use_cases")},
        request=request,
        spec=spec,
        request_hash=assessment.request_hash,
        design_revision=design.revision,
        capabilities=[
            f"{design.firmware.part_number} / LQFP32; {len(design.geometry.copper_layers)} copper layers",
            f"{spec.adc_channels} single-ended analog input(s), {spec.adc_min_v:g}–{spec.adc_max_v:g} V",
            f"Nominal RC cutoff {spec.cutoff_hz:g} Hz; selection within {spec.cutoff_tolerance_pct:g}% of the requested nominal value",
            f"{spec.sample_rate_hz} Hz scan/report rate; UART {spec.uart_baud} baud",
            "100 kHz I2C header for external 3.3 V modules; SWD and a status LED",
            "One logic control output, maximum declared load 2 mA",
        ],
        constraints=[
            "Regulated 5 V input; single-ended external analog signals only. Signals must stay within the declared voltage range.",
            f"External sensor/module supply budget: {spec.sensor_current_ma:g} mA total; I2C bus capacitance at most 100 pF.",
            "External sensors are selected and connected separately. No sensor device or application-specific sensor driver is included onboard.",
            "One logic control signal, at most 2 mA. Actuator, relay, motor and mains power drivers are outside this family.",
            "Passive RC filtering is nominal. Absolute analog accuracy, alias rejection, simultaneous sampling and physical operation are not qualified.",
            "This is a reviewed starting brief, not an executed or approved design. Native checks, export approval and physical testing remain separate.",
        ],
    )


def reviewed_templates(root):
    return [_validated(definition, root) for definition in _definitions()]


def template_project(root, template_id, title=None):
    definition = next((d for d in _definitions() if d["id"] == template_id), None)
    if definition is None:
        raise KeyError(template_id)
    template = _validated(definition, root)
    return ProjectCreate(title=title or template.name, request=template.request)
