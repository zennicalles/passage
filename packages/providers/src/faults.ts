// Named places where a test can break a running task. Production passes `noFaults`; nothing here runs unless a
// test installs it. Each seam records that it fired, because a fault test whose fault never fired proves nothing.

export type FaultSeam = 'afterPaidCall' | 'afterLedgerCommit' | 'beforeFinalCommit' | 'onEnqueue' | 'onHeartbeat';

export interface Faults {
  /** Called at each seam; may throw (a Crash, a network error) to break the task right there. */
  at(seam: FaultSeam, detail: string): Promise<void>;
}

export const noFaults: Faults = { at: async () => {} };

/** A hard kill: nothing after it runs, not even cleanup. Thrown by a test's fault to stand in for a dead process. */
export class Crash extends Error {
  override readonly name = 'Crash';
  readonly seam: FaultSeam;
  readonly detail: string;

  constructor(seam: FaultSeam, detail: string) {
    super(`simulated crash at ${seam} (${detail})`);
    this.seam = seam;
    this.detail = detail;
  }
}

export interface ScriptedFaults extends Faults {
  /** Every seam reached, in order, as 'seam:detail'. */
  reached: string[];
  /** The faults that actually fired. */
  fired: string[];
}

/**
 * Throws `make()` the first time `seam` is reached with a detail matching `when` (all details if omitted).
 * Fires once, like a real crash: the retry that follows runs clean.
 */
export function faultOnce(seam: FaultSeam, when: (detail: string) => boolean = () => true, make: (detail: string) => Error = (d) => new Crash(seam, d)): ScriptedFaults {
  const reached: string[] = [];
  const fired: string[] = [];
  return {
    reached,
    fired,
    async at(s, detail) {
      reached.push(`${s}:${detail}`);
      if (s === seam && fired.length === 0 && when(detail)) {
        fired.push(`${s}:${detail}`);
        throw make(detail);
      }
    },
  };
}
