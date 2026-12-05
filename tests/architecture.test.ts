// Architecture guard: import boundaries, forbidden tokens and limit relations, checked by scanning
// the repo. Biome only bans globally forbidden imports; every per-folder rule lives here.
// Catalog ↔ registry checks need client (DOM-typed) modules: see src/layers/catalog.test.ts.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, posix, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  ANALYSIS_HOP_S,
  HISTORY_FRAMES_PER_ROW,
  HISTORY_TEX_MAX_ROWS,
  MAX_DURATION_S,
} from '../shared/limits.ts';
import { ANALYSIS_RATE, HOP } from '../src/analysis/types.ts';

interface SourceFile {
  /** Repo-relative, '/'-separated. */
  path: string;
  /** Comments blanked, line breaks kept: prose about a banned token never fails a rule. */
  code: string;
}

interface ValueImport {
  line: number;
  specifier: string;
}

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SKIPPED_DIRS = new Set(['node_modules', 'dist']);

/** Every .ts file under `dir`; a folder that does not exist yet yields none. */
function walk(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return SKIPPED_DIRS.has(entry.name) ? [] : walk(path);
    return entry.name.endsWith('.ts') ? [path] : [];
  });
}

/** Strings are matched first so a '//' inside a string literal is not taken for a comment. */
function stripComments(source: string): string {
  return source.replace(
    /(["'`])(?:\\.|(?!\1)[^\\\n])*\1|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g,
    (match: string, quote?: string) => (quote ? match : match.replace(/[^\n]/g, ' ')),
  );
}

// One pattern per value form. `import type …` and `export type … from` fit none of them: they are
// erased at build time. Inline `{ type A }` still counts (verbatimModuleSyntax keeps the import).
const VALUE_IMPORT_PATTERNS = [
  // import a / { b } / * as c / a, { b } from 'm'
  /^[ \t]*import\s+(?:[\w$]+\s*,\s*)?(?:[\w$]+|\{[^}]*\}|\*\s*as\s+[\w$]+)\s*from\s*['"]([^'"]+)['"]/gm,
  // export { a } / * / * as b from 'm'
  /^[ \t]*export\s*(?:\{[^}]*\}|\*(?:\s*as\s+[\w$]+)?)\s*from\s*['"]([^'"]+)['"]/gm,
  // import 'm' (side effect)
  /^[ \t]*import\s*['"]([^'"]+)['"]/gm,
  // import('m') (dynamic)
  /\bimport\s*\(\s*['"]([^'"]+)['"]/g,
];

function valueImports(code: string): ValueImport[] {
  return VALUE_IMPORT_PATTERNS.flatMap((pattern) =>
    [...code.matchAll(pattern)].map((match) => ({
      line: code.slice(0, match.index).split('\n').length,
      specifier: match[1] ?? '',
    })),
  ).sort((a, b) => a.line - b.line);
}

// Tests are not shipped: they may read fixtures with node:fs, so only app code is scanned.
const FILES: readonly SourceFile[] = ['shared', 'server', 'src', 'spikes']
  .flatMap((dir) => walk(join(ROOT, dir)))
  .filter((path) => !path.endsWith('.test.ts'))
  .map((path) => ({
    path: relative(ROOT, path).split(sep).join('/'),
    code: stripComments(readFileSync(path, 'utf8')),
  }));

function importOffenses(
  files: readonly SourceFile[],
  isBanned: (specifier: string, path: string) => boolean,
): string[] {
  return files.flatMap((file) =>
    valueImports(file.code)
      .filter(({ specifier }) => isBanned(specifier, file.path))
      .map(({ line, specifier }) => `${file.path}:${line} imports '${specifier}'`),
  );
}

function tokenOffenses(files: readonly SourceFile[], token: RegExp): string[] {
  return files.flatMap((file) =>
    file.code.split('\n').flatMap((text, index) => {
      const hit = token.exec(text);
      return hit ? [`${file.path}:${index + 1} uses '${hit[0]}'`] : [];
    }),
  );
}

const inPaths =
  (...patterns: RegExp[]) =>
  (file: SourceFile): boolean =>
    patterns.some((pattern) => pattern.test(file.path));

const TYPES_FILE = /^src\/(.+\/)?types\.ts$/;
const isTypesFile = inPaths(TYPES_FILE);
// No three, DOM or Node: testable under plain Vitest and shareable by the worker, the UI and the
// server. TYPES_FILE and *.params.ts also cover layers/{types,common.params}.ts and app/types.ts.
const isPure = inPaths(
  /^shared\//,
  /^src\/(core|features|params|color|presets)\//,
  /^src\/analysis\/(?!(analyze\.worker|runAnalysis)\.ts$)/,
  /^src\/app\/(settings|queue)\.ts$/,
  /^src\/layers\/catalog\.ts$/,
  /^src\/.+\.params\.ts$/,
  TYPES_FILE,
);
const isVisualCode = inPaths(/^src\/(layers|gpu|features|params|color|analysis|engine)\//);
// Wall-clock readers by design: they measure the display, never drive a visual.
const CLOCK_READERS = new Set(['src/engine/viewport.ts', 'src/engine/debugStats.ts']);

describe('architecture scanner (self-test)', () => {
  it('scans the repository', () => {
    expect(FILES.map((file) => file.path)).toContain('shared/limits.ts');
  });

  it('catches every value import form and ignores type-only and commented imports', () => {
    const code = [
      "import type { A } from 'type-named';",
      "import type B from 'type-default';",
      "import type * as C from 'type-namespace';",
      "export type { D } from 'type-reexport';",
      "export type * from 'type-star';",
      "// import e from 'line-comment';",
      "/* await import('block-comment'); */",
      "import f from 'default';",
      'import {',
      '  g,',
      '  type H,',
      "} from 'named';",
      "import * as i from 'namespace';",
      "import j, { k } from 'mixed';",
      "import 'side-effect';",
      "export { l } from 'reexport';",
      "export * from 'star';",
      "export * as m from 'star-as';",
      "const n = await import('dynamic');",
      "const url = 'https://example.com'; import('after-string');",
    ].join('\n');

    expect(valueImports(stripComments(code))).toEqual([
      { line: 8, specifier: 'default' },
      { line: 9, specifier: 'named' },
      { line: 13, specifier: 'namespace' },
      { line: 14, specifier: 'mixed' },
      { line: 15, specifier: 'side-effect' },
      { line: 16, specifier: 'reexport' },
      { line: 17, specifier: 'star' },
      { line: 18, specifier: 'star-as' },
      { line: 19, specifier: 'dynamic' },
      { line: 20, specifier: 'after-string' },
    ]);
  });
});

describe('architecture', () => {
  it('pure modules never value-import three, tweakpane, mediabunny or node:*', () => {
    const offenses = importOffenses(FILES.filter(isPure), (specifier) =>
      /^(three|tweakpane|@tweakpane\/|mediabunny|node:)/.test(specifier),
    );
    expect(
      offenses,
      'Pure modules must stay free of three, tweakpane, mediabunny and node:*',
    ).toEqual([]);
  });

  it('pure modules (except src/**/types.ts) never touch DOM globals', () => {
    const files = FILES.filter((file) => isPure(file) && !isTypesFile(file));
    const offenses = tokenOffenses(files, /\b(document\.|window\.|navigator\.|localStorage\b)/);
    expect(offenses, 'Pure modules must not use DOM globals: inject them from the caller').toEqual(
      [],
    );
  });

  it('src never imports from server/', () => {
    const offenses = importOffenses(
      FILES.filter(inPaths(/^src\//)),
      (specifier, path) =>
        specifier.startsWith('.') &&
        /^server(\/|$)/.test(posix.join(posix.dirname(path), specifier)),
    );
    expect(
      offenses,
      'src/ must reach the server through HTTP only (shared/ holds the contracts)',
    ).toEqual([]);
  });

  it('tweakpane and mediabunny stay behind their adapters', () => {
    const offenses = importOffenses(
      FILES,
      (specifier, path) =>
        (/^(tweakpane|@tweakpane\/)/.test(specifier) && path !== 'src/ui/panel/tweakpane.ts') ||
        (/^mediabunny/.test(specifier) && !/^(src\/export\/|spikes\/export)/.test(path)),
    );
    expect(
      offenses,
      'Only src/ui/panel/tweakpane.ts imports tweakpane; only src/export/** (and spikes/export*) import mediabunny',
    ).toEqual([]);
  });

  it('visual code is deterministic (no wall clock, Math.random or TSL time)', () => {
    const files = FILES.filter((file) => isVisualCode(file) && !CLOCK_READERS.has(file.path));
    const offenses = tokenOffenses(
      files,
      /\b(Math\.random|Date\.now|performance\.now|new\s+Date|TSL\.(time|deltaTime|frameId)|osc(Sine|Square|Triangle|Sawtooth))\b/,
    );
    expect(
      offenses,
      'Use the Tick, the seeded Rng and the shared time/motion uniforms instead',
    ).toEqual([]);
  });

  it('the longest track fits in the history texture', () => {
    const rows = Math.ceil(MAX_DURATION_S / ANALYSIS_HOP_S / HISTORY_FRAMES_PER_ROW);
    expect(rows).toBeLessThanOrEqual(HISTORY_TEX_MAX_ROWS);
  });

  it('the shared analysis hop matches the analysis constants', () => {
    expect(ANALYSIS_HOP_S).toBe(HOP / ANALYSIS_RATE);
  });
});
