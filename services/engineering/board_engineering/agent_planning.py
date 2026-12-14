"""Grounded, advisory planning across independent engineering roles."""

from __future__ import annotations

import os
from pathlib import Path
from typing import Literal, Protocol, TypedDict

from langgraph.graph import END, START, StateGraph
from pydantic import Field, ValidationError

from .config import ROOT, canonical
from .intake import assess
from .models import (
    Contract,
    Digest,
    Identifier,
    IntakeFact,
    IntakeQuestion,
    PromptAssessment,
    PromptRequest,
)
from .pilot_model import check_rules

AgentRole = Literal["requirements", "hardware", "verification"]
AgentOutcome = Literal["ready", "blocked", "planned", "skipped"]
PlanMode = Literal["local", "openai"]
IntakeStatus = Literal["ready", "needs_clarification", "unsupported"]

ROLE_TASKS: dict[AgentRole, str] = {
    "requirements": "Prioritize traceable needs and blockers that influence the engineering brief.",
    "hardware": "Prioritize component, pin mapping, and geometry evidence that influence the draft.",
    "verification": "Prioritize proposed checks that distinguish virtual evidence from physical evidence.",
}


class AgentPlanningError(RuntimeError):
    def __init__(self, message: str, *, status_code: int = 502):
        super().__init__(message)
        self.status_code = status_code


class AgentObservation(Contract):
    evidence_id: Identifier
    observation: str


class AgentReport(Contract):
    role: AgentRole
    outcome: AgentOutcome
    focus_ids: list[Identifier]
    observations: list[AgentObservation]


class EngineeringAgentPlan(Contract):
    assessment_status: IntakeStatus
    request_hash: Digest
    design_revision: Identifier | None
    agent_reports: list[AgentReport]
    facts: list[IntakeFact]
    questions: list[IntakeQuestion]
    unsupported: list[str]
    recommended_checks: list[Identifier]
    mode: PlanMode
    engineering_approved: Literal[False] = False
    execution_authorized: Literal[False] = False


class AgentSelection(Contract):
    """The provider can rank observations inside the role's evidence set."""

    evidence_ids: list[Identifier] = Field(min_length=1, max_length=4)


class AgentProvider(Protocol):
    def select(
        self,
        role: AgentRole,
        candidates: list[AgentObservation],
        preceding_focus: list[str],
    ) -> AgentSelection: ...


class OpenAIProvider:
    def __init__(self, client, model: str):
        self.client = client
        self.model = model

    def close(self):
        self.client.close()

    @classmethod
    def from_env(cls):
        key = os.environ.get("OPENAI_API_KEY", "").strip()
        model = os.environ.get("BOARD_FACTORY_ENGINEERING_OPENAI_MODEL", "").strip()
        if not key or not model:
            raise AgentPlanningError(
                "OpenAI planning needs OPENAI_API_KEY and BOARD_FACTORY_ENGINEERING_OPENAI_MODEL.",
                status_code=503,
            )
        try:
            from openai import OpenAI
        except ImportError:
            raise AgentPlanningError(
                "Install services/engineering/requirements-openai.txt for OpenAI planning.",
                status_code=503,
            ) from None
        return cls(
            OpenAI(
                api_key=key,
                base_url="https://api.openai.com/v1",
                timeout=8.0,
                max_retries=0,
            ),
            model,
        )

    def select(
        self,
        role: AgentRole,
        candidates: list[AgentObservation],
        preceding_focus: list[str],
    ) -> AgentSelection:
        try:
            result = self.client.responses.parse(
                model=self.model,
                store=False,
                max_output_tokens=600,
                instructions=(
                    f"{ROLE_TASKS[role]} Select and order 1 to 4 distinct evidence IDs "
                    "from candidates. The preceding focus IDs are context only. "
                    "You cannot authorize execution, modify a design or certify evidence."
                ),
                input=canonical(
                    {
                        "role": role,
                        "candidates": [
                            item.model_dump(mode="json") for item in candidates
                        ],
                        "preceding_focus": preceding_focus,
                    }
                ),
                text_format=AgentSelection,
            )
        except Exception:  # noqa: BLE001 - sanitize provider exceptions at this external boundary
            # Provider errors can contain private payloads or account information.
            raise AgentPlanningError(
                "OpenAI planning did not return usable evidence."
            ) from None
        if result.status != "completed" or result.output_parsed is None:
            raise AgentPlanningError("OpenAI planning was refused or incomplete.")
        return result.output_parsed


class PlanState(TypedDict, total=False):
    assessment: PromptAssessment
    agent_reports: list[AgentReport]
    recommended_checks: list[str]


def plan_engineering(
    request: PromptRequest,
    root: Path = ROOT,
    *,
    mode: PlanMode = "local",
    provider: AgentProvider | None = None,
) -> EngineeringAgentPlan:
    if mode not in ("local", "openai") or (mode == "local" and provider is not None):
        raise ValueError("Invalid engineering planner mode or provider")
    owned_provider = (
        OpenAIProvider.from_env() if mode == "openai" and provider is None else None
    )
    try:
        return _assemble_plan(
            request, root, mode, provider if provider is not None else owned_provider
        )
    finally:
        if owned_provider is not None:
            owned_provider.close()


