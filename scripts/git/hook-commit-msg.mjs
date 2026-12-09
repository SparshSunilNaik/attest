import { readFileSync } from 'node:fs';
import { checkMessage, fail } from './policy.mjs';

const message = readFileSync(process.argv[2], 'utf8');
const problems = checkMessage(message);
if (problems.length) fail('Commit message rejected', problems);
