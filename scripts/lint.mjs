import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';

const roots = ['packages', 'modules', 'examples', 'scripts', 'tests'];
const files = [];

async function visit(path) {
  let names;
  try { names = await readdir(path, { withFileTypes: true }); } catch { return; }
  for (const entry of names) {
    const full = join(path, entry.name);
    if (entry.isDirectory()) await visit(full);
    else if (/\.(ts|mjs)$/.test(entry.name)) files.push(full);
  }
}
for (const root of roots) await visit(root);

const errors = [];
for (const file of files) {
  const text = await readFile(file, 'utf8');
  if (!text.endsWith('\n')) errors.push(`${file}: missing final newline`);
  if (/[ \t]+$/m.test(text)) errors.push(`${file}: trailing whitespace`);
}
if (errors.length) {
  console.error(errors.join('\n'));
  process.exit(1);
}
console.log(`Lint passed for ${files.length} source files.`);
