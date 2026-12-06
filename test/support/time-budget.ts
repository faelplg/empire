// Keep hung-runner regressions bounded even when the production timer is removed.
export async function withinTestBudget<T>(promise: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const watchdog = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Test exceeded its 500ms budget')), 500);
  });
  try { return await Promise.race([promise, watchdog]); }
  finally { clearTimeout(timer); }
}
