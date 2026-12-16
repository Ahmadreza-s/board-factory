"""Canonical product contract; generated JSON Schema/TypeScript share this source."""

from __future__ import annotations

from typing import Literal

from board_engineering.agent_planning import EngineeringAgentPlan, PlanMode
from board_engineering.models import (
    Contract,
    Digest,
    ExportReviewRequest,
    Finite,
    Identifier,
    PilotSpec,
    PromptAssessment,
    PromptRequest,
    Reviewer,
    RunEvent,
    RunRecord,
    SkillManifest,
)
from pydantic import Field, field_validator, model_validator


class ProjectCreate(Contract):
    title: str = Field(min_length=1, max_length=120, pattern=r"^\S(?:[^\r\n]*\S)?$")
    request: PromptRequest


class ProjectUpdate(ProjectCreate):
    version: int = Field(ge=1)


class TemplateProjectCreate(Contract):
    title: str | None = Field(
        default=None, min_length=1, max_length=120, pattern=r"^\S(?:[^\r\n]*\S)?$"
    )


class ProjectTemplate(Contract):
    id: Identifier
    name: str
    summary: str
    use_cases: list[str] = Field(min_length=1)
    constraints: list[str] = Field(min_length=1)
    capabilities: list[str] = Field(title="SupportedCapabilities", min_length=1)
    request: PromptRequest
    spec: PilotSpec
    request_hash: Digest
    design_revision: Identifier
    skill_id: Literal["stm32-sensor-control"] = "stm32-sensor-control"
    status: Literal["supported"] = "supported"
    engineering_approved: Literal[False] = False
    physical_testing: Literal["pending"] = "pending"


class PlanRequest(Contract):
    mode: PlanMode = "local"
    timeout_seconds: int = Field(default=900, ge=1, le=3600)


class LabPlan(Contract):
    id: Identifier
    project_id: Identifier
    version: int = Field(ge=1)
    input_hash: Digest | None
    design_revision: Identifier | None
    actions: list[str]
    timeout_seconds: int = Field(default=900, ge=1, le=3600)
    assessment: PromptAssessment
    agent_plan: EngineeringAgentPlan
    created_at: str


class LabRun(RunRecord):
    project_id: Identifier
    project_version: int = Field(ge=1)


class ProjectSummary(Contract):
    id: Identifier
    title: str
    version: int = Field(ge=1)
    kind: Literal["board", "source_study", "reference_design"] = Field(
        default="board",
        title="ProjectKind",
        description="Project profile derived from source documents, independent of native assessment and run status.",
    )
    created_at: str
    updated_at: str
    state: Literal[
        "draft",
        "needs_clarification",
        "unsupported",
        "ready",
        "queued",
        "running",
        "cancelling",
        "cancelled",
        "failed",
        "succeeded",
    ]
    latest_run_id: Identifier | None


class Project(ProjectSummary):
    request: PromptRequest
    assessment: PromptAssessment | None
    plan: LabPlan | None
    runs: list[LabRun]


class ProjectRevision(Contract):
    project_id: Identifier
    version: int = Field(ge=1)
    title: str
    request: PromptRequest
    request_hash: Digest
    created_at: str


class RunApproval(Contract):
    version: int = Field(ge=1)
    input_hash: Digest
    reviewer: Reviewer
    brief: Literal[True]
    parts: Literal[True]
    changes: Literal[True]
    timeout_seconds: int = Field(default=900, ge=1, le=3600)

    @field_validator("brief", "parts", "changes", mode="before")
    @classmethod
    def require_explicit_true(cls, value: object) -> object:
        if value is not True:
            raise ValueError("Approval requires the JSON Boolean true")
        return value


class ToolCapability(Contract):
    id: str
    label: str
    available: bool


class ExecutionCapability(Contract):
    mode: Literal["local"] = "local"
    worker_connected: bool
    tools_ready: bool
    tools: list[ToolCapability]


class PlanningCapability(Contract):
    local: Literal[True] = True
    openai: bool


class SourcingCapability(Contract):
    mouser: bool


class ProductProfile(Contract):
    id: str
    mcu: str
    power_input_v: float
    analog_channels: list[int]
    max_analog_v: float
    interfaces: list[str]


class DeliveryCapability(Contract):
    matlab: Literal["requires_license"] = "requires_license"
    altium: Literal["requires_windows_license"] = "requires_windows_license"
    physical_testing: Literal["pending"] = "pending"
    engineering_approved: Literal[False] = False


