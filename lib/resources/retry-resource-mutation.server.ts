import "server-only";

export async function retryResourceMutation(
  operation: () => PromiseLike<{ error: unknown }>
): Promise<boolean> {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const { error } = await operation();
      if (!error) return true;
    } catch {
      // A failed request can have reached the server. Both delete operations are idempotent.
    }
  }
  return false;
}
