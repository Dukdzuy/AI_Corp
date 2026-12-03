import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { TemplateService } from '../../../src/modules/agents/services/template.service';
import { OOADArtifactService } from '../../../src/modules/agents/services/ooad-artifact.service';
import { ProjectWorkspace } from '../../../src/modules/workspace/project-workspace.service';
import { PROTECTED_SKELETON_PATHS, displayName, toPascalCase, toCamelCase, toKebabCase } from '../../../src/modules/agents/services/ooad-view-model';
import { JestReportMapper } from '../../../src/modules/agents/services/jest-report.mapper';
import { TestImportCheck } from '../../../src/modules/agents/services/test-import-check';
import { DevActionStrategy } from '../../../src/modules/agents/strategies/DevActionStrategy';
import { QcActionStrategy } from '../../../src/modules/agents/strategies/QcActionStrategy';
import { ProjectTestRunner } from '../../../src/modules/agents/services/project-test-runner.service';
import { SandboxExecutor } from '../../../src/modules/tools/sandbox.executor';
import { TraceabilityService } from '../../../src/modules/agents/services/traceability.service';
import { AgentTaskStrategy } from '../../../src/modules/workflow/strategies/agent-task.strategy';
import { architecture, domainModel, patterns, useCaseData } from './ooad-fixtures';

/**
 * The generated project must be runnable: the skeleton ships an HTTP server, an entry point
 * and a smoke test; DEV cannot overwrite the build and test set-up; QC repairs test imports
 * that point nowhere and fails a project whose server does not start.
 */
describe('Runnable generated project: skeleton', () => {
  process.env.OOAD_TEMPLATES_PATH = path.join(__dirname, '../../../src/modules/agents/templates/ooad');
  const workspaceDir = fs.mkdtempSync(path.join(os.tmpdir(), 'runnable-ws-'));
  const service = new OOADArtifactService(new TemplateService(), new ProjectWorkspace(workspaceDir));
  afterAll(() => fs.rmSync(workspaceDir, { recursive: true, force: true }));
  const designInput = { projectName: 'Shop', useCases: useCaseData.useCases, domainModel, architecture, patterns };

  it('ships the HTTP server, the entry point and the smoke test', async () => {
    const files = await service.renderSkeleton(designInput);
    const content = (p: string) => files.find(f => f.path === p)?.content || '';

    for (const protectedPath of PROTECTED_SKELETON_PATHS) {
      expect(files.map(f => f.path)).toContain(protectedPath);
    }
    expect(content('src/server.ts')).toContain("import { createApp } from './composition-root';");
    expect(content('src/server.ts')).toContain('/api/${kebab(key)}/${kebab(name)}');
    expect(content('src/server.ts')).toContain('project: "Shop"');
    expect(content('src/index.ts')).toContain('createServer().listen(port');
    expect(content('tests/smoke.spec.ts')).toContain("describe('SMOKE: HTTP server'");

    const pkg = JSON.parse(content('package.json'));
    expect(pkg.scripts.start).toBe('ts-node --transpile-only src/index.ts');
    expect(pkg.dependencies.express).toBeDefined();
    expect(pkg.devDependencies['ts-node']).toBeDefined();
  });

  it('passes its smoke test when QC runs it with the local fallback (API node_modules)', async () => {
    const workspace = new ProjectWorkspace(workspaceDir);
    await service.writeFiles('runnable', await service.renderSkeleton(designInput));
    const sandbox = new SandboxExecutor();
    (sandbox as any).dockerAvailable = false;

    const summary = await new ProjectTestRunner(sandbox, workspace).run('runnable', useCaseData.useCases, {
      allowLocal: true,
      localNodeModules: path.join(__dirname, '../../../node_modules'),
    });

    expect(summary.executed).toBe(true);
    expect(summary.smoke).toEqual({ passed: 1, failed: 0, failures: [] });
    expect(QcActionStrategy.serverStarts(summary)).toBe(true);
  }, 120000);

  it('keeps characters that would break the generated HTML or template literals out of the name', () => {
    expect(displayName('Shop `x` <b>${y}</b>')).toBe('Shop x b{y}/b');
    expect(displayName('  ')).toBe('Generated Project');
  });

  it('tells DEV which files are protected and that controllers take one input object', async () => {
    const context = await service.buildImplementationContext(
      { useCases: useCaseData.useCases, domainModel, architecture, patterns },
      'Shop'
    );
    expect(context).toContain('Never write these generated files');
    expect(context).toContain('jest.config.js');
    expect(context).toContain('POST /api/<controller>/<method>');
  });
});

