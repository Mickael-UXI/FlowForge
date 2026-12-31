/** Runs a task on demand, one at a time. Requests made while it runs cause exactly one more run. */
export function coalesce(task: () => Promise<unknown>, onError: (error: Error) => void) {
  let current: Promise<void> | undefined;
  let again = false;
  const run = async () => {
    do {
      again = false;
      try {
        await task();
      } catch (error) {
        onError(error as Error);
      }
    } while (again);
    current = undefined;
  };
  return {
    request(): Promise<void> {
      if (current) again = true;
      else current = run();
      return current;
    },
  };
}
