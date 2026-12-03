import * as path from 'path';

/** A relative import of a test file that points to no file of the project */
export interface MissingImport {
  testFile: string;
  specifier: string;
}

/** A test case that asserts nothing */
export interface EmptyTest {
  testFile: string;
  title: string;
}

const ASSERTION = /\bexpect\s*\(|\bassert\w*\s*[.(]|\.toThrow|\.rejects|\.resolves/;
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

  /**
   * it()/test() blocks without any assertion. Jest counts them as passed, so in the thesis
   * rerun "20/20 passed" meant nothing: QC wrote main-flow tests whose body was only a comment.
   */
  static emptyTests(tests: { path: string; content: string }[]): EmptyTest[] {
    const found: EmptyTest[] = [];
    const start = /\b(?:it|test)\s*\(\s*(['"`])(.*?)\1/g;
    for (const test of tests) {
      const matches = [...test.content.matchAll(start)];
      matches.forEach((match, i) => {
        const end = i + 1 < matches.length ? matches[i + 1].index! : test.content.length;
        const body = test.content.slice(match.index!, end);
        if (!ASSERTION.test(body)) found.push({ testFile: test.path, title: match[2] });
      });
    }
    return found;
  }

  /** Use cases whose generated method still throws the skeleton's "Not implemented: UC-xxx" */
  static unimplementedUseCases(sourceFiles: { path: string; content: string }[]): string[] {
    const ids = new Set<string>();
    for (const file of sourceFiles) {
      if (!file.path.startsWith('src/')) continue;
      for (const match of file.content.matchAll(/Not implemented:\s*(UC-\d{3})/g)) ids.add(match[1]);
    }
    return [...ids].sort();
  }

  /** Use case ids a test file belongs to: from its name, else from the titles inside it */
  static useCasesOf(test: { path: string; content: string }): string[] {
    const fromName = path.posix.basename(test.path).match(/UC-\d{3}/g);
    return [...new Set(fromName || test.content.match(/UC-\d{3}/g) || [])];
  }
}
