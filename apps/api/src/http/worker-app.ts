// The private worker: POST /run, called only by Cloud Tasks (Cloud Run checks the queue's identity token before
// the request reaches us). 200 = the task is final, drop the message; 503 + Retry-After = deliver it again later.
// POST /sweep, called only by Cloud Scheduler (its own service account, checked by Cloud Run the same way): fails
// every task past its 30-minute wall clock that nobody has read, so its share of the day's budget goes back.
import { Hono } from 'hono';
import { RunRequest, type ErrorBody } from '@research-service/shared';
import { addHealth } from '../health.ts';
import { describeBug, type Logger } from '../log.ts';
import { takeTxStats, watchTxStats } from '../store/tx.ts';
import type { RunAnswer } from '../worker/run-task.ts';

export function createWorkerApp(run: (taskId: string) => Promise<RunAnswer>, log: Logger, sweep?: () => Promise<number>): Hono {
  const app = new Hono();
  addHealth(app);

  if (sweep) {
    app.post('/sweep', async (c) => {
      const started = Date.now();
      try {
        const repaired = await sweep();
        log('INFO', 'sweep: done', { repaired, ms: Date.now() - started });
        return c.json({ repaired }, 200);
      } catch (error) {
        // The scheduler calls again in five minutes; each repair is its own transaction, so nothing is half done.
        log('ERROR', 'sweep: failed', describeBug(error));
        const body: ErrorBody = { error: { code: 'internal', message: 'The sweep failed; the next one will try again.' } };
        return c.json(body, 500);
      }
    });
  }

  app.post('/run', async (c) => {
    const parsed = RunRequest.safeParse(await c.req.json().catch(() => undefined));
    // A malformed body can never succeed: 200 drops it instead of letting the queue retry it ten times.
    if (!parsed.success) {
      log('WARNING', 'run: bad body');
      return c.json({ outcome: 'bad_request' }, 200);
    }
    const { taskId } = parsed.data;
    const attempt = c.req.header('X-CloudTasks-TaskRetryCount');
    const started = Date.now();
    watchTxStats(taskId);
    let answer: RunAnswer;
    try {
      answer = await run(taskId);
    } catch (error) {
      // A crash the handler did not turn into a final state: leave the task to the lease and the queue's retry.
      const tx = takeTxStats(taskId);
      log('ERROR', 'run: crashed', { taskId, attempt, txCount: tx?.transactions, ...describeBug(error) });
      const body: ErrorBody = { error: { code: 'internal', message: 'The attempt crashed; the queue will retry.' } };
      return c.json(body, 500);
    }
    // Firestore contention on this task during this attempt: how many transactions, how many retried attempts.
    const tx = takeTxStats(taskId);
    log('INFO', 'run: done', {
      taskId,
      outcome: answer.outcome,
      status: answer.status,
      ms: Date.now() - started,
      attempt,
      txCount: tx?.transactions,
      txRetries: tx?.retries,
      txMaxAttempts: tx?.maxAttempts,
      txSlowestMs: tx?.slowestMs,
    });
    if (answer.status === 503) {
      c.header('Retry-After', String(answer.retryAfterSeconds));
      return c.json({ outcome: answer.outcome }, 503);
    }
    return c.json({ outcome: answer.outcome }, 200);
  });

  app.notFound((c) => c.json({ error: { code: 'not_found', message: 'No such route.' } } satisfies ErrorBody, 404));
  return app;
}
