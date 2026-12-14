# Local Streamlit benchmark viewer

> Native/reference guide retained from the previous implementation. Product navigation and public API are defined by the [standalone rewrite plan](../rewrite/plan.md) and [new Lab API](../../services/lab/API.md); former Workbench/Fabrication paths are not application routes.

The optional dashboard displays a version 1 Board Factory engineering benchmark. It shows intake results and false acceptances, separates development cases from held-out prompts, and shows package verification and physical feedback as recorded in the report. It does not change benchmark results, run engineering tools, or give approvals.

## Run locally

Install the viewer in its own project environment. Run on loopback with telemetry disabled. Select a local report with the optional script argument after `--` or leave that argument off to use the file picker.

```sh
python3 -m venv .tools/engineering-streamlit
.tools/engineering-streamlit/bin/python -m pip install -r services/engineering/requirements-streamlit.txt
.tools/engineering-streamlit/bin/python -m streamlit run scripts/engineering/streamlit_benchmark.py \
  --server.address=127.0.0.1 --server.headless=true --browser.gatherUsageStats=false \
  --theme.base=dark --theme.primaryColor='#83b5ff' -- dist/engineering/evaluation-local.json
```

By default the listener is available at [http://127.0.0.1:8501](http://127.0.0.1:8501). The app only reads the chosen report and does not send its contents to an external service. Local reports are limited to 4 MiB. To create a report, use `npm run engineering:evaluate -- --output <new-report.json>`.

The viewer was validated against the repository's actual local benchmark and its 32 passing cases. That report records that the package was not provided and physical feedback is pending.