describe('Runnable generated project: DEV protection', () => {
  it('protects the build, test and server set-up, not the code DEV must write', () => {
    expect(DevActionStrategy.isProtected('jest.config.js')).toBe(true);
    expect(DevActionStrategy.isProtected('./package.json')).toBe(true);
    expect(DevActionStrategy.isProtected('src/server.ts')).toBe(true);
    expect(DevActionStrategy.isProtected('tests/smoke.spec.ts')).toBe(true);
    expect(DevActionStrategy.isProtected('src/composition-root.ts')).toBe(false);
    expect(DevActionStrategy.isProtected('src/application/services/OrderService.ts')).toBe(false);
  });
});

describe('TestImportCheck', () => {
  const projectFiles = [
    'src/application/services/BookService.ts',
    'src/infrastructure/persistence/InMemoryBookRepository.ts',
    'src/domain/entities/index.ts',
  ];

  it('accepts imports that resolve to a file or an index', () => {
    const tests = [{
      path: 'tests/UC-001.spec.ts',
      content: [
        "import { BookService } from '../src/application/services/BookService';",
        "import { InMemoryBookRepository } from '../src/infrastructure/persistence/InMemoryBookRepository';",
        "import * as entities from '../src/domain/entities';",
        "import { describe } from '@jest/globals';",
      ].join('\n'),
    }];
    expect(TestImportCheck.missing(tests, projectFiles)).toEqual([]);
  });

  it('reports mocks and files that do not exist (the TS2307 failures of the experiment)', () => {
    const tests = [{
      path: 'tests/UC-002.spec.ts',
      content: [
        "import { MockBookRepository } from './mocks/MockBookRepository';",
        "const { BookService } = require('../src/application/services/BookService');",
        "jest.mock('../src/infrastructure/email/Mailer');",
      ].join('\n'),
    }];
    expect(TestImportCheck.missing(tests, projectFiles)).toEqual([
      { testFile: 'tests/UC-002.spec.ts', specifier: './mocks/MockBookRepository' },
      { testFile: 'tests/UC-002.spec.ts', specifier: '../src/infrastructure/email/Mailer' },
    ]);
  });
});

describe('Smoke test results', () => {
  const useCases = [{ id: 'UC-001', name: 'Place Order', priority: 'High' }];
  const mapper = new JestReportMapper();

  it('keeps the smoke test apart from the use cases', () => {
    const summary = mapper.map({
      testResults: [
        { name: '/w/tests/smoke.spec.ts', status: 'passed', assertionResults: [{ title: 'starts', fullName: 'SMOKE: HTTP server starts', status: 'passed' }] },
        { name: '/w/tests/UC-001.spec.ts', status: 'passed', assertionResults: [{ title: 'main', fullName: 'UC-001: Place Order main', status: 'passed' }] },
      ],
    }, useCases);
    expect(summary.smoke).toEqual({ passed: 1, failed: 0, failures: [] });
    expect(summary.byUseCase['UC-001'].passed).toBe(1);
    expect(summary.passed).toBe(2);
    expect(QcActionStrategy.serverStarts(summary)).toBe(true);
    expect(QcActionStrategy.smokeSummary(summary)).toMatch(/^Smoke test passed/);
  });

  it('fails QC when the server does not start, even if the smoke file does not compile', () => {
    const summary = mapper.map({
      testResults: [{ name: '/w/tests/smoke.spec.ts', status: 'failed', message: "Cannot find module './composition-root'", assertionResults: [] }],
    }, useCases);
    expect(summary.smoke).toEqual(expect.objectContaining({ passed: 0, failed: 1 }));
    expect(summary.unmappedFailures).toEqual([]);
    expect(QcActionStrategy.serverStarts(summary)).toBe(false);
    expect(QcActionStrategy.smokeSummary(summary)).toContain("Cannot find module './composition-root'");
  });

  it('does not judge the server when the tests did not run or the project has no smoke test', () => {
    expect(QcActionStrategy.serverStarts(JestReportMapper.notExecuted('no sandbox'))).toBeNull();
    expect(QcActionStrategy.serverStarts(mapper.map({ testResults: [] }, useCases))).toBeNull();
    expect(QcActionStrategy.smokeSummary(JestReportMapper.notExecuted('no sandbox'))).toBe('');
  });
});

