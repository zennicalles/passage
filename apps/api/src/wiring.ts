// The worker's real dependencies, built from the environment. Shared by the worker service and the local stack.
import type { Firestore } from '@google-cloud/firestore';
import { createAnthropicClient, createValyuClient } from '@research-service/providers';
import { PIPELINE_LIMITS, runPipeline } from '@research-service/research';
import { modelIdFromEnv } from './config.ts';
import { oneOf, required } from './env.ts';
import { stdoutLogger } from './log.ts';
import type { Store, StoreConfig } from './store/store.ts';
import type { WorkerDeps } from './worker/run-task.ts';

export function workerDepsFromEnv(db: Firestore, store: Store, storeConfig: StoreConfig, shutdown: AbortSignal): WorkerDeps {
  // The instance's start-up time is billed to the first task it runs, as Cloud Run bills it.
  let startupBilled = false;
  const startupMs = () => {
    if (startupBilled) return 0;
    startupBilled = true;
    return Math.round(process.uptime() * 1000);
  };
  return {
    db,
    store,
    valyu: createValyuClient({ apiKey: required('VALYU_API_KEY') }),
    model: createAnthropicClient({ apiKey: required('ANTHROPIC_API_KEY'), model: modelIdFromEnv() }),
    runPipeline,
    limits: PIPELINE_LIMITS,
    config: {
      heartbeatMs: Math.round(storeConfig.leaseMs / 4),
      maxRuntimeMs: storeConfig.maxRuntimeMs,
      followUpArm: oneOf('FOLLOW_UP_ARM', ['off', 'control', 'on'] as const, 'on'),
    },
    shutdown,
    startupMs,
    log: stdoutLogger,
  };
}
