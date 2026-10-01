/** SQLite 串行写队列，避免并发写冲突 */
let chain: Promise<unknown> = Promise.resolve();

export function enqueueWrite<T>(fn: () => T | Promise<T>): Promise<T> {
  const run = chain.then(() => fn());
  chain = run.catch(() => undefined);
  return run;
}
