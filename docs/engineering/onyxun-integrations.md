# ONYXUN engineering integrations

> Native/reference guide retained from the previous implementation. Product navigation and public API are defined by the [standalone rewrite plan](../rewrite/plan.md) and [new Lab API](../../services/lab/API.md); former Workbench/Fabrication paths are not application routes.

Board Factory remains the integrated workbench. Its supported design family is the low-voltage STM32 sensor/controller. The additional integrations extend planning, evidence review, sourcing, and numerical checks within that envelope.

## Engineering agents and review

The new project planner runs Requirements, Hardware, and Verification roles. Local mode uses the reviewed STM32 rules and can run offline. The optional OpenAI Python SDK provider prioritizes observations from normalized evidence in each role. An approved STM32 design archives the reproducible local agent plan at `verification/agent-plan.json` in its review ZIP. See the [planning guide](agent-planning.md).

Both native execution paths require the operator to accept the versioned generation plan. After verification, a separate operator action releases the exact package hash. A package from before mandatory reviews needs a new reviewed run for export. Physical validation and engineering sign-off are tracked independently.

## Specialty simulation and sourcing

**Simulation → Specialty simulators** reports which optional executables it detects. The CLI runs fixed Simulink, Simscape Electrical, and ADS references when the corresponding licensed tools are installed. It can also import external traces, run analytical references, and check these fixtures with native ngspice. See the [specialty simulation guide](specialty-simulation.md).

**Fabrication → Supplier availability and pricing** requests quotes for the exact populated manufacturer part numbers from a successful reviewed STM32 design. The Mouser observations are transient. Archived local supplier evidence can still be checked separately. See the [supplier guide](supplier-bom.md).

## Local knowledge and experiment tools

The [source document and retrieval workflow](engineering-knowledge.md) prepares provenance-bearing documents for the **Source documents** input in Fabrication. The [Streamlit benchmark viewer](streamlit-benchmark.md) presents saved engineering evaluations.

The optional MLflow tracker records the benchmark ID, source digest, timing and outcome counts in a local SQLite database. It records numeric summaries without storing the prompts or submitting the project to a tracking server. Install it separately from the engineering service environment.

```sh
python3.12 -m venv .tools/engineering-mlflow
.tools/engineering-mlflow/bin/python -m pip install -r services/engineering/requirements-mlflow.txt
npm run engineering:evaluate -- --output dist/engineering/onyxun-benchmark.json
.tools/engineering-mlflow/bin/python scripts/engineering/track_evaluation.py \
  --report dist/engineering/onyxun-benchmark.json --store dist/engineering/mlflow
```

## Qualification

Live provider runs depend on explicitly configured OpenAI and Mouser credentials. Native MATLAB/Simulink/Simscape and Keysight ADS reference execution depends on the corresponding licensed installations. Layout-dependent 3D EM analysis, physical board validation, and production sign-off remain open.
