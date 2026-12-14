"""Canonical contracts. JSON Schema and browser types are generated from these models."""

from __future__ import annotations

from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

Identifier = Annotated[
    str, Field(min_length=1, max_length=128, pattern=r"^[A-Za-z0-9_.:-]+$")
]
Digest = Annotated[str, Field(pattern=r"^[a-f0-9]{64}$")]
Finite = Annotated[float, Field(allow_inf_nan=False)]
Positive = Annotated[Finite, Field(gt=0)]
Unit = Literal["V", "A", "Ohm", "F", "Hz", "mm", "s", "byte", "degC", "mm3", "1"]
RunStatus = Literal[
    "queued", "running", "cancelling", "cancelled", "failed", "succeeded"
]


class Contract(BaseModel):
    model_config = ConfigDict(extra="forbid", validate_default=True, strict=True)


class EvidenceSource(Contract):
    id: Identifier
    title: str
    locator: str
    revision: str
    kind: Literal["source_fact", "assumption", "calculation", "measurement"]


class Requirement(Contract):
    id: Identifier
    statement: str = Field(min_length=1)
    unit: Unit
    minimum: Finite | None
    maximum: Finite | None
    acceptance: Literal[
        "native_check", "simulation", "build", "inspection", "physical_test"
    ]
    test_ids: list[Identifier]
    evidence_ids: list[Identifier]

    @model_validator(mode="after")
    def ordered_limits(self):
        if (
            self.minimum is not None
            and self.maximum is not None
            and self.minimum > self.maximum
        ):
            raise ValueError("Requirement minimum exceeds maximum")
        return self


class Pin(Contract):
    number: Identifier
    name: str
    electrical_type: Literal[
        "input", "output", "bidirectional", "power", "passive", "unspecified"
    ]
    net: str | None
    no_connect: bool

    @model_validator(mode="after")
    def connection(self):
        if (self.net is None) != self.no_connect:
            raise ValueError("A pin must have either a net or an explicit no-connect")
        return self


class Part(Contract):
    reference: Identifier
    value: str
    manufacturer_part_number: str | None
    package: str | None
    symbol: str | None
    footprint: str
    library_revision: str
    evidence_ids: list[Identifier]
    pins: list[Pin] = Field(min_length=1)


class Terminal(Contract):
    reference: Identifier
    pin: Identifier


class Net(Contract):
    name: str = Field(min_length=1)
    domain: str | None
    terminals: list[Terminal] = Field(min_length=1)


class Point(Contract):
    x_mm: Finite
    y_mm: Finite


class Hole(Point):
    reference: Identifier
    diameter_mm: Positive


class Placement(Point):
    reference: Identifier
    rotation_deg: Finite
    side: Literal["top", "bottom"]


class Geometry(Contract):
    units: Literal["mm"]
    coordinate_system: Literal["board-lower-left-x-right-y-up"]
    kicad_origin: Point
    width_mm: Positive
    height_mm: Positive
    thickness_mm: Positive
    copper_layers: list[str] = Field(min_length=1)
    outline_source: str
    mounting_holes: list[Hole]
    placements: list[Placement]
    clearance_mm: Positive
    copper_edge_clearance_mm: Positive
    component_height_assumption_mm: Positive


class FirmwareSignal(Contract):
    role: Identifier
    terminal: Terminal
    net: str
    port: Literal["A", "B", "C", "D", "E", "F", "G"]
    pin: int = Field(ge=0, le=15)
    alternate_function: int | None = Field(ge=0, le=15)
    adc_channel: int | None = Field(ge=0, le=31)
    active_low: bool


class FirmwareContract(Contract):
    mcu_reference: Identifier
    part_number: str
    cpu: str
    flash_start: int = Field(ge=0)
    flash_bytes: int = Field(gt=0)
    ram_start: int = Field(ge=0)
    ram_bytes: int = Field(gt=0)
    clock_hz: int = Field(gt=0)
    clock_source: str
    uart_baud: int = Field(gt=0)
    sample_rate_hz: int | None = Field(default=None, ge=1, le=100)
    application_version: str | None = None
    signals: list[FirmwareSignal]


