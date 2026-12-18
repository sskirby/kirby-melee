#!/usr/bin/env node
// Writes docs/config-reference.md from the field descriptions in the code
// (src/ship-fields.ts, src/abilities/). test/config-docs.test.ts fails while it is out of date.
import { writeFile } from 'node:fs/promises';
import { configReference } from '../src/config-docs.ts';

await writeFile(new URL('../docs/config-reference.md', import.meta.url), configReference());
console.log('Wrote docs/config-reference.md');
