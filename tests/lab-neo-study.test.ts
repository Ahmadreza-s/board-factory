import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import analysis from '../engineering/projects/neo-x2-wifi.analysis.json';
import imported from '../engineering/projects/neo-x2-wifi.import.json';
import reviewed from '../engineering/projects/neo-x2-wifi.study.json';
import {
  canonicalJson,
  computeReferenceStudy,
  referenceStudyCsv,
  referenceStudyMarkdown,
  sha256Text,
} from '../scripts/lab/neo-study.mjs';

type Study = typeof reviewed;
const study = (await computeReferenceStudy(analysis)) as Study;
const row = (id: string, model = 'NEO 2500M-X2') => {
  const found = study.calculations.find((item) => item.id === model + ':' + id);
  assert.ok(found, id);
  return found;
};
const close = (actual: number, expected: number) =>
  assert.ok(Math.abs(actual - expected) <= 0.000001, `${actual} != ${expected}`);

test('source/import identity and full reproducible result match the reviewed data', async () => {
  assert.equal(imported.request.documents[0].text, analysis.source.extracted_text);
  assert.equal(await sha256Text(analysis.source.extracted_text), analysis.source.text_sha256);
  assert.equal(study.analysis_sha256, await sha256Text(canonicalJson(analysis)));
  assert.equal(study.source_sha256, analysis.source.sha256);
  assert.equal(canonicalJson(study), canonicalJson(reviewed));
  assert.equal(study.calculations.length, 785);
  assert.equal(study.variant_summaries.length, 5);
  assert.equal(new Set(study.calculations.map((item) => item.id)).size, 785);
});

test('nominal current is independently P/V at all fifteen source cells', () => {
  for (const variant of analysis.variants) {
    for (const [voltageLabel, printed] of Object.entries(variant.nominal_ac_current_a)) {
      const voltage = Number(voltageLabel.replace('V', ''));
      const calculated = row('nominal-current:' + voltage, variant.model);
      close(calculated.result, variant.ac_nominal_power_w / voltage);
      assert.ok(Math.abs(variant.ac_nominal_power_w / voltage - printed) <= 0.005 + 1e-10);
      assert.equal(calculated.status, 'consistent');
    }
  }
});

test('PV conditional ceilings respect the four-function input and nameplate caps', () => {
  for (const variant of analysis.variants) {
    for (const voltage of analysis.numerical_study.scenarios.mpp_voltage_v) {
      close(row('pv-dc:' + voltage, variant.model).result, 4 * voltage * 18);
      close(
        row('pv-ac:' + voltage, variant.model).result,
        Math.min(
          variant.ac_nominal_power_w,
          variant.max_apparent_power_va,
          4 * voltage * 18 * 0.965,
        ),
      );
      close(
        row('pv-required-current:' + voltage, variant.model).result,
        variant.ac_nominal_power_w / (4 * voltage * 0.965),
      );
    }
  }
  close(row('pv-ac:16').result, 1111.68);
  close(row('pv-nameplate-voltage').result, 2500 / (4 * 18 * 0.965));
});

test('low-grid-voltage and PF0.8 are limited by both literal current and VA', () => {
  close(row('ac-apparent:180:0.8').result, 180 * 11.36);
  close(row('ac-real:180:0.8').result, 180 * 11.36 * 0.8);
  close(row('ac-required-current:180:1').result, 2500 / 180);
  close(row('ac-real:230:0.8').result, 2000);
  close(row('ac-reactive:230:0.8').result, 1500);
  close(row('ac-reactive:230:1').result, 0);
  assert.ok(row('ac-real:230:0.8').result < 2500);
  // The literal 7.27 A maximum stays literal; table rounding grants no extra current.
  close(row('ac-apparent:220:1', 'NEO 1600M-X2').result, 220 * 7.27);
});

test('losses and required thermal budgets use conditional source and sensitivity cases', () => {
  close(row('loss:0.965:1').result, 2500 * (1 / 0.965 - 1));
  close(row('loss:0.9:0.5').result, 1250 * (1 / 0.9 - 1));
  close(row('dc-demand:0.95:0.25').result, 625 / 0.95);
  close(row('thermal-budget:0.965:1:40').result, 40 / (2500 * (1 / 0.965 - 1)));
  assert.equal(
    study.part_information_gaps.find((gap) => gap.id === 'GAP-MECHANICAL')?.quantity,
    null,
  );
});

