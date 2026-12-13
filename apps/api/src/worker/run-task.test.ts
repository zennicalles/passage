// The worker against the Firestore emulator, the fake Valyu and the scripted model. `pnpm test:store` runs it.
import { randomUUID } from 'node:crypto';
import { Firestore } from '@google-cloud/firestore';
import { afterEach, describe, expect, it } from 'vitest';
import { Crash, createPacer, createValyuClient, faultOnce, haikuCostUsd, type Clock, type Faults } from '@research-service/providers';
import { createScriptedModel, startFakeValyu, type FakeValyu, type ScriptedModel } from '@research-service/providers/testing';
import { FAILURE_MESSAGES, PipelineStop, ProviderFailure, TaskView, type RunPipeline, type TaskOptions } from '@research-service/shared';
import type { StepDoc } from '../store/docs.ts';
import { dayOf } from '../store/ids.ts';
import { DEFAULT_STORE_CONFIG, createStore } from '../store/store.ts';
import { runTask, writerReserveUsd, type WorkerDeps } from './run-task.ts';
import { limits, searchOptions, stubPipeline, writeRequest } from './stub-pipeline.ts';

const emulator = process.env.FIRESTORE_EMULATOR_HOST;
if (!emulator) {
  process.stderr.write('\n*** The worker tests did NOT run: no Firestore emulator. Run `pnpm test:store` to run them. ***\n\n');
}

const T0 = Date.UTC(2026, 11, 12, 9, 0, 0);
const LEASE_MS = 5_000;
let fakes: FakeValyu[] = [];
afterEach(async () => {
  await Promise.all(fakes.map((f) => f.close()));
  fakes = [];
});

async function setup(opts: { heartbeatMs?: number; maxRuntimeMs?: number; taskCapUsd?: number; model?: ScriptedModel; faults?: Faults; pipeline?: RunPipeline; options?: TaskOptions } = {}) {
  const time = { t: T0 };
  const clock: Clock = { now: () => time.t, sleep: async () => {} };
  const db = new Firestore({ projectId: `test-${randomUUID()}`, ignoreUndefinedProperties: true });
  const model = opts.model ?? createScriptedModel(() => ({ text: 'The report' }));
  const store = createStore(db, {
    ...DEFAULT_STORE_CONFIG,
    ...(opts.taskCapUsd ? { taskCapUsd: opts.taskCapUsd } : {}),
    writerReserveUsd: writerReserveUsd(model, limits),
    leaseMs: LEASE_MS,
    now: clock.now,
  });
  const fake = await startFakeValyu();
  fakes.push(fake);
  const valyu = createValyuClient({ apiKey: 'test', baseUrl: fake.baseUrl, clock, pacer: createPacer(0, clock), timeoutMs: 2_000 });
  const shutdown = new AbortController();
  const deps: WorkerDeps = {
    db,
    store,
    valyu,
    model,
    runPipeline: opts.pipeline ?? stubPipeline,
    limits,
    config: { heartbeatMs: opts.heartbeatMs ?? 1_000, maxRuntimeMs: opts.maxRuntimeMs ?? 480_000, followUpArm: 'off' },
    clock,
    ...(opts.faults ? { faults: opts.faults } : {}),
    shutdown: shutdown.signal,
  };
  const created = await store.createTask({ clientId: 'web', idempotencyKey: randomUUID(), question: 'Does semaglutide reduce cardiovascular events?', ...(opts.options ? { options: opts.options } : {}) });
  if (created.kind !== 'created') throw new Error(created.kind);
  return { store, deps, fake, model, time, shutdown, taskId: created.task.id };
}

