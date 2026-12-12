// Home: ask a question, see your own tasks, open a finished example.
import { cookies } from 'next/headers';
import { SubmitForm } from '@/components/SubmitForm';
import { ACCESS_COOKIE, hasAccess } from '@/lib/access';
import { ACCESS_HINT } from '@/lib/product';
import { TaskList } from '@/components/TaskList';
import { exampleTaskIds, getTasksByIds, listMyTasks } from '@/lib/backend';
import { readClientId } from '@/lib/client-id';
import type { TaskSummary } from '@/lib/contract';

export const dynamic = 'force-dynamic';

const EXAMPLE_QUESTIONS = [
  'What is the trial evidence for SGLT2 inhibitors in heart failure with preserved ejection fraction?',
  'Do GLP-1 receptor agonists reduce major cardiovascular events in people without diabetes?',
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
    <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <section className="space-y-4">
        <p className="max-w-2xl text-muted">
          Ask a scientific question. Passage searches papers, preprints, clinical trials, drug labels and the web,
          then writes a short report in which every claim links to the passage it came from.
        </p>
        <SubmitForm examples={EXAMPLE_QUESTIONS} codeHint={unlocked ? undefined : ACCESS_HINT} />
      </section>
      <aside className="space-y-8">
        <section aria-labelledby="your-tasks">
          <h2 id="your-tasks" className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted">Your tasks</h2>
          <TaskList tasks={mine} empty="Tasks you submit from this browser appear here." />
        </section>
        <section aria-labelledby="examples">
          <h2 id="examples" className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted">Finished examples</h2>
          <TaskList tasks={examples} empty="No examples yet." />
        </section>
      </aside>
    </div>
  );
}