describe('Findings of the second real-LLM run', () => {
  it('gives agents the project description stored in the run variables', () => {
    const ctx = AgentTaskStrategy.projectContext({ goal: 'g' }, { projectName: 'Clinic Booking', projectDescription: 'Patients book appointments' });
    expect(ctx).toEqual(expect.objectContaining({ goal: 'g', name: 'Clinic Booking', description: 'Patients book appointments' }));
    expect(AgentTaskStrategy.projectContext({ description: 'kept' }, { projectDescription: 'other' }).description).toBe('kept');
  });

  it('detects a DEV answer cut off inside a file', () => {
    expect(DevActionStrategy.isTruncated('<CODE filepath="a.ts">\nx\n</CODE>\n<CODE filepath="b.ts">\nhalf')).toBe(true);
    expect(DevActionStrategy.isTruncated('<CODE filepath="a.ts">\nx\n</CODE>')).toBe(false);
    delete process.env.DEV_MAX_TOKENS;
    expect(DevActionStrategy.maxTokens()).toBe(8000);
  });

  it('finds tests that assert nothing and use cases left unimplemented', () => {
    const test = {
      path: 'tests/UC-001.spec.ts',
      content: [
        "describe('UC-001: Borrow Book', () => {",
        "  it('main flow', async () => { /* Main Flow */ });",
        "  it('rejects a missing book', async () => { await expect(service.borrow('x')).rejects.toThrow(); });",
        '});',
      ].join('\n'),
    };
    expect(TestImportCheck.emptyTests([test])).toEqual([{ testFile: 'tests/UC-001.spec.ts', title: 'main flow' }]);
    expect(TestImportCheck.unimplementedUseCases([
      { path: 'src/application/services/BookService.ts', content: "throw new Error('Not implemented: UC-002 Return Book');" },
      { path: 'docs/notes.md', content: 'Not implemented: UC-009' },
    ])).toEqual(['UC-002']);

    const findings = QcActionStrategy.codeFindings([
      test,
      { path: 'src/application/services/BookService.ts', content: "throw new Error('Not implemented: UC-001 Borrow Book');" },
    ]);
    expect(findings['UC-001']).toEqual([
      'the use case method still throws "Not implemented"',
      'test "main flow" asserts nothing (no expect)',
    ]);
  });

  it('marks a use case with passing but empty tests as Failing', () => {
    const useCases = [{ id: 'UC-001', name: 'Borrow Book', priority: 'High' }];
    const files = [{ path: 'tests/UC-001.spec.ts', content: "describe('UC-001: Borrow Book', () => { it('main flow', () => {}); });" }];
    const execution = { executed: true, passed: 1, failed: 0, total: 1, unmappedFailures: [],
      byUseCase: { 'UC-001': { useCaseId: 'UC-001', passed: 1, failed: 0, failingTests: [] } } };
    const service = new TraceabilityService();

    expect(service.build(useCases, [], files, execution).rows[0].coverage).toBe('Passing');
    const report = service.build(useCases, [], files, execution, { 'UC-001': ['test "main flow" asserts nothing (no expect)'] });
    expect(report.rows[0].coverage).toBe('Failing');
    expect(report.coveragePercent).toBe(0);
    expect(TraceabilityService.qcPassed(report)).toBe(false);
  });
});

describe('Findings of the third real-LLM run', () => {
  it('keeps the letters of Vietnamese names in generated identifiers', () => {
    expect(toCamelCase('Quản lý danh mục sách')).toBe('quanLyDanhMucSach');
    expect(toPascalCase('Đăng ký mượn sách')).toBe('DangKyMuonSach');
    expect(toKebabCase('Trả sách')).toBe('tra-sach');
    expect(toPascalCase('Place Order')).toBe('PlaceOrder');
  });

  it('exposes only controllers as routes when createApp() also returns services', async () => {
    const files = await new OOADArtifactService(new TemplateService(), new ProjectWorkspace(os.tmpdir()))
      .renderSkeleton({ projectName: 'Shop', useCases: useCaseData.useCases, domainModel, architecture, patterns });
    const server = files.find(f => f.path === 'src/server.ts')?.content || '';
    expect(server).toContain('/Controller$/.test(key)');
  });
});
