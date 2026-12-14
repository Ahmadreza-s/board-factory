import { readFileSync, writeFileSync } from 'node:fs';
import { pirScenarios, simulatePir } from '../../engineering/pir-policy-firmware/policy';

const [input, output] = process.argv.slice(2);
if (!input || !output || process.argv.length !== 4) {
  console.error(
    'Usage: npm run engineering:pir:controller -- motion|restart|glitch|limit|SCENARIO.json OUTPUT.json',
  );
  process.exitCode = 2;
} else {
  try {
    const scenario = Object.hasOwn(pirScenarios, input)
      ? pirScenarios[input as keyof typeof pirScenarios]
      : JSON.parse(readFileSync(input, 'utf8'));
    const result = simulatePir(scenario);
    writeFileSync(output, JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
    console.log(
      `Modeled ${result.duration_ms} ms. Output on for ${result.on_ms} ms. Trace written to ${output}.`,
    );
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'PIR simulation failed');
    process.exitCode = 1;
  }
}