class EngineeringDesign(Contract):
    schema_version: Literal[1]
    id: Identifier
    revision: Identifier
    title: str
    requirements: list[Requirement]
    sources: list[EvidenceSource]
    parts: list[Part] = Field(min_length=1)
    nets: list[Net]
    geometry: Geometry
    firmware: FirmwareContract
    assumptions: list[str]
    unknowns: list[str]

    @model_validator(mode="after")
    def consistency(self):
        def unique(values, label):
            if len(values) != len(set(values)):
                raise ValueError(f"Duplicate {label}")

        unique([p.reference for p in self.parts], "part reference")
        unique([n.name for n in self.nets], "net")
        unique([r.id for r in self.requirements], "requirement ID")
        unique([s.id for s in self.sources], "evidence ID")
        sources = {s.id for s in self.sources}
        pins = {}
        for part in self.parts:
            unique([p.number for p in part.pins], f"pin on {part.reference}")
            if not set(part.evidence_ids) <= sources:
                raise ValueError("Part references unknown evidence")
            pins.update({(part.reference, p.number): p for p in part.pins})
        expected = {key: p.net for key, p in pins.items() if not p.no_connect}
        observed = {}
        for net in self.nets:
            for terminal in net.terminals:
                key = (terminal.reference, terminal.pin)
                if key not in pins or key in observed:
                    raise ValueError("Net references an unknown or duplicate terminal")
                observed[key] = net.name
        if observed != expected:
            raise ValueError("Pin and net connectivity disagree")
        unique([p.reference for p in self.geometry.placements], "placement")
        if {p.reference for p in self.geometry.placements} != {
            p.reference for p in self.parts
        }:
            raise ValueError("Parts and geometry placements disagree")
        for hole in self.geometry.mounting_holes:
            if not (
                0 <= hole.x_mm <= self.geometry.width_mm
                and 0 <= hole.y_mm <= self.geometry.height_mm
            ):
                raise ValueError("Mounting hole lies outside the board")
        for requirement in self.requirements:
            if not set(requirement.evidence_ids) <= sources:
                raise ValueError("Requirement references unknown evidence")
        fw = self.firmware
        if fw.mcu_reference not in {p.reference for p in self.parts}:
            raise ValueError("Firmware MCU reference is unknown")
        unique([s.role for s in fw.signals], "firmware signal role")
        unique([(s.port, s.pin) for s in fw.signals], "firmware GPIO")
        for signal in fw.signals:
            key = (signal.terminal.reference, signal.terminal.pin)
            if key[0] != fw.mcu_reference or observed.get(key) != signal.net:
                raise ValueError("Firmware signal disagrees with hardware connectivity")
        return self


class PromptAnswers(Contract):
    supply_v: Finite | None = None
    adc_min_v: Finite | None = None
    adc_max_v: Finite | None = None
    adc_channels: int | None = None
    cutoff_hz: Positive | None = None
    cutoff_tolerance_pct: Positive | None = None
    uart_baud: int | None = None
    width_mm: Positive | None = None
    height_mm: Positive | None = None
    sample_rate_hz: int | None = None
    sensor_current_ma: Positive | None = None
    pin_assignments: dict[str, str] = Field(default_factory=dict)


class SourceDocument(Contract):
    id: Identifier
    title: str = Field(max_length=200)
    text: str = Field(min_length=1, max_length=20000)


class PromptRequest(Contract):
    prompt: str = Field(min_length=1, max_length=12000)
    answers: PromptAnswers = Field(default_factory=PromptAnswers)
    documents: list[SourceDocument] = Field(default_factory=list, max_length=5)

    @model_validator(mode="after")
    def unique_sources(self):
        ids = [document.id for document in self.documents]
        if len(set(ids)) != len(ids) or set(ids) & {"prompt", "answers"}:
            raise ValueError(
                "Requirement document IDs must be unique and cannot replace prompt/answers"
            )
        return self


class PilotSpec(Contract):
    profile: Literal["stm32-sensor-control-v1"] = "stm32-sensor-control-v1"
    supply_v: Finite
    adc_min_v: Finite
    adc_max_v: Finite
    adc_channels: int = Field(ge=1, le=2)
    cutoff_hz: Positive
    cutoff_tolerance_pct: Positive
    uart_baud: Literal[9600, 115200]
    width_mm: Finite = Field(ge=60, le=100)
    height_mm: Finite = Field(ge=40, le=75)
    sample_rate_hz: int = Field(ge=1, le=100)
    sensor_current_ma: Finite = Field(gt=0, le=20)
    pin_assignments: dict[str, str]

    @model_validator(mode="after")
    def operating_envelope(self):
        if (
            self.supply_v != 5.0
            or self.adc_min_v < 0
            or self.adc_max_v > 3.0
            or self.adc_min_v >= self.adc_max_v
        ):
            raise ValueError(
                "Pilot requires regulated 5 V input and a single-ended ADC range within 0–3.0 V"
            )
        if not 1 <= self.cutoff_tolerance_pct <= 20:
            raise ValueError("Nominal cutoff tolerance must be 1–20 percent")
        if self.sample_rate_hz * self.adc_channels * 90 > self.uart_baud * 0.8:
            raise ValueError(
                "Requested sampling exceeds the UART telemetry budget (nine characters per channel, 8N1, 20% margin)"
            )
        return self