def _assemble_plan(
    request: PromptRequest,
    root: Path,
    mode: PlanMode,
    provider: AgentProvider | None,
) -> EngineeringAgentPlan:
    def report(
        state: PlanState,
        role: AgentRole,
        outcome: AgentOutcome,
        evidence: list[tuple[str, str]],
    ):
        candidates = [
            AgentObservation(evidence_id=key, observation=value)
            for key, value in evidence
        ]
        focus = []
        if provider is not None and outcome != "skipped":
            prior = [
                identifier
                for previous in state["agent_reports"]
                for identifier in previous.focus_ids
            ]
            try:
                focus = AgentSelection.model_validate(
                    provider.select(role, candidates, prior).model_dump()
                ).evidence_ids
            except (AttributeError, ValidationError):
                raise AgentPlanningError(
                    "The provider returned an invalid evidence selection."
                ) from None
            by_id = {item.evidence_id: item for item in candidates}
            if len(focus) != len(set(focus)) or any(key not in by_id for key in focus):
                raise AgentPlanningError(
                    f"The {role} agent selected unknown or repeated evidence."
                )
            focused = set(focus)
            candidates = [
                *[by_id[key] for key in focus],
                *[item for item in candidates if item.evidence_id not in focused],
            ]
        elif outcome != "skipped":
            focus = [item.evidence_id for item in candidates[:2]]
        return {
            "agent_reports": [
                *state["agent_reports"],
                AgentReport(
                    role=role, outcome=outcome, focus_ids=focus, observations=candidates
                ),
            ]
        }

    def requirements(state: PlanState):
        result = assess(request, root)
        candidate = result.spec
        evidence = [
            ("intake-status", f"Reviewed requirements status: {result.status}."),
            (
                "source-span-count",
                f"{len(result.facts)} source spans matched by the intake rules.",
            ),
        ]
        if result.questions or result.unsupported:
            evidence.insert(
                0,
                (
                    "blocking-requirements",
                    (
                        f"{len(result.questions)} unresolved questions and "
                        f"{len(result.unsupported)} unsupported findings."
                    ),
                ),
            )
        if result.status == "ready" and candidate is not None:
            evidence += [
                (
                    "regulated-input",
                    f"Regulated board supply: {candidate.supply_v:g} V.",
                ),
                (
                    "analog-envelope",
                    (
                        f"{candidate.adc_channels} analog channel(s) from "
                        f"{candidate.adc_min_v:g} to {candidate.adc_max_v:g} V, "
                        f"nominal cutoff {candidate.cutoff_hz:g} Hz."
                    ),
                ),
            ]
        return {
            "assessment": result,
            **report(
                state,
                "requirements",
                "ready" if result.status == "ready" else "blocked",
                evidence,
            ),
        }

    def hardware(state: PlanState):
        result = state["assessment"]
        draft, spec = result.design, result.spec
        if result.status != "ready" or draft is None or spec is None:
            return report(
                state,
                "hardware",
                "skipped",
                [
                    (
                        "hardware-deferred",
                        "Resolve the intake findings before proposing hardware.",
                    )
                ],
            )
        rules = check_rules(draft, spec, root)
        return report(
            state,
            "hardware",
            "planned",
            [
                (
                    "mcu-footprint",
                    f"The reviewed draft uses {draft.firmware.part_number} and the controlled pinout.",
                ),
                (
                    "hardware-contract",
                    (
                        f"{len(draft.parts)} parts, {len(draft.nets)} named nets and "
                        f"{len(draft.firmware.signals)} assigned firmware signals."
                    ),
                ),
                (
                    "pcb-geometry",
                    (
                        f"{len(draft.geometry.copper_layers)} copper layers, "
                        f"{draft.geometry.width_mm:g} × {draft.geometry.height_mm:g} mm."
                    ),
                ),
                (
                    "design-rules",
                    f"{len(rules['checks'])} reviewed model rules checked.",
                ),
            ],
        )

    def verification(state: PlanState):
        result = state["assessment"]
        if result.status != "ready" or result.design is None:
            return {
                **report(
                    state,
                    "verification",
                    "skipped",
                    [
                        (
                            "verification-deferred",
                            "A ready draft is required to plan its checks.",
                        )
                    ],
                ),
                "recommended_checks": [],
            }
        requirements = result.design.requirements
        proposed = [
            (
                condition.id,
                (
                    f"{condition.acceptance.replace('_', ' ').capitalize()} pending for "
                    f"{condition.id}. Planned test IDs: {', '.join(condition.test_ids)}."
                ),
            )
            for condition in requirements
        ]
        return {
            **report(state, "verification", "planned", proposed),
            "recommended_checks": list(
                dict.fromkeys(
                    test for condition in requirements for test in condition.test_ids
                )
            ),
        }

    graph = StateGraph(PlanState)
    graph.add_node("requirements", requirements)
    graph.add_node("hardware", hardware)
    graph.add_node("verification", verification)
    graph.add_edge(START, "requirements")
    graph.add_edge("requirements", "hardware")
    graph.add_edge("hardware", "verification")
    graph.add_edge("verification", END)
    result = graph.compile().invoke({"agent_reports": []})
    assessment = result["assessment"]
    return EngineeringAgentPlan(
        assessment_status=assessment.status,
        request_hash=assessment.request_hash,
        design_revision=(
            assessment.design.revision
            if assessment.status == "ready" and assessment.design is not None
            else None
        ),
        agent_reports=result["agent_reports"],
        facts=assessment.facts,
        questions=assessment.questions,
        unsupported=assessment.unsupported,
        recommended_checks=result["recommended_checks"],
        mode=mode,
    )
