'use client';

// Keeps a task up to date by asking our server route again after the delay the backend suggests
// (pollAfterMs), and stops once the task is completed or failed.
// - Sends the last ETag, so an unchanged task comes back as a 304 with no body.
// - Pauses while the tab is hidden and asks at once when it becomes visible again.
// - On a network error it keeps the last known state, says it is retrying, and backs off.
//   The browser never decides on its own that a task failed.

import { useEffect, useRef, useState } from 'react';
import { isFinal, type TaskView } from './contract';

export type Connection = 'ok' | 'retrying' | 'gone';

const MAX_BACKOFF_MS = 30_000;

export function usePolledTask(initial: TaskView) {
  const [task, setTask] = useState(initial);
  const [connection, setConnection] = useState<Connection>('ok');
  const [checkedAt, setCheckedAt] = useState(() => Date.now());
  const latest = useRef(initial);

  useEffect(() => {
    if (isFinal(initial.status)) return;
    let etag: string | undefined;
    let failures = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;

    const schedule = (ms: number) => {
      if (!stopped) timer = setTimeout(poll, ms);
    };

    async function poll() {
      if (document.hidden) return; // resumed by the visibility listener
      try {
        const res = await fetch(`/api/tasks/${initial.id}`, {
          headers: etag ? { 'if-none-match': etag } : {},
          cache: 'no-store',
        });
        if (res.status === 404) {
          setConnection('gone');
          stopped = true;
          return;
        }
        if (res.status !== 304 && !res.ok) throw new Error(`status ${res.status}`);
        if (res.status === 200) {
          etag = res.headers.get('etag') ?? undefined;
          latest.current = (await res.json()) as TaskView;
          setTask(latest.current);
        }
        failures = 0;
        setConnection('ok');
        setCheckedAt(Date.now());
        if (isFinal(latest.current.status)) {
          stopped = true;
          return;
        }
        schedule(latest.current.pollAfterMs || 4_000);
      } catch {
        failures += 1;
        setConnection('retrying');
        schedule(Math.min(MAX_BACKOFF_MS, 2_000 * 2 ** failures));
      }
    }

    const onVisible = () => {
      if (!document.hidden && !stopped) {
        clearTimeout(timer);
        poll();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    schedule(initial.pollAfterMs || 2_000);

    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [initial.id, initial.status, initial.pollAfterMs]);

  return { task, connection, checkedAt };
}
