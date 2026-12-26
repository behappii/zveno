import type { Rollup } from 'vite';

// Follow the initial JS and CSS graph without crossing dynamic imports.
export function initialFiles(output: Rollup.RollupOutput['output']) {
  const files = new Map(output.map(file => [file.fileName, file]));
  const initial = new Set<string>();
  function visit(name: string) {
    if (initial.has(name)) return;
    const file = files.get(name);
    if (!file) return;
    initial.add(name);
    if (file.type !== 'chunk') return;
    file.imports.forEach(visit);
    file.viteMetadata?.importedCss.forEach(visit);
  }
  for (const file of output) {
    if (file.type === 'chunk' && file.isEntry) visit(file.fileName);
  }
  return initial;
}
