import path from 'node:path';
import { runDoctor } from '../infrastructure/resources/doctor.js';
const [cmd] = process.argv.slice(2);
const root = process.cwd();
if (cmd === 'doctor') {
  const r = await runDoctor({ cwd: root, reportsDir: path.join(root, 'reports') });
  console.log(JSON.stringify({ profile: r.recommendedProfile, feasible: r.feasible }, null, 2));
}
