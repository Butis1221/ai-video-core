/** Writes JSON Schema files for the request and the VideoProject IR (schemas/). */
import path from 'node:path';
import { zodToJsonSchema } from 'zod-to-json-schema';
import { VideoGenerationRequest } from '../src/core/domain/request.js';
import { VideoProject } from '../src/core/domain/project.js';
import { CreativePlan, Storyboard } from '../src/core/domain/storyboard.js';
import { writeJson } from '../src/infrastructure/filesystem/safe.js';

const out = path.resolve(import.meta.dirname, '..', 'schemas');
const items: [string, Parameters<typeof zodToJsonSchema>[0]][] = [
  ['video-generation-request', VideoGenerationRequest],
  ['video-project', VideoProject],
  ['storyboard', Storyboard],
  ['creative-plan', CreativePlan],
];
for (const [name, schema] of items) {
  await writeJson(path.join(out, `${name}.schema.json`), zodToJsonSchema(schema, { name, $refStrategy: 'none', target: 'jsonSchema7' }));
  console.log(`schemas/${name}.schema.json`);
}