class IntakeFact(Contract):
    field: str
    value: str
    source_id: str
    excerpt: str
    start: int
    end: int


class IntakeQuestion(Contract):
    field: str
    message: str


class PromptAssessment(Contract):
    status: Literal["ready", "needs_clarification", "unsupported"]
    request_hash: Digest
    spec: PilotSpec | None
    design: EngineeringDesign | None
    facts: list[IntakeFact]
    questions: list[IntakeQuestion]
    unsupported: list[str]
    decisions: list[str]


class RunCreate(Contract):
    skill_id: Literal["stm32-reference-verify", "stm32-sensor-control"]
    design: EngineeringDesign
    timeout_seconds: int = Field(default=900, ge=1, le=3600)
    prompt_request: PromptRequest | None = None


Reviewer = Annotated[
    str, Field(min_length=1, max_length=80, pattern=r"^\S(?:[^\r\n]*\S)?$")
]


class RunReviewPlan(Contract):
    input_hash: Digest
    design_revision: Identifier
    actions: list[str]


class ReviewedRunCreate(Contract):
    run: RunCreate
    input_hash: Digest
    reviewer: Reviewer
    brief: Literal[True]
    parts: Literal[True]
    changes: Literal[True]


class ExportReviewRequest(Contract):
    reviewer: Reviewer
    input_hash: Digest
    artifact_id: Identifier
    sha256: Digest


class ExportReview(ExportReviewRequest):
    approved_at: str


class RunReview(Contract):
    reviewer: Reviewer
    approved_at: str
    export: ExportReview | None = None


class Artifact(Contract):
    id: Identifier
    attempt_id: Identifier
    path: str
    bytes: int = Field(ge=0)
    sha256: Digest
    media_type: str
    export_locked: bool = False


class Attempt(Contract):
    id: Identifier
    number: int
    status: Literal["running", "abandoned", "cancelled", "failed", "succeeded"]
    worker_id: str
    started_at: str
    finished_at: str | None
    input_hash: Digest
    error: str | None


class SkillOutput(Contract):
    run_id: Identifier
    attempt_id: Identifier
    input_hash: Digest
    design_revision: Identifier
    skill_version: str
    toolchain_smoke_passed: Literal[True]
    native_errors_resolved: Literal[True]
    engineering_approved: Literal[False]
    native_warnings: int = Field(ge=0)
    stages: dict[str, dict]
    physical_testing: Literal["pending"]
    open_items: list[str]
    completed_at: str


class RunRecord(Contract):
    id: Identifier
    status: RunStatus
    skill_id: str
    design_id: str
    design_revision: str
    input_hash: Digest
    created_at: str
    updated_at: str
    stage: str | None
    error: str | None
    result: SkillOutput | None
    engineering_approved: Literal[False]
    attempts: list[Attempt]
    artifacts: list[Artifact]
    review: RunReview | None = None


class RunEvent(Contract):
    sequence: int
    run_id: Identifier
    attempt_id: str | None
    kind: str
    message: str
    created_at: str


class SkillManifest(Contract):
    id: Literal["stm32-reference-verify", "stm32-sensor-control"]
    version: str
    title: str
    description: str
    handler: Literal["fixed-stm32-v1", "stm32-pilot-v1"]
    allowed_tools: list[str]
    preconditions: list[str]
    postconditions: list[str]
    max_attempts: int = Field(ge=1, le=5)


class BenchMeasurement(Contract):
    id: Identifier
    description: str
    unit: Unit
    minimum: Finite | None
    maximum: Finite | None
    observed: Finite | None = None
    status: Literal["pending", "passed", "failed"] = "pending"
    instrument_id: str | None = None
    evidence_sha256: Digest | None = None
    evidence_path: str | None = None

    @model_validator(mode="after")
    def measured_result(self):
        if (
            self.minimum is not None
            and self.maximum is not None
            and self.minimum > self.maximum
        ):
            raise ValueError("Bench measurement limits are reversed")
        if self.status != "pending":
            if (
                self.observed is None
                or not self.instrument_id
                or not self.evidence_sha256
                or not self.evidence_path
            ):
                raise ValueError(
                    "A measured result needs an observation, instrument and evidence hash"
                )
            if self.minimum is None and self.maximum is None:
                raise ValueError(
                    "Review the numerical criterion before recording a result"
                )
            within = (self.minimum is None or self.observed >= self.minimum) and (
                self.maximum is None or self.observed <= self.maximum
            )
            if within != (self.status == "passed"):
                raise ValueError("Bench result disagrees with its numerical limits")
        return self


