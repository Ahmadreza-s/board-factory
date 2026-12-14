"""Project use cases bind advisory planning to immutable reviewed native inputs."""

import uuid

from board_engineering.agent_planning import plan_engineering
from board_engineering.config import digest, now
from board_engineering.intake import assess
from board_engineering.models import RunCreate
from board_engineering.registry import Registry
from board_engineering.store import Conflict

from .models import LabPlan

ACTIONS = [
    "Generate the reviewed STM32 native schematic and route a new two-layer PCB.",
    "Run electrical, connectivity, simulation, firmware and enclosure checks for this exact brief revision.",
    "Prepare five engineering deliveries and hold native/manufacturing export for separate package-hash approval.",
]


def engine_bundle(project, assessment, agent_plan, registry, timeout_seconds):
    if assessment.status != "ready" or assessment.design is None:
        raise Conflict("Resolve the current brief before approving native generation")
    if (
        agent_plan.request_hash != assessment.request_hash
        or agent_plan.design_revision != assessment.design.revision
    ):
        raise Conflict(
            "Planning observations do not match the current engineering assessment"
        )
    request = RunCreate(
        skill_id="stm32-sensor-control",
        design=assessment.design,
        prompt_request=project.request,
        timeout_seconds=timeout_seconds,
    )
    bundle = registry.bundle(request)
    # The application provenance is data, not an executable capability. It is part
    # of the accepted input hash and archived by the native workflow unchanged.
    bundle["application"] = {
        "id": "onyxun-electronics-lab",
        "project_id": project.id,
        "project_version": project.version,
        "request_hash": assessment.request_hash,
        "agent_plan": agent_plan.model_dump(mode="json"),
    }
    return request, bundle


def assess_project(store, project_id):
    project = store.get(project_id)
    assessment = assess(project.request, store.settings.root)
    return store.cache_assessment(project_id, project.version, assessment)


def plan_project(store, project_id, mode="local", timeout_seconds=900):
    project = store.get(project_id)
    assessment = assess(project.request, store.settings.root)
    advisory = plan_engineering(project.request, store.settings.root, mode=mode)
    fingerprint = None
    if assessment.status == "ready":
        _, bundle = engine_bundle(
            project,
            assessment,
            advisory,
            Registry(store.settings.root),
            timeout_seconds,
        )
        fingerprint = digest(bundle)
    plan = LabPlan(
        id=uuid.uuid4().hex,
        project_id=project.id,
        version=project.version,
        input_hash=fingerprint,
        design_revision=assessment.design.revision if assessment.design else None,
        actions=ACTIONS if fingerprint else [],
        assessment=assessment,
        agent_plan=advisory,
        timeout_seconds=timeout_seconds,
        created_at=now(),
    )
    return store.save_plan(plan)


def start_run(store, project_id, approval, key=None):
    project = store.get(project_id)
    if project.version != approval.version:
        raise Conflict(
            "The brief version changed; review its current plan before generating"
        )
    plan = project.plan
    if plan is None or plan.version != project.version or plan.input_hash is None:
        raise Conflict("Prepare and review a ready plan for this brief version first")
    if (
        approval.input_hash != plan.input_hash
        or approval.timeout_seconds != plan.timeout_seconds
    ):
        raise Conflict("Generation approval does not match the reviewed input/deadline")
    assessment = assess(project.request, store.settings.root)
    request, bundle = engine_bundle(
        project,
        assessment,
        plan.agent_plan,
        Registry(store.settings.root),
        approval.timeout_seconds,
    )
    if digest(bundle) != plan.input_hash:
        raise Conflict(
            "Engineering sources changed after planning; prepare and review a new plan"
        )
    engine_key = f"lab:{project.id}:" + (key or uuid.uuid4().hex)
    record, created = store.engine.create_bound(
        request.model_dump(mode="json"),
        bundle,
        project_id=project.id,
        version=project.version,
        plan_id=plan.id,
        key=engine_key,
        reviewer=approval.reviewer,
    )
    return store.run(record["id"]), created
