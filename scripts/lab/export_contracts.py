"""Export the standalone lab's canonical Python contracts to schema and TypeScript."""

import argparse
import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(ROOT / "services/lab"), str(ROOT / "services/engineering")]
from lab_app.models import LabContracts


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    schema = LabContracts.model_json_schema()
    schema["$schema"] = "https://json-schema.org/draft/2020-12/schema"
    schema["$id"] = "https://onyxun.local/lab/v1"
    path = ROOT / "engineering/contracts/lab.schema.json"
    if args.check:
        if not path.is_file() or json.loads(path.read_text()) != schema:
            raise SystemExit("Stale lab contract; run npm run lab:contracts")
    else:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(schema, indent=2, ensure_ascii=False) + "\n")
    # The existing pinned generator packages normalize JSON/types exactly once.
    program = """
import {readFile,writeFile} from 'node:fs/promises';
import {compile} from 'json-schema-to-typescript';
import prettier from 'prettier';
const schemaPath='engineering/contracts/lab.schema.json';
const typesPath='src/lab/contracts.generated.ts';
const raw=await readFile(schemaPath,'utf8');
const config=await prettier.resolveConfig(schemaPath);
const json=await prettier.format(raw,{...config,parser:'json'});
const source=await compile(JSON.parse(raw),'LabContracts',{additionalProperties:false,bannerComment:'/* Generated from engineering/contracts/lab.schema.json. Do not edit. */'});
const types=await prettier.format(source,{...config,parser:'typescript'});
const check=process.env.LAB_CONTRACT_CHECK==='1';
if(check) {
  if(raw!==json || await readFile(typesPath,'utf8')!==types) throw Error('Stale generated lab contract formatting/types');
} else {await writeFile(schemaPath,json);await writeFile(typesPath,types);}
"""
    import os

    result = subprocess.run(
        ["node", "--input-type=module", "-e", program],
        cwd=ROOT,
        env={**os.environ, "LAB_CONTRACT_CHECK": "1" if args.check else "0"},
        check=False,
    )
    if result.returncode:
        raise SystemExit(result.returncode)
    print("Standalone lab JSON Schema and TypeScript contracts are current")


if __name__ == "__main__":
    main()