test('97.3% remains a separate disputed comparator and never replaces WiFi envelope efficiency', () => {
  close(row('disputed-page-loss').result, 2500 * (1 / 0.973 - 1));
  close(row('efficiency-loss-difference').result, 2500 * (1 / 0.965 - 1) - 2500 * (1 / 0.973 - 1));
  assert.ok(
    study.calculations
      .filter((item) => item.tool_id === 'pv-envelope')
      .every((item) => item.inputs.assumed_conversion_efficiency === 0.965),
  );
  assert.equal(analysis.facts.find((fact) => fact.id === 'efficiency')?.value, '96.5');
});

test('source ambiguity, unknown component quantities and physical/native scope remain explicit', () => {
  assert.equal(analysis.facts.find((fact) => fact.id === 'strings-per-mppt')?.value, '1/1');
  assert.equal(
    analysis.facts.find((fact) => fact.id === 'ac-frequency')?.value,
    '50 Hz: 45-55; 60 Hz: 55-60',
  );
  assert.ok(
    study.checks.some((check) => check.id === 'source-ambiguities' && check.status === 'open'),
  );
  assert.ok(
    study.requirements.some(
      (requirement) =>
        requirement.id === 'REQ-NATIVE-DESIGN' && requirement.status === 'not_supplied',
    ),
  );
  assert.ok(
    study.part_information_gaps.every((gap) => gap.quantity === null && gap.selected_mpn === null),
  );
  assert.equal(study.scope.native_simulation, false);
  assert.equal(study.scope.native_design, false);
  assert.equal(study.scope.engineering_approved, false);
  assert.equal(study.scope.manufacturing_ready, false);
});

test('calculator snapshots input and output edits cannot rewrite source data', async () => {
  const input = structuredClone(analysis);
  const before = canonicalJson(input);
  const computed = (await computeReferenceStudy(input)) as Study;
  computed.scenarios.mpp_voltage_v[0] = 17;
  computed.assumptions[0].label = 'modified result';
  assert.equal(canonicalJson(input), before);
});

test('changed extraction, source claims and model cells fail closed', async () => {
  const changedText = structuredClone(analysis);
  changedText.source.extracted_text += ' changed';
  await assert.rejects(computeReferenceStudy(changedText), /source text differs/);
  const changedEfficiency = structuredClone(analysis);
  changedEfficiency.facts.find((fact) => fact.id === 'efficiency')!.value = '97.3';
  await assert.rejects(computeReferenceStudy(changedEfficiency), /source fact changed: efficiency/);
  const changedCurrent = structuredClone(analysis);
  changedCurrent.variants[0].nominal_ac_current_a['220V'] = 7.28;
  await assert.rejects(computeReferenceStudy(changedCurrent), /nominal-current cell changed/);
});

test('invalid scenarios and invented component selections cannot enter the study', async () => {
  for (const invalid of [0, Number.NaN, Number.POSITIVE_INFINITY]) {
    const input = structuredClone(analysis);
    input.numerical_study.scenarios.power_factor_magnitude[0] = invalid;
    await assert.rejects(computeReferenceStudy(input));
  }
  const badEfficiency = structuredClone(analysis);
  badEfficiency.numerical_study.scenarios.conversion_efficiency[1] = 0.973;
  await assert.rejects(computeReferenceStudy(badEfficiency), /efficiency scenario/);
  const invented = structuredClone(analysis) as unknown as {
    numerical_study: { part_information_gaps: { quantity: number | null }[] };
  };
  invented.numerical_study.part_information_gaps[0].quantity = 4;
  await assert.rejects(computeReferenceStudy(invented), /invented quantities/);
});

test('canonical hashes agree with Node SHA-256 and exports omit raw extracted source', async () => {
  assert.equal(
    canonicalJson({ z: [2, { b: false, a: null }], a: 1 }),
    '{"a":1,"z":[2,{"a":null,"b":false}]}',
  );
  assert.equal(await sha256Text('abc'), createHash('sha256').update('abc').digest('hex'));
  assert.throws(() => canonicalJson({ invalid: undefined }), /plain JSON/);
  assert.throws(() => canonicalJson({ invalid: Number.NaN }), /finite/);
  const csv = referenceStudyCsv(study);
  assert.equal(csv.trimEnd().split('\n').length, 786);
  assert.ok(csv.includes('"NEO 2500M-X2:ac-real:230:0.8"'));
  const markdown = referenceStudyMarkdown(study);
  assert.ok(markdown.includes(study.source_sha256) && markdown.includes('785 numerical rows'));
  assert.ok(!JSON.stringify(study).includes(analysis.source.extracted_text));
  assert.ok(!csv.includes(analysis.source.extracted_text));
  assert.ok(!markdown.includes(analysis.source.extracted_text));
});
