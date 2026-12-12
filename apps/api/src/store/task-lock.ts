// All writes to one task come from the one worker holding its lease, so they can wait their turn in process
// instead of fighting over the task document in Firestore: on the emulator, six concurrent searches took 7.3 s
// of lock contention without this and 0.5 s with it. The transactions still guard against any other process.
const chains = new Map<string, Promise<unknown>>();

export function withTaskLock<T>(taskId: string, work: () => Promise<T>): Promise<T> {
  const previous = chains.get(taskId) ?? Promise.resolve();
  const next = previous.then(work, work);
  const settled = next.then(
    () => undefined,
    () => undefined,
  );
  chains.set(taskId, settled);
  void settled.then(() => {
    if (chains.get(taskId) === settled) chains.delete(taskId);
  });
  return next;
}
