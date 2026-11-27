/**
 * utils/parallel.js  —  emulation of the BlazeMeter "bzm - Parallel Controller"
 * =============================================================================
 * JMX structure (every Thread Group, last element):
 *
 *   bzm - Parallel Controller            (MAX_THREAD_NUMBER 6, no limit)
 *     Runtime Controller  (${ScenarioTime_Second} s)  ->  Loop Controller (forever)  ->  Constant Timer 10 000 ms  ->  sampler A
 *     Runtime Controller  (${ScenarioTime_Second} s)  ->  Loop Controller (forever)  ->  Constant Timer 10 000 ms  ->  sampler B
 *     ...
 *
 * i.e. every branch is its own little thread that loops "wait <timer> ms, then send the request" for <runtime> seconds,
 * all branches running AT THE SAME TIME on behalf of one user.
 *
 * k6 has no per-VU threads, so this function reproduces it with a small scheduler inside the VU:
 *   - each branch keeps its own "next fire time"  (= previous response completion + its Constant Timer delay)
 *   - when one or more branches are due they are sent TOGETHER with http.batch() (parallel connections),
 *     then the VU sleeps until the next branch is due
 *   - a branch stops looping once its Runtime Controller time (runSeconds) has elapsed, measured, like JMeter,
 *     BEFORE starting a new loop (so the last request may happen up to <delay> seconds after the runtime)
 *   - the function returns when all branches are finished (the Parallel Controller waits for all its children)
 *
 * Differences from JMeter (documented in README): requests that fall due at the same instant are batched, and the
 * completion time of a request is derived from its k6 timing; real JMeter threads would drift independently.
 */
import http from 'k6/http'; // k6 built-in: http.batch() sends several requests concurrently
import { sleep } from 'k6'; // k6 built-in: replaces JMeter "Constant Timer"

/**
 * @param {Array<{label:string, delaySeconds:number, runSeconds:number, prepare:function}>} branches
 *   label         JMeter sampler name (for logging only)
 *   delaySeconds  JMeter Constant Timer (converted to seconds)
 *   runSeconds    JMeter Runtime Controller "Runtime (seconds)"
 *   prepare()     returns a prepared request (utils/httpClient.js -> prepareRequest()); called on every loop
 */
export function runParallelBranches(branches) {
  const t0 = Date.now();
  const state = branches.map((b) => ({
    branch: b,
    nextAt: t0 + b.delaySeconds * 1000, // first request happens after the first timer delay
    endAt: t0 + b.runSeconds * 1000, // Runtime Controller deadline
    done: false,
  }));

  for (;;) {
    const live = state.filter((s) => !s.done);
    if (live.length === 0) break;

    // 1) wait until the earliest branch is due (Constant Timer)
    const earliest = Math.min(...live.map((s) => s.nextAt));
    const waitMs = earliest - Date.now();
    if (waitMs > 0) sleep(waitMs / 1000);

    // 2) every branch that is due now fires together
    const now = Date.now();
    const due = live.filter((s) => s.nextAt <= now);
    const prepared = due.map((s) => s.branch.prepare());

    const startedAt = Date.now();
    const responses =
      prepared.length === 1
        ? [http.request(prepared[0].method, prepared[0].url, prepared[0].body, prepared[0].params)]
        : http.batch(prepared.map((p) => ({ method: p.method, url: p.url, body: p.body, params: p.params })));

    // 3) run checks/extractors and schedule the next loop of each branch
    due.forEach((s, i) => {
      const res = prepared[i].finish(responses[i]);
      const completedAt = startedAt + ((res.timings && res.timings.duration) || 0);
      if (completedAt >= s.endAt) s.done = true; // Runtime Controller elapsed -> branch ends
      else s.nextAt = completedAt + s.branch.delaySeconds * 1000;
    });
  }
}
