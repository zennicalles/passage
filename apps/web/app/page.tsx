// Home: finished examples in each honest state first, then the question form and your own tasks.
import { cookies } from 'next/headers';
import { ExampleRow } from '@/components/ExampleRow';
import { SubmitForm } from '@/components/SubmitForm';
import { ACCESS_COOKIE, hasAccess } from '@/lib/access';
import { ACCESS_HINT } from '@/lib/product';
import { TaskList } from '@/components/TaskList';
import { exampleTaskIds, getTasksByIds, listMyTasks } from '@/lib/backend';
import { readClientId } from '@/lib/client-id';
import type { TaskSummary } from '@/lib/contract';

export const dynamic = 'force-dynamic';

// One clinical, one led by preprints (a disagreement), one led by patents: the range the brief names.
// The last two are from the evals development set (q33, q41), never the held-out questions.
const EXAMPLE_QUESTIONS = [
  'What is the trial evidence for SGLT2 inhibitors in heart failure with preserved ejection fraction?',
  'Was room-temperature superconductivity in the copper-doped lead apatite LK-99 confirmed by other groups?',
  'What do the University of Pennsylvania patents on modified-nucleoside mRNA claim, and which patents has Moderna asserted against the Pfizer-BioNTech COVID-19 vaccine?',
];

async function tasksOrEmpty(load: () => ReturnType<typeof listMyTasks>): Promise<TaskSummary[]> {
  const result = await load();
  return result.kind === 'ok' ? result.body.tasks : [];
}

export default async function Home() {
  const clientId = await readClientId();
  const unlocked = hasAccess((await cookies()).get(ACCESS_COOKIE)?.value, 'submit');
  const [mine, examples] = await Promise.all([
    clientId ? tasksOrEmpty(() => listMyTasks(clientId)) : Promise.resolve([]),
    tasksOrEmpty(() => getTasksByIds(exampleTaskIds())),
  ]);
  return (
    <div className="space-y-10">
      <p className="max-w-2xl text-muted">
        Ask a scientific question. Passage searches papers, preprints, clinical trials, patents, drug labels,
        compound records and the web, then writes a short report in which every claim links to the passage it came
        from.
      </p>
      <ExampleRow tasks={examples} />
      <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <section aria-labelledby="ask" className="space-y-4">
          <h2 id="ask" className="label">Ask your own</h2>
          <SubmitForm examples={EXAMPLE_QUESTIONS} codeHint={unlocked ? undefined : ACCESS_HINT} />
        </section>
        <aside>
          <section aria-labelledby="your-tasks">
            <h2 id="your-tasks" className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted">Your tasks</h2>
            <TaskList tasks={mine} empty="Tasks you submit from this browser appear here." />
          </section>
        </aside>
      </div>
    </div>
  );
}