class IntegrationCapability(Contract):
    id: Literal["knowledge", "semantic-retrieval", "ads", "ltspice", "chilaboard"]
    label: str
    state: Literal[
        "available",
        "unconfigured",
        "configured_unverified",
        "requires_license",
        "native_trace_pending",
        "unavailable",
    ]
    scope: str
    setup: str
    native_verified: Literal[False] = False


class Capabilities(Contract):
    app: Literal["ONYXUN Electronics Lab"] = "ONYXUN Electronics Lab"
    version: str
    planning: PlanningCapability
    sourcing: SourcingCapability
    execution: ExecutionCapability
    profile: ProductProfile
    delivery: DeliveryCapability
    integrations: list[IntegrationCapability]
    authentication_configured: bool


LabCapabilities = Capabilities


class Deliverable(Contract):
    id: Literal["design", "simulate", "schematic", "boq-bom", "test-debug"]
    label: str
    status: Literal[
        "pending_run", "awaiting_approval", "available", "partial", "unavailable"
    ]
    detail: str
    download_path: str | None
    filename: str | None


class DeliverableList(Contract):
    run_id: Identifier
    design_revision: Identifier
    package_sha256: Digest | None
    engineering_approved: Literal[False]
    physical_testing: Literal["pending"]
    roles: list[Deliverable] = Field(min_length=5, max_length=5)


class SchematicRegion(Contract):
    id: Identifier
    title: str = Field(min_length=1, max_length=120, pattern=r"^\S(?:[^\r\n]*\S)?$")
    bounds: list[Finite] = Field(min_length=4, max_length=4)
    references: list[Identifier] = Field(default_factory=list, max_length=256)


class NativeSchematicLayout(Contract):
    schema_version: Literal[1] = 1
    design_revision: Identifier
    preview_sha256: Digest
    schematic_sha256: Digest
    paper: str = Field(min_length=1, max_length=20)
    view_box: list[Finite] = Field(min_length=4, max_length=4)
    default_region_id: Identifier | None = None
    regions: list[SchematicRegion] = Field(min_length=1, max_length=32)

    @model_validator(mode="after")
    def safe_regions(self):
        x, y, width, height = self.view_box
        if width <= 0 or height <= 0 or any(abs(n) > 1_000_000 for n in self.view_box):
            raise ValueError("Schematic view box is not bounded and positive")
        ids = [region.id for region in self.regions]
        if len(set(ids)) != len(ids):
            raise ValueError("Schematic region IDs must be unique")
        if self.default_region_id is not None and self.default_region_id not in ids:
            raise ValueError(
                "The default region must identify a checked schematic region"
            )
        for region in self.regions:
            a, b, w, h = region.bounds
            if (
                w <= 0
                or h <= 0
                or a < x - 1e-6
                or b < y - 1e-6
                or a + w > x + width + 1e-6
                or b + h > y + height + 1e-6
            ):
                raise ValueError("A schematic region escapes the native SVG view box")
            if len(set(region.references)) != len(region.references):
                raise ValueError("Schematic region references must be unique")
        return self


class SchematicRegions(NativeSchematicLayout):
    run_id: Identifier
    project_id: Identifier
    project_version: int = Field(ge=1)
    index_sha256: Digest


class LabPreview(Contract):
    kind: Literal["schematic", "pcb", "pcb_back", "mechanical", "assembly"]
    title: str
    available: bool
    download_path: str | None
    sha256: Digest | None
    bytes: int | None = Field(ge=0)
    media_type: str | None
    inspection_only: Literal[True]
    regions: SchematicRegions | None = None


class LabPreviews(Contract):
    run_id: Identifier
    project_id: Identifier
    project_version: int = Field(ge=1)
    design_revision: Identifier
    previews: list[LabPreview]


class LabContracts(Contract):
    project: Project
    summary: ProjectSummary
    create: ProjectCreate
    revise: ProjectUpdate
    template: ProjectTemplate
    template_create: TemplateProjectCreate
    revision: ProjectRevision
    plan_request: PlanRequest
    plan: LabPlan
    run: LabRun
    approval: RunApproval
    event: RunEvent
    export_review: ExportReviewRequest
    capabilities: LabCapabilities
    skills: list[SkillManifest]
    deliverables: DeliverableList
    previews: LabPreviews
    schematic_layout: NativeSchematicLayout
    schematic_regions: SchematicRegions
