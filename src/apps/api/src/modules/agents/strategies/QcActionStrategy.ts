import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { IActionStrategy } from '../../../domain/agent/interfaces/IActionStrategy.interface';
import { AgentContext, AgentThought, AgentActionResult } from '../../../domain/common/types';
import { MemoryService } from '../../memory/memory.service';
import { AgentLLMService } from '../services/agent-llm.service';
import { AppWebSocketGateway } from '../../websocket/websocket.gateway';
import { QcOutput } from '../../../domain/agent/AgentOutputs';
import { QC_PROFILE } from '../profiles';
import { PrismaService } from '../../../prisma/prisma.service';
import { ProjectWorkspace } from '../../workspace/project-workspace.service';
import { SourceFile, TraceabilityService, TraceUseCase } from '../services/traceability.service';
import { ProjectTestRunner } from '../services/project-test-runner.service';
import { TestImportCheck } from '../services/test-import-check';
import { PROTECTED_SKELETON_PATHS } from '../services/ooad-view-model';

/**
 * QC (Quality Control) action: product-side verification of the generated project.
 *
 * 1. Derives acceptance test suites from the BA's use cases (one describe('UC-xxx: ...') per use case)
 * 2. Writes them under tests/ in the project workspace
 * 3. Runs the project's Jest suite in the sandbox (ProjectTestRunner) and maps results to use cases
 * 4. Builds the traceability matrix use case → domain class → implementation → test (Passing | Failing | Missing)
 * 5. Persists coverage and pass/fail counts to ooadMetadata; qc_passed needs coverage >= 80%
 *    and no failing High-priority use case (TraceabilityService.qcPassed)
 *
 * QA (process-side) then reviews the implementation against the design using this report.
 */
@Injectable()
export class QcActionStrategy implements IActionStrategy<QcOutput> {
  private readonly logger = new Logger(QcActionStrategy.name);

  constructor(
    private readonly memoryService: MemoryService,
    private readonly agentLLM: AgentLLMService,
    private readonly websocketGateway: AppWebSocketGateway,
    private readonly prisma: PrismaService,
    private readonly workspace: ProjectWorkspace,
    private readonly traceability: TraceabilityService,
    private readonly testRunner: ProjectTestRunner
  ) {}