class BenchCalibration(Contract):
    channel: int = Field(ge=0, le=1)
    raw_low: int | None = Field(default=None, ge=0, le=4095)
    raw_high: int | None = Field(default=None, ge=0, le=4095)
    measured_low_mv: int | None = Field(default=None, ge=0, le=3300)
    measured_high_mv: int | None = Field(default=None, ge=0, le=3300)
    instrument_id: str | None = None
    evidence_sha256: Digest | None = None
    evidence_path: str | None = None

    @model_validator(mode="after")
    def valid_pair(self):
        values = (
            self.raw_low,
            self.raw_high,
            self.measured_low_mv,
            self.measured_high_mv,
        )
        if any(value is not None for value in values):
            if (
                any(value is None for value in values)
                or not self.instrument_id
                or not self.evidence_sha256
                or not self.evidence_path
            ):
                raise ValueError(
                    "Calibration requires both measured points and instrument evidence"
                )
            if (
                self.raw_high - self.raw_low < 256
                or self.measured_high_mv <= self.measured_low_mv
            ):
                raise ValueError(
                    "Calibration points do not meet the firmware span/range contract"
                )
        return self


class BenchRecord(Contract):
    schema_version: Literal[1]
    board_kind: Literal["development_board", "custom_pcb"]
    design_revision: Identifier
    firmware_sha256: Digest
    target: Literal["STM32F030K6T6TR"]
    unit_serial: str | None = None
    board_name: str | None = None
    assembly_revision: str | None = None
    operator: str | None = None
    recorded_at: str | None = None
    status: Literal["pending", "in_progress", "complete"] = "pending"
    engineering_approved: Literal[False] = False
    measurements: list[BenchMeasurement] = Field(min_length=1)
    calibrations: list[BenchCalibration]
    notes: list[str]

    @model_validator(mode="after")
    def physical_identity(self):
        ids = [item.id for item in self.measurements]
        if len(set(ids)) != len(ids):
            raise ValueError("Duplicate bench test identity")
        channels = [item.channel for item in self.calibrations]
        if len(set(channels)) != len(channels):
            raise ValueError("Duplicate calibration channel")
        if self.status == "complete":
            if not all(
                (self.unit_serial, self.board_name, self.operator, self.recorded_at)
            ):
                raise ValueError(
                    "Complete bench records need physical unit and operator identity"
                )
            from datetime import datetime

            if datetime.fromisoformat(self.recorded_at).tzinfo is None:
                raise ValueError("Physical record timestamp needs a timezone")
            if (
                self.board_kind == "custom_pcb"
                and self.assembly_revision != self.design_revision
            ):
                raise ValueError(
                    "Custom PCB evidence must name the exact assembly revision"
                )
            if any(item.status != "passed" for item in self.measurements):
                raise ValueError(
                    "Incomplete or failed physical tests cannot be a complete record"
                )
        return self


class BenchEvidenceIdentity(Contract):
    board_kind: Literal["development_board", "custom_pcb"]
    unit_serial: str = Field(min_length=1)
    design_revision: Identifier
    firmware_sha256: Digest


class BenchObservation(Contract):
    id: Identifier
    observed: Finite
    unit: Unit
    instrument_id: str = Field(min_length=1)


class BenchCalibrationObservation(Contract):
    channel: int = Field(ge=0, le=1)
    raw_low: int = Field(ge=0, le=4095)
    raw_high: int = Field(ge=0, le=4095)
    measured_low_mv: int = Field(ge=0, le=3300)
    measured_high_mv: int = Field(ge=0, le=3300)
    instrument_id: str = Field(min_length=1)


class BenchRawFile(Contract):
    path: str = Field(min_length=1)
    sha256: Digest


class BenchEvidenceManifest(Contract):
    schema_version: Literal[1]
    identity: BenchEvidenceIdentity
    observations: list[BenchObservation]
    calibrations: list[BenchCalibrationObservation]
    raw_files: list[BenchRawFile] = Field(min_length=1)

    @model_validator(mode="after")
    def unique_entries(self):
        for values in (
            [o.id for o in self.observations],
            [c.channel for c in self.calibrations],
            [f.path for f in self.raw_files],
        ):
            if len(set(values)) != len(values):
                raise ValueError("Duplicate physical evidence identity")
        return self


class ContractBundle(Contract):
    design: EngineeringDesign
    create: RunCreate
    run: RunRecord
    event: RunEvent
    skill: SkillManifest
    output: SkillOutput
    prompt_request: PromptRequest
    assessment: PromptAssessment
    review_plan: RunReviewPlan
    reviewed_create: ReviewedRunCreate
    export_review_request: ExportReviewRequest
    bench: BenchRecord
    bench_evidence: BenchEvidenceManifest