describe.skipIf(!emulator)('worker runTask', { timeout: 30_000 }, () => {
  it('simulateFailure worker_crash: the first attempt dies with a paid call in flight, and the retry finishes the task', async () => {
    const { store, deps, fake, model, time, taskId } = await setup({ options: { simulateFailure: 'worker_crash' } });
    const exits: string[] = [];
    const crashing = { ...deps, hardExit: (detail: string) => { exits.push(detail); throw new Crash('afterPaidCall', detail); } };
    await expect(runTask(crashing, taskId)).rejects.toBeInstanceOf(Crash);
    // Died after the second paid call (the writer) was made and before the ledger recorded it.
    expect(exits).toEqual(['write-1-00']);
    expect((await store.getTask(taskId))!.status).toBe('running');

    // The queue's next delivery waits out the dead worker's lease, then takes over.
    expect((await runTask(crashing, taskId)).outcome).toBe('lease_held');
    time.t += LEASE_MS + 1;
    expect(await runTask(crashing, taskId)).toEqual({ status: 200, outcome: 'complete' });
    expect(exits).toHaveLength(1);

    const view = (await store.getTask(taskId))!;
    expect(TaskView.safeParse(view).success).toBe(true);
    expect(view).toMatchObject({ status: 'completed', outcome: 'complete', simulated: true });
    // The finished search replayed, so Valyu was charged once; the cut writer call ran again and both count.
    expect(fake.calls).toHaveLength(1);
    expect(model.calls).toHaveLength(2);
    expect(view.cost.possiblyChargedUsd).toBeGreaterThan(0);
    expect(view.cost.lines!.map((l) => l.kind)).toContain('possibly_charged');
  });

  it('runs a task to completion, records its cost, and settles the day', async () => {
    const { store, deps, fake, taskId } = await setup();
    expect(await runTask(deps, taskId)).toEqual({ status: 200, outcome: 'complete' });
    const view = await store.getTask(taskId);
    expect(TaskView.safeParse(view).success).toBe(true);
    expect(view).toMatchObject({ status: 'completed', outcome: 'complete', report: { markdown: 'The report (3 results)' }, progress: { totalSteps: 2 } });
    expect(view!.cost.byKind.valyuUsd).toBeCloseTo(fake.totalChargedUsd(), 5);
    expect(view!.cost.byKind.modelUsd).toBeGreaterThan(0);
    expect((await store.readDay(dayOf(T0)))?.reservedUsd).toBe(0);
    // Cost line by line: Valyu results by dataset, model tokens, compute (estimated); they add up to the total.
    const lines = view!.cost.lines!;
    // (No compute line here: the test clock stands still, so the task used 0 s of worker time.)
    expect(lines.map((l) => l.kind)).toEqual(['valyu_results', 'model_input_tokens', 'model_output_tokens']);
    expect(lines[0]).toMatchObject({ detail: 'valyu/valyu-pubmed', units: 3 });
    expect(lines.reduce((sum, l) => sum + l.usd, 0)).toBeCloseTo(view!.cost.spentUsd + view!.cost.possiblyChargedUsd, 5);

    // Every paid step carries the provider's own record of its call, and its reservation beside its charge.
    const steps = (await deps.db.collection('tasks').doc(taskId).collection('steps').get()).docs.map((d) => d.data());
    const search = steps.find((s) => s.key === 'search-1-00')!;
    expect(search.receipts).toEqual([expect.objectContaining({ provider: 'valyu', id: fake.charges[0]!.txId, outcome: 'ok' })]);
    expect(search.reservationUsd).toBeGreaterThanOrEqual(search.costUsd);
    const write = steps.find((s) => s.key === 'write-1-00')!;
    expect(write.receipts).toEqual([expect.objectContaining({ provider: 'scripted', outcome: 'ok' })]);
  });

  it('records a refused answer as model_refused, with the refused call\'s cost in the lines', async () => {
    const model = createScriptedModel(() => ({ failure: new ProviderFailure('model', 'refused', false, 1, 200, 'refusal', 0.0004) }));
    const { store, deps, taskId } = await setup({ model });
    expect(await runTask(deps, taskId)).toEqual({ status: 200, outcome: 'model_refused' });
    const view = await store.getTask(taskId);
    expect(TaskView.safeParse(view).success).toBe(true);
    expect(view).toMatchObject({ outcome: 'model_refused', error: { retryable: false } });
    expect(view!.error!.message).toContain('declined');
    expect(view!.cost.byKind.modelUsd).toBeCloseTo(0.0004, 9);
  });

  it('ends a search that found nothing as a completed no_evidence result, not a failure', async () => {
    const pipeline: RunPipeline = async () => ({
      outcome: 'no_evidence',
      report: { markdown: 'None of the 2 searches of PubMed returned a result. This means the search found nothing, not that the answer is no.', citationCheck: { cited: 0, resolved: 0 }, numbersNotFound: [] },
      sources: [],
      sentences: [],
      headings: [],
    });
    const { store, deps, taskId } = await setup({ pipeline });
    expect(await runTask(deps, taskId)).toEqual({ status: 200, outcome: 'no_evidence' });
    const view = await store.getTask(taskId);
    expect(TaskView.safeParse(view).success).toBe(true);
    expect(view).toMatchObject({ status: 'completed', outcome: 'no_evidence', sources: [], progress: { stage: 'done', message: 'Nothing found' } });
    expect(view!.error).toBeUndefined();
  });

  it('adds the pipeline\'s code-written detail to the failure message', async () => {
    const pipeline: RunPipeline = async () => {
      throw new PipelineStop('provider_error', 'select-1-00', '3 of 9 searches failed.');
    };
    const { store, deps, taskId } = await setup({ pipeline });
    expect(await runTask(deps, taskId)).toEqual({ status: 200, outcome: 'provider_error' });
    const view = await store.getTask(taskId);
    expect(view!.error).toMatchObject({ reason: 'provider_error', retryable: true, step: 'select-1-00' });
    expect(view!.error!.message).toMatch(/kept failing after several tries\. .*3 of 9 searches failed\.$/);
  });

  it('answers a duplicate delivery after completion with 200 and pays for nothing', async () => {
    const { deps, fake, model, taskId } = await setup();
    await runTask(deps, taskId);
    expect(await runTask(deps, taskId)).toEqual({ status: 200, outcome: 'already_final' });
    expect(fake.calls).toHaveLength(1);
    expect(model.calls).toHaveLength(1);
  });

  it('runs two concurrent deliveries once: one finishes, the other is told to come back', async () => {
    const { deps, fake, taskId } = await setup();
    const answers = await Promise.all([runTask(deps, taskId), runTask(deps, taskId)]);
    // One delivery runs the task. The other either finds the lease held (503) or, if its claim waited on the
    // first one's transaction until the task was done, finds it final (200). Either way the task runs once.
    expect(answers.filter((a) => a.outcome === 'complete')).toHaveLength(1);
    expect(answers.map((a) => a.outcome).sort()).toSatisfy((o: string[]) => o.includes('lease_held') || o.includes('already_final'));
    expect(fake.charges).toHaveLength(1);
  });

  it('on shutdown, releases the lease at once so the next delivery can finish the task', async () => {
    const { store, deps, fake, taskId, shutdown } = await setup();
    fake.setFaults(({ index }) => (index === 0 ? { hang: true } : undefined));
    setTimeout(() => shutdown.abort(), 200);
    expect(await runTask(deps, taskId)).toMatchObject({ status: 503, outcome: 'shutting_down' });
    expect((await store.readTaskDoc(taskId))?.lease.expiresAt).toBeNull();

    const next = await runTask({ ...deps, shutdown: new AbortController().signal }, taskId);
    expect(next).toEqual({ status: 200, outcome: 'complete' });
    // The search left pending by the stopped attempt is counted as possibly charged, then run again.
    const task = await store.readTaskDoc(taskId);
    expect(task?.budget.possiblyChargedUsd).toBeGreaterThan(0);
    expect(fake.calls).toHaveLength(2);
  });

  it('an attempt does not end while its heartbeat is still writing, so a late heartbeat cannot take the lease back', async () => {
    // Hold one heartbeat open inside its write, and crash the attempt meanwhile.
    let entered!: () => void;
    const inHeartbeat = new Promise<void>((r) => (entered = r));
    let letGo!: () => void;
    const held = new Promise<void>((r) => (letGo = r));
    const faults: Faults = {
      at: async (seam) => {
        if (seam === 'onHeartbeat') {
          entered();
          await held;
        }
      },
    };
    let runs = 0;
    const pipeline: RunPipeline = async (ctx) => {
      if (runs++ > 0) return stubPipeline(ctx);
      await inHeartbeat;
      throw new Crash('afterPaidCall', 'write-1-00');
    };
    const { deps, time, taskId } = await setup({ faults, pipeline, heartbeatMs: 20 });
    let ended = false;
    const attempt = runTask(deps, taskId).then(
      () => (ended = true),
      (e: unknown) => {
        ended = true;
        return e;
      },
    );
    await inHeartbeat;
    await new Promise((r) => setTimeout(r, 100));
    expect(ended).toBe(false);
    letGo();
    expect(await attempt).toBeInstanceOf(Crash);
    time.t += LEASE_MS + 1;
    expect(await runTask(deps, taskId)).toEqual({ status: 200, outcome: 'complete' });
  });

  it('after a hard kill mid-task, waits out the lease, then finishes without paying twice for finished steps', async () => {
    const faults = faultOnce('afterLedgerCommit', (step) => step === 'search-1-00');
    const { store, deps, fake, model, time, taskId } = await setup({ faults });
    await expect(runTask(deps, taskId)).rejects.toThrow('simulated crash');
    expect(faults.fired).toEqual(['afterLedgerCommit:search-1-00']);

    expect(await runTask(deps, taskId)).toMatchObject({ status: 503, outcome: 'lease_held' });
    time.t += LEASE_MS + 1;
    expect(await runTask(deps, taskId)).toEqual({ status: 200, outcome: 'complete' });
    expect(fake.charges).toHaveLength(1);
    expect(model.calls).toHaveLength(1);
    expect((await store.readTaskDoc(taskId))?.budget.possiblyChargedUsd).toBe(0);
  });

  it('lets the pipeline read its own ledger, so a resumed task can tell what an earlier attempt recorded', async () => {
    const seen: unknown[][] = [];
    const pipeline: RunPipeline = async (ctx) => {
      seen.push(await Promise.all(['probe-1-00', 'search-1-00', 'never-1-00'].map((k) => ctx.stepState!(k))));
      await ctx.progress.questionKind?.({ kind: 'non_clinical', by: 'model' });
      await ctx.runStep({ key: 'probe-1-00', kind: 'code', worstCaseUsd: 0, run: async () => ({ value: 'kept', costUsd: 0 }) });
      return stubPipeline(ctx);
    };
    const faults = faultOnce('afterLedgerCommit', (step) => step === 'search-1-00');
    const { store, deps, time, taskId } = await setup({ pipeline, faults });
    await expect(runTask(deps, taskId)).rejects.toThrow('simulated crash');
    // The kind is on the task while it runs, before any result.
    expect((await store.getTask(taskId))!.progress.questionKind).toEqual({ kind: 'non_clinical', by: 'model' });
    time.t += LEASE_MS + 1;
    expect(await runTask(deps, taskId)).toEqual({ status: 200, outcome: 'complete' });
    expect(seen).toEqual([
      [undefined, undefined, undefined],
      ['done', 'done', undefined],
    ]);
  });

  it('after a kill during the writer call, the restart re-runs only the writer and counts the lost call', async () => {
    const faults = faultOnce('afterPaidCall', (step) => step === 'write-1-00');
    const { store, deps, fake, model, time, taskId } = await setup({ faults });
    await expect(runTask(deps, taskId)).rejects.toThrow('simulated crash');
    time.t += LEASE_MS + 1;
    expect(await runTask(deps, taskId)).toEqual({ status: 200, outcome: 'complete' });
    expect(fake.charges).toHaveLength(1);
    expect(model.calls).toHaveLength(2);
    const task = await store.readTaskDoc(taskId);
    expect(task?.budget.possiblyChargedUsd).toBeGreaterThan(0);
    expect(task?.budget.paidSteps).toBe(3);
  });

  it('ends a task that runs past its runtime cap as timed out', async () => {
    const { store, deps, fake, taskId } = await setup({ maxRuntimeMs: 300 });
    fake.setFaults(() => ({ hang: true }));
    expect(await runTask(deps, taskId)).toEqual({ status: 200, outcome: 'timeout' });
    expect(await store.getTask(taskId)).toMatchObject({ status: 'failed', outcome: 'timeout', error: { reason: 'timeout' } });
  });

  it('ends a task whose provider keeps failing as provider_error, keeping the cause out of the view', async () => {
    const model = createScriptedModel(() => ({ failure: new ProviderFailure('model', 'server', true, 1, 503) }));
    const { store, deps, taskId } = await setup({ model });
    expect(await runTask(deps, taskId)).toEqual({ status: 200, outcome: 'provider_error' });
    expect(model.calls).toHaveLength(3);
    const view = await store.getTask(taskId);
    expect(view).toMatchObject({ outcome: 'provider_error', error: { step: 'write-1-00', provider: 'model', retryable: true } });
    expect((await store.readTaskDoc(taskId))?.internalError).toMatchObject({ kind: 'server', httpStatus: 503, attempts: 1 });
  });

  it('runs a simulated no_sources as the "Nothing found" result: completed, no_evidence, no paid call', async () => {
    const { store, deps, fake, model } = await setup();
    const created = await store.createTask({ clientId: 'sim', idempotencyKey: randomUUID(), question: 'A simulated empty search, please.', options: { simulateFailure: 'no_sources' } });
    const id = created.kind === 'created' ? created.task.id : '';
    expect(await runTask(deps, id)).toEqual({ status: 200, outcome: 'no_evidence' });
    const view = await store.getTask(id);
    expect(TaskView.safeParse(view).success).toBe(true);
    expect(view).toMatchObject({ status: 'completed', outcome: 'no_evidence', simulated: true, sources: [] });
    expect(view!.report!.markdown).toContain('This is a simulated result: no search was run.');
    expect([fake.calls.length, model.calls.length]).toEqual([0, 0]);
  });

  it.each(['provider_error', 'timeout'] as const)('runs a simulated %s through the worker with no paid call', async (reason) => {
    const { store, deps, fake, model } = await setup();
    const created = await store.createTask({ clientId: 'sim', idempotencyKey: randomUUID(), question: 'A simulated failure, please.', options: { simulateFailure: reason } });
    const id = created.kind === 'created' ? created.task.id : '';
    expect(await runTask(deps, id)).toEqual({ status: 200, outcome: reason });
    const view = await store.getTask(id);
    expect(TaskView.safeParse(view).success).toBe(true);
    expect(view).toMatchObject({ status: 'failed', outcome: reason, simulated: true, costUsd: expect.any(Number) });
    expect(view!.error!.message.startsWith('Simulated: ')).toBe(true);
    expect([fake.calls.length, model.calls.length]).toEqual([0, 0]);
  });

  it('refuses to start a task whose cap cannot cover planner, writer and compute', async () => {
    const { store, deps, fake, taskId } = await setup({ taskCapUsd: 0.01 }); // below the compute reserve alone
    expect(await runTask(deps, taskId)).toEqual({ status: 200, outcome: 'budget_exceeded' });
    expect(fake.calls).toHaveLength(0);
    expect((await store.readTaskDoc(taskId))?.budget.paidSteps).toBe(0);
  });

  it('words a cap reached mid-task truthfully: money was spent, and the message does not say otherwise', async () => {
    const pipeline: RunPipeline = async (ctx) => {
      await ctx.runStep({ key: 'search-1-00', kind: 'valyu', worstCaseUsd: 0.01, run: async (signal) => {
        const r = await ctx.valyu.search('semaglutide', searchOptions, signal);
        return { value: r.results.length, costUsd: r.costUsd };
      } });
      throw new PipelineStop('budget_exceeded', 'write-1-00');
    };
    const { store, deps, taskId } = await setup({ pipeline });
    expect(await runTask(deps, taskId)).toEqual({ status: 200, outcome: 'budget_exceeded' });
    const view = await store.getTask(taskId);
    expect(view!.cost.spentUsd).toBeGreaterThan(0);
    expect(view!.error!.message).toBe(FAILURE_MESSAGES.budget_exceeded.message);
    expect(view!.error!.message).not.toMatch(/before making any paid call/);
  });

  it('words a model answer cut off at its limit truthfully, not as a failed citation check', async () => {
    const model = createScriptedModel(() => ({ failure: new ProviderFailure('model', 'truncated', false, 1, 200, 'max_tokens', 0.001) }));
    const { store, deps, taskId } = await setup({ model });
    expect(await runTask(deps, taskId)).toEqual({ status: 200, outcome: 'invalid_output' });
    const view = await store.getTask(taskId);
    expect(view!.error!.message).toMatch(/cut off at its length limit/);
  });

  // The writer's fallback: the first answer fitted, the one re-ask did not, so the report is the first answer. The
  // re-ask's charge must still be in the cost: spent when the provider said what it cost, possibly charged when not.
  const firstAnswerKept: RunPipeline = async (ctx) => {
    const search = await ctx.runStep({ key: 'search-1-00', kind: 'valyu', worstCaseUsd: ctx.valyu.worstCaseUsd(searchOptions), run: async (signal) => {
      const r = await ctx.valyu.search('semaglutide outcomes', searchOptions, signal);
      return { value: r.results.length, costUsd: r.costUsd };
    } });
    const writeStep = (key: string) => ctx.runStep({ key, kind: 'model', worstCaseUsd: ctx.model.worstCaseUsd(writeRequest), fromWriterReserve: true, run: async (signal) => {
      const r = await ctx.model.generate(writeRequest, signal);
      return { value: r.text, costUsd: r.costUsd };
    } });
    const first = await writeStep('write-1-00');
    try {
      await writeStep('write-1-01');
    } catch (error) {
      if (!(error instanceof ProviderFailure)) throw error;
    }
    return {
      outcome: 'complete',
      report: { markdown: `${String(first.status === 'done' ? first.value : '')} (${String(search.status)})`, citationCheck: { cited: 0, resolved: 0 }, numbersNotFound: [], writerFallback: 'first_answer' },
      sources: [], sentences: [], headings: [],
    };
  };

  async function costAddsUp(store: Awaited<ReturnType<typeof setup>>['store'], taskId: string) {
    const view = TaskView.parse(await store.getTask(taskId));
    expect(view).toMatchObject({ status: 'completed', outcome: 'complete', report: { writerFallback: 'first_answer' } });
    expect(view.costUsd).toBe(view.cost.spentUsd + view.cost.possiblyChargedUsd);
    const lines = view.cost.lines!.reduce((s, l) => s + l.usd, 0);
    expect(lines).toBeCloseTo(view.cost.spentUsd + view.cost.possiblyChargedUsd, 6);
    return view;
  }

  it('keeps the first answer when the re-ask is cut off, and counts the cut-off call as spent', async () => {
    const usage = { inputTokens: 1_500, outputTokens: 2_000, thoughtsTokens: 0 };
    const cutCost = haikuCostUsd(usage);
    const model = createScriptedModel([{ text: 'The first answer' }, { usage, failure: new ProviderFailure('model', 'truncated', false, 1, 200, 'max_tokens', cutCost) }]);
    const { store, deps, fake, taskId } = await setup({ model, pipeline: firstAnswerKept });
    expect(await runTask(deps, taskId)).toEqual({ status: 200, outcome: 'complete' });
    const view = await costAddsUp(store, taskId);
    const steps = (await deps.db.collection('tasks').doc(taskId).collection('steps').get()).docs.map((d) => d.data() as StepDoc);
    const reask = steps.find((s) => s.key === 'write-1-01')!;
    expect(reask).toMatchObject({ status: 'failed', reservedUsd: 0 });
    expect(reask.receipts!.at(-1)).toMatchObject({ outcome: 'truncated', costUsd: cutCost });
    // Every charge the providers reported is in the model and Valyu totals, the cut-off call's included.
    const receipts = steps.flatMap((s) => s.receipts ?? []).reduce((sum, r) => sum + (r.costUsd ?? 0), 0);
    expect(view.cost.byKind.modelUsd + view.cost.byKind.valyuUsd).toBeCloseTo(receipts, 6);
    expect(view.cost.byKind.modelUsd).toBeGreaterThan(cutCost);
    expect(view.cost.possiblyChargedUsd).toBe(0);
    expect(fake.charges).toHaveLength(1);
  });

  it('keeps the first answer when the re-ask fails at the provider, and counts the lost call as possibly charged', async () => {
    const lost = () => new ProviderFailure('model', 'server', true, 1, 500, 'overloaded');
    const model = createScriptedModel([{ text: 'The first answer' }, { failure: lost() }, { failure: lost() }, { failure: lost() }]);
    const { store, deps, taskId } = await setup({ model, pipeline: firstAnswerKept });
    expect(await runTask(deps, taskId)).toEqual({ status: 200, outcome: 'complete' });
    const view = await costAddsUp(store, taskId);
    // Three tries, each possibly charged at the call's worst case, none of it treated as free.
    expect(model.calls).toHaveLength(4);
    expect(view.cost.possiblyChargedUsd).toBeCloseTo(3 * model.worstCaseUsd(writeRequest), 6);
    expect(view.cost.reservedUsd).toBe(0);
  });

  it('a bug of our own fails the task as internal, and stores and logs its cause with keys and bodies cut out', async () => {
    const key = 'sk-ant-api03-FakeKeyForTheRedactionTest9';
    const before = process.env.ANTHROPIC_API_KEY;
    process.env.ANTHROPIC_API_KEY = key;
    try {
      const pipeline: RunPipeline = async () => {
        throw new TypeError(`Cannot read properties of undefined (reading 'sources') with ${key} {"user":"my private question"}`);
      };
      const { store, deps, taskId } = await setup({ pipeline });
      const logs: { message: string; fields: Record<string, unknown> }[] = [];
      const logged = { ...deps, log: (_s: string, message: string, fields: Record<string, unknown> = {}) => void logs.push({ message, fields }) };
      expect(await runTask(logged, taskId)).toEqual({ status: 200, outcome: 'internal' });
      const stored = (await store.readTaskDoc(taskId))!.internalError;
      expect(stored).toEqual({ kind: 'bug', name: 'TypeError', message: "Cannot read properties of undefined (reading 'sources') with [secret] [body removed]" });
      const bug = logs.find((l) => l.message === 'run: bug')!;
      expect(bug.fields).toMatchObject({ taskId, name: 'TypeError', message: (stored as { message: string }).message });
      expect(String(bug.fields.stack)).toContain('run-task.test.ts');
      const everything = JSON.stringify({ stored, logs });
      expect(everything).not.toContain(key);
      expect(everything).not.toContain('private question');
      // The API never shows the cause.
      const view = await store.getTask(taskId);
      expect(view!.error!.message).toBe(FAILURE_MESSAGES.internal.message);
      expect(JSON.stringify(view)).not.toContain('Cannot read');
    } finally {
      if (before === undefined) delete process.env.ANTHROPIC_API_KEY;
      else process.env.ANTHROPIC_API_KEY = before;
    }
  });

  it('answers an unknown task with 200 so the queue drops it', async () => {
    const { deps } = await setup();
    expect(await runTask(deps, 'no-such-task')).toEqual({ status: 200, outcome: 'missing' });
  });
});
