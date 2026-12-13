// The private worker service (Cloud Run `worker`): POST /run from Cloud Tasks, POST /sweep from Cloud Scheduler.
import { firestoreFromEnv, storeConfigFromEnv } from './config.ts';
import { createWorkerApp } from './http/worker-app.ts';
import { stdoutLogger } from './log.ts';
import { listen } from './serve.ts';
import { createStore } from './store/store.ts';
import { workerDepsFromEnv } from './wiring.ts';
import { runTask } from './worker/run-task.ts';

const shutdown = new AbortController();
process.once('SIGTERM', () => shutdown.abort());

const db = firestoreFromEnv();
const storeConfig = storeConfigFromEnv();
const store = createStore(db, storeConfig);
const deps = workerDepsFromEnv(db, store, storeConfig, shutdown.signal);
listen(createWorkerApp((taskId) => runTask(deps, taskId), stdoutLogger, () => store.sweepStaleTasks()), 'worker');
