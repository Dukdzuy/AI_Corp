import * as path from 'path';

/** A relative import of a test file that points to no file of the project */
export interface MissingImport {
  testFile: string;
  specifier: string;
}

const IMPORT_PATTERN = /(?:import\s[^'"]*?from\s*|import\s*\(\s*|require\s*\(\s*|jest\.mock\s*\(\s*)['"](\.{1,2}\/[^'"]+)['"]/g;
const EXTENSIONS = ['', '.ts', '.tsx', '.js', '.json', '/index.ts', '/index.js'];

/**
 * TestImportCheck
 *
 * Finds relative imports in generated test files that resolve to no file of the project,
 * such as `../mocks/MockBookRepository` when no mocks folder exists. In the thesis experiment
 * such imports made every acceptance test of a project fail to compile (TS2307), so QC
 * asks the LLM to repair the files before running Jest.
 * Pure logic over paths relative to the project root, so it is unit tested without a workspace.
 */
export class TestImportCheck {
  static relativeImports(content: string): string[] {
    const found = new Set<string>();
    let match: RegExpExecArray | null;
    IMPORT_PATTERN.lastIndex = 0;
    while ((match = IMPORT_PATTERN.exec(content)) !== null) found.add(match[1]);
    return [...found];
  }

  static resolves(testFile: string, specifier: string, projectFiles: ReadonlySet<string>): boolean {
    const base = path.posix.normalize(path.posix.join(path.posix.dirname(testFile), specifier));
    return EXTENSIONS.some(ext => projectFiles.has(base + ext));
  }

  static missing(tests: { path: string; content: string }[], projectFiles: Iterable<string>): MissingImport[] {
    const files = new Set(projectFiles);
    const missing: MissingImport[] = [];
    for (const test of tests) {
      for (const specifier of TestImportCheck.relativeImports(test.content)) {
        if (!TestImportCheck.resolves(test.path, specifier, files)) missing.push({ testFile: test.path, specifier });
      }
    }
    return missing;
  }
}
