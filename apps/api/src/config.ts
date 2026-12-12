// What both services agree on: the store's limits, and the writer's reserve, which the api must know at creation
// (it reserves the task's whole cap) and the worker must know when it runs the task.
import { Firestore } from '@google-cloud/firestore';
import { haikuWorstCaseUsd } from '@research-service/providers';
import { PIPELINE_LIMITS } from '@research-service/research';
import { numberEnv } from './env.ts';
import { DEFAULT_STORE_CONFIG, type StoreConfig } from './store/store.ts';
import { writerReserveUsd } from './worker/run-task.ts';

export function storeConfigFromEnv(): StoreConfig {
  return {
    ...DEFAULT_STORE_CONFIG,
    taskCapUsd: numberEnv('TASK_CAP_USD', DEFAULT_STORE_CONFIG.taskCapUsd),
    dailyCapUsd: numberEnv('DAILY_CAP_USD', DEFAULT_STORE_CONFIG.dailyCapUsd),
    leaseMs: numberEnv('LEASE_MS', DEFAULT_STORE_CONFIG.leaseMs),
    writerReserveUsd: writerReserveUsd({ worstCaseUsd: haikuWorstCaseUsd }, PIPELINE_LIMITS),
  };
}

export function firestoreFromEnv(): Firestore {
  return new Firestore({ ...(process.env.GOOGLE_CLOUD_PROJECT ? { projectId: process.env.GOOGLE_CLOUD_PROJECT } : {}), ignoreUndefinedProperties: true });
}
