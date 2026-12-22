// Slack for the few unit tests that assert a duration.
//
// Those tests exist to catch a change of COMPLEXITY (seconds or hours instead of
// milliseconds), never to benchmark. Their budgets were tuned on an idle machine,
// so they failed for no reason on a busy one, and on every CI run once coverage
// instrumentation (c8, which sets NODE_V8_COVERAGE) multiplied the cost by four.
const INSTRUMENTED_SLACK = 12;
const BUSY_MACHINE_SLACK = 4;

const slack =
  process.env.CI !== undefined || process.env.NODE_V8_COVERAGE !== undefined
    ? INSTRUMENTED_SLACK
    : BUSY_MACHINE_SLACK;

/** The duration a test may really take, given the one it takes on an idle machine. */
export function timingBudget(idleMs: number): number {
  return idleMs * slack;
}
