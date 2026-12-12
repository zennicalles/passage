// The scaling table's arithmetic (Task 3): stated assumptions, measured per-task inputs from the deployed run, and the
// limits as the code and the providers set them. Every cell is computed here, so a changed input changes the table.
// The inputs file is built by src/run/scaling-inputs.ts; the claim that prints these cells is scaling-arithmetic.

/** Assumptions, stated in the README as assumptions: 1x is 100 tasks a day, a fifth of them in the busiest hour. */
export const ASSUMED = { tasksADay: 100, busiestHourShare: 1 / 5, multiples: [1, 10, 100] as const, daysAMonth: 30 };

export type PollRule = { below: [ageMs: number, pollMs: number][]; afterMs: number };
export type TaskInputs = {
  questionId: string; status: string;
  /** milliseconds from the task's creation */
  startedMs: number; finishedMs: number;
  searches: number; modelCalls: number; inputTokens: number; outputTokens: number; thinkingTokens: number;
};
export type ScalingInputs = {
  run: string; commit: string; tasks: TaskInputs[];
  pollRule: PollRule;
  limits: { queueAtOnce: number; taskCapUsd: number; dailyCapUsd: number; vercelCallsAMonth: number; inputTokensAMinute: number; outputTokensAMinute: number };
  /** daily-budget document writes per task: the reservation at POST and the settlement at the final commit */
  budgetWritesPerTask: number;
  /** function calls per task besides the POST and the polls: the home page and the task page's first render (measured in a browser) */
  pageCallsPerTask: number;
};

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

/** Calls one viewer makes for a task: the POST, then a poll each time the last answer's pollAfterMs runs out, the last one final. */
export function callsForTask(finishedMs: number, rule: PollRule): number {
  const pace = (age: number) => rule.below.find(([below]) => age < below)?.[1] ?? rule.afterMs;
  let t = pace(0);
  let calls = 2; // the POST and the first poll
  while (t < finishedMs) {
    t += pace(t);
    calls += 1;
  }
  return calls;
}

/** How a cell is printed: below 1, one significant figure; otherwise two, with thousands separated. */
export const cell = (x: number): string => (x < 1 ? String(Number(x.toPrecision(1))) : Number(x.toPrecision(2)).toLocaleString('en-US'));
const millions = (x: number) => `${Number((x / 1e6).toPrecision(1))}M`;
const share = (x: number) => (x < 0.01 ? '<1%' : `~${Number((x * 100).toPrecision(1))}%`);

export function scaling(inp: ScalingInputs) {
  const t = inp.tasks;
  const perHourBusiest = ASSUMED.tasksADay * ASSUMED.busiestHourShare;
  const slotSecs = median(t.map((x) => (x.finishedMs - x.startedMs) / 1000)); // a queue slot: start to finish
  const heldSecs = median(t.map((x) => x.finishedMs / 1000)); // the $0.40 is held from POST to the final commit
  const running = (perHourBusiest / 3600) * slotSecs;
  const admitted = (perHourBusiest / 3600) * heldSecs;
  const callsPerTask = mean(t.map((x) => callsForTask(x.finishedMs, inp.pollRule))) + inp.pageCallsPerTask;
  const vercel = ASSUMED.tasksADay * ASSUMED.daysAMonth * callsPerTask;
  const taskSecs = t.reduce((a, x) => a + (x.finishedMs - x.startedMs) / 1000, 0);
  const inPerRunningMin = (t.reduce((a, x) => a + x.inputTokens, 0) / taskSecs) * 60;
  const outPerRunningMin = (t.reduce((a, x) => a + x.outputTokens + x.thinkingTokens, 0) / taskSecs) * 60;
  const tokenShare = Math.max(inPerRunningMin / inp.limits.inputTokensAMinute, outPerRunningMin / inp.limits.outputTokensAMinute);
  const tokenShareAt = (k: number) => (running * k * tokenShare);
  const searches = mean(t.map((x) => x.searches));
  const writesASec = (inp.budgetWritesPerTask * perHourBusiest) / 3600;
  const admittedLimit = Math.floor(inp.limits.dailyCapUsd / inp.limits.taskCapUsd + 1e-9);
  const atOnceForTokenLimit = 1 / tokenShare;
  const m = ASSUMED.multiples;
  return {
    measured: {
      tasks: t.length, slotSecs, heldSecs, callsPerTask, searches, modelCalls: mean(t.map((x) => x.modelCalls)),
      inPerRunningMin, outPerRunningMin, tokenShareAtFour: tokenShare * 4,
      outputBinds: outPerRunningMin / inp.limits.outputTokensAMinute >= inPerRunningMin / inp.limits.inputTokensAMinute,
    },
    rows: {
      running: m.map((k) => cell(running * k)),
      vercel: m.map((k) => millions(vercel * k)),
      admitted: m.map((k) => cell(admitted * k)),
      tokens: m.map((k) => share(tokenShareAt(k))),
      searchesADay: m.map((k) => cell(ASSUMED.tasksADay * searches * k)),
      budgetWrites: m.map((k) => cell(writesASec * k)),
    },
    breaks: {
      queueAt: inp.limits.queueAtOnce / running,
      vercelAt: inp.limits.vercelCallsAMonth / vercel,
      // if the access-code check that runs before every page and API request also counts as a function call, each call counts twice
      vercelAtIfGateCounts: inp.limits.vercelCallsAMonth / (2 * vercel),
      admittedLimit,
      admissionAt: admittedLimit / admitted,
      tokenLimitAtOnce: atOnceForTokenLimit,
      tokenLimitAt: atOnceForTokenLimit / running,
    },
  };
}