  async act(context: AgentContext, thought: AgentThought): Promise<AgentActionResult<QcOutput>> {
    const projectId = context.projectId;
    if (!projectId || projectId === 'unknown') {
      return { success: false, output: null, error: 'QC needs a project to verify' };
    }

    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { ooadMetadata: true },
    });
    const metadata = (project?.ooadMetadata as any) || {};

    const useCases = await this.loadUseCases(projectId, metadata);
    const entities: string[] = (metadata.domainModel?.entities || []).map((e: any) => e.name);
    const sourceFiles = await this.loadFiles(projectId);

    // 1-2. Acceptance tests for the use cases that have none yet
    const before = this.traceability.build(useCases, entities, sourceFiles);
    const testsWritten = before.missingUseCases.length > 0
      ? await this.writeAcceptanceTests(context, thought, useCases.filter(uc => before.missingUseCases.includes(uc.id)), sourceFiles)
      : [];

    // 3. Execute the tests
    const execution = await this.testRunner.run(projectId, useCases);
    if (!execution.executed) {
      this.logger.warn(`QC could not execute the tests of ${projectId}: ${execution.reason}; coverage counts existing tests`);
    }

    // 4. Traceability over the final set of files and the executed results
    const files = testsWritten.length > 0 ? await this.loadFiles(projectId) : sourceFiles;
    const report = this.traceability.build(useCases, entities, files, execution, QcActionStrategy.codeFindings(files));
    const smokeLine = QcActionStrategy.smokeSummary(execution);
    if (smokeLine) report.markdown += `\n## HTTP server\n\n${smokeLine}\n`;
    await this.workspace.writeFile(projectId, 'docs/traceability-matrix.md', report.markdown);

    // 5. Persist coverage for the OOAD metrics dashboard
    const updatedMetadata = JSON.parse(JSON.stringify({
      ...metadata,
      testCoverage: report.coveragePercent,
      traceability: {
        executed: report.executed,
        coveredCount: report.coveredCount,
        passingCount: report.executed ? report.coveredCount : undefined,
        failingCount: report.failingCount,
        totalCount: report.totalCount,
        missingUseCases: report.missingUseCases,
        failingUseCases: report.failingUseCases,
        testsPassed: execution.passed,
        testsFailed: execution.failed,
        serverStarts: QcActionStrategy.serverStarts(execution),
        notExecutedReason: execution.executed ? undefined : execution.reason,
        generatedAt: new Date().toISOString(),
      },
    }));
    await this.prisma.project.update({
      where: { id: projectId },
      data: { ooadMetadata: updatedMetadata as Prisma.InputJsonValue },
    });

    const serverStarts = QcActionStrategy.serverStarts(execution);
    const qcPassed = TraceabilityService.qcPassed(report) && serverStarts !== false;
    if (!qcPassed) {
      const reason = serverStarts === false
        ? `The HTTP server of the generated project does not start: ${execution.smoke?.failures[0] || 'smoke test failed'}`
        : report.coveragePercent < TraceabilityService.COVERAGE_THRESHOLD
        ? `Use case test coverage is ${report.coveragePercent}% (below ${TraceabilityService.COVERAGE_THRESHOLD}%)`
        : `High-priority use cases have failing tests: ${report.failingUseCases.join(', ')}`;
      this.websocketGateway.sendToProject(projectId, {
        type: 'quality_warning',
        payload: {
          message: reason,
          missingUseCases: report.missingUseCases,
          failingUseCases: report.failingUseCases,
          severity: 'warning',
        },
      });
    }

    const agentId = await this.memoryService.getAgentIdByRole(QC_PROFILE.role);
    if (agentId) {
      await this.memoryService.saveMemory(
        agentId,
        QC_PROFILE.role,
        QC_PROFILE.primaryNamespace,
        `Verified ${report.totalCount} use cases, coverage ${report.coveragePercent}%`
          + (report.executed ? ` (${execution.passed} tests passed, ${execution.failed} failed)` : ' (tests not executed)')
          + `, wrote ${testsWritten.length} test file(s)`,
        { importance: 6, projectId }
      );
    }

    this.websocketGateway.sendToProject(projectId, {
      type: 'agent:action',
      payload: {
        agentId: QC_PROFILE.role,
        agentRole: QC_PROFILE.role,
        taskId: context.taskId || 'none',
        actionType: 'verify',
        toolName: 'llm+jest+traceability',
        parameters: {
          coverage: report.coveragePercent,
          testsWritten,
          testsExecuted: report.executed,
          testsPassed: execution.passed,
          testsFailed: execution.failed,
        },
      },
    });

    return {
      success: true,
      output: {
        action: 'verify',
        output: report.markdown,
        qc_passed: qcPassed,
        testCoverage: report.coveragePercent,
        missingUseCases: report.missingUseCases,
        testsWritten,
        qcReport: report.markdown,
        testsExecuted: report.executed,
        failingUseCases: report.failingUseCases,
        failingTests: report.failingTests,
      },
    };
  }

  /**
   * Use cases whose passing tests prove nothing: a test that asserts nothing, or a use case
   * method that still throws the skeleton's "Not implemented". Both make the use case Failing.
   */
  static codeFindings(files: SourceFile[]): Record<string, string[]> {
    const findings: Record<string, string[]> = {};
    const add = (id: string, finding: string) => (findings[id] ||= []).push(finding);
    for (const id of TestImportCheck.unimplementedUseCases(files)) {
      add(id, 'the use case method still throws "Not implemented"');
    }
    const tests = files.filter(f => /\.(spec|test)\.[jt]sx?$/.test(f.path) && !PROTECTED_SKELETON_PATHS.includes(f.path));
    for (const empty of TestImportCheck.emptyTests(tests)) {
      const test = tests.find(t => t.path === empty.testFile)!;
      for (const id of TestImportCheck.useCasesOf(test)) add(id, `test "${empty.title}" asserts nothing (no expect)`);
    }
    return findings;
  }

  /**
   * Whether the generated HTTP server started in the smoke test: true or false when the
   * smoke test ran, null when it did not (tests not executed, or a project generated before
   * the smoke test existed), in which case QC does not judge the server.
   */
  static serverStarts(execution: { executed: boolean; smoke?: { passed: number; failed: number } }): boolean | null {
    if (!execution.executed || !execution.smoke) return null;
    return execution.smoke.failed === 0 && execution.smoke.passed > 0;
  }

  static smokeSummary(execution: { executed: boolean; smoke?: { passed: number; failed: number; failures: string[] } }): string {
    const starts = QcActionStrategy.serverStarts(execution);
    if (starts === null) return '';
    return starts
      ? `Smoke test passed: the server starts and answers /health and /api (start it with \`npm install && npm start\`).`
      : `Smoke test FAILED: ${execution.smoke!.failures.join('; ')}`;
  }

  private async loadUseCases(projectId: string, metadata: any): Promise<TraceUseCase[]> {
    if (metadata.useCases?.length) {
      return metadata.useCases.map((uc: any) => ({ id: uc.id, name: uc.name, priority: uc.priority }));
    }
    const md = await this.workspace.readFile(projectId, 'docs/use-cases.md');
    return md ? this.traceability.parseUseCasesMarkdown(md) : [];
  }

  private async loadFiles(projectId: string): Promise<SourceFile[]> {
    const paths = (await this.workspace.listFiles(projectId)).filter(p => /\.[jt]sx?$/.test(p));
    const files: SourceFile[] = [];
    for (const p of paths) {
      const content = await this.workspace.readFile(projectId, p);
      if (content !== null) files.push({ path: p, content });
    }
    return files;
  }

  private async writeAcceptanceTests(
    context: AgentContext,
    thought: AgentThought,
    useCases: TraceUseCase[],
    files: SourceFile[]
  ): Promise<string[]> {
    const projectId = context.projectId;
    const project = await this.prisma.project.findUnique({ where: { id: projectId }, select: { ooadMetadata: true } });
    const fullUseCases = ((project?.ooadMetadata as any)?.useCases || []).filter((uc: any) =>
      useCases.some(u => u.id === uc.id)
    );
    const services = files
      .filter(f => f.path.startsWith('src/application/') && !this.traceability.isTestFile(f.path))
      .map(f => `// File: ${f.path}\n${f.content}`)
      .join('\n\n')
      .slice(0, 12000);
    const memoryContext = thought.memories?.length ? `\nPAST LEARNINGS:\n${thought.memories.join('\n')}\n` : '';

    const prompt = `Write Jest acceptance tests (TypeScript) for these use cases of the project "${context.projectName || context.projectContext?.name || ''}".

USE CASES:
${JSON.stringify(fullUseCases.length ? fullUseCases : useCases, null, 2)}

APPLICATION SERVICES UNDER TEST:
${services || '(no application services found - test against the domain entities)'}
${memoryContext}
RULES:
1. One file per use case at tests/<UC-ID>.spec.ts, e.g. tests/UC-001.spec.ts
2. The top-level describe MUST be named "<UC-ID>: <use case name>", e.g. describe('UC-001: Place Order', ...)
3. One it() for the main flow, one per alternative flow and one per exception flow
4. Import the real classes with relative paths from tests/ (e.g. ../src/application/services/OrderService) and use the in-memory repositories
5. Output each file in this EXACT format:

<CODE filepath="tests/UC-001.spec.ts">
// test code
</CODE>`;

    const { provider, model, systemPrompt } = await this.agentLLM.providerFor(QC_PROFILE, projectId);
    const result = await provider.chat({
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: prompt },
      ],
      model,
      maxTokens: 3000,
    });

    const written: string[] = [];
    const tests: { path: string; content: string }[] = [];
    const pattern = /<CODE\s+filepath=["']([^"']+)["']>\s*\n([\s\S]*?)\n\s*<\/CODE>/gi;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(result.content || '')) !== null) {
      const relativePath = this.workspace.normalize(projectId, match[1]);
      if (!relativePath || !this.traceability.isTestFile(relativePath) || PROTECTED_SKELETON_PATHS.includes(relativePath)) {
        this.logger.warn(`QC skipped non-test, protected or unsafe path: ${match[1]}`);
        continue;
      }
      written.push(await this.workspace.writeFile(projectId, relativePath, match[2]));
      tests.push({ path: relativePath, content: match[2] });
    }
    await this.repairTests(projectId, tests, { provider, model, systemPrompt });
    this.logger.log(`QC wrote ${written.length} acceptance test file(s) for project ${projectId}`);
    return written;
  }

  /**
   * One repair round for tests that import files that do not exist (e.g. ../mocks/MockRepo) or
   * assert nothing: the LLM gets the problems and the real file list and rewrites only those files.
   */
  private async repairTests(
    projectId: string,
    tests: { path: string; content: string }[],
    llm: { provider: any; model: string; systemPrompt: string }
  ): Promise<void> {
    if (!tests.length) return;
    const projectFiles = await this.workspace.listFiles(projectId);
    const missing = TestImportCheck.missing(tests, projectFiles);
    const empty = TestImportCheck.emptyTests(tests);
    if (!missing.length && !empty.length) return;
    const broken = [...new Set([...missing.map(m => m.testFile), ...empty.map(e => e.testFile)])];
    this.logger.warn(`QC tests: ${missing.length} missing import(s), ${empty.length} test(s) without assertions`);

    const prompt = `Fix these generated Jest test files.
${missing.length ? `\nThey import files that do not exist in the project:\n${missing.map(m => `- ${m.testFile} imports '${m.specifier}'`).join('\n')}\n` : ''}${empty.length ? `\nThese tests assert nothing; every it() must call the code under test and check the result with expect():\n${empty.map(e => `- ${e.testFile}: "${e.title}"`).join('\n')}\n` : ''}
Files that DO exist (paths from the project root):
${projectFiles.filter(f => f.startsWith('src/')).join('\n')}

Rewrite each listed test file so that it imports only existing files, with paths relative to tests/
(e.g. ../src/infrastructure/persistence/InMemoryOrderRepository). Do not invent mocks: use the in-memory
repositories, or a small fake class defined inside the test file. Keep the describe('UC-xxx: ...') names.

${tests.filter(t => broken.includes(t.path)).map(t => `<CODE filepath="${t.path}">\n${t.content}\n</CODE>`).join('\n\n')}

Answer with the complete corrected files in the same <CODE filepath="..."> format.`;
    try {
      const result = await llm.provider.chat({
        messages: [
          { role: 'system', content: llm.systemPrompt },
          { role: 'user', content: prompt },
        ],
        model: llm.model,
        maxTokens: 3000,
      });
      const pattern = /<CODE\s+filepath=["']([^"']+)["']>\s*\n([\s\S]*?)\n\s*<\/CODE>/gi;
      let match: RegExpExecArray | null;
      let repaired = 0;
      while ((match = pattern.exec(result.content || '')) !== null) {
        const relativePath = this.workspace.normalize(projectId, match[1]);
        if (relativePath && broken.includes(relativePath)) {
          await this.workspace.writeFile(projectId, relativePath, match[2]);
          repaired += 1;
        }
      }
      this.logger.log(`QC repaired ${repaired}/${broken.length} test file(s)`);
    } catch (err: any) {
      this.logger.warn(`QC import repair skipped: ${err.message}`);
    }
  }
}
