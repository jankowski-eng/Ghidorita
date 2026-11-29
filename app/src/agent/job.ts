import type { Job } from "../renderer/backend";

/** Awaits a backend `Job`, cancelling it when the call is aborted (or already was). */
export async function run<T>(ctx: { signal?: AbortSignal }, job: Job<T> | { result: Promise<T>; cancel(): unknown }): Promise<T> {
  const cancel = () => { void job.cancel(); };
  if (ctx.signal?.aborted) cancel(); // already cancelled: the listener would never fire
  ctx.signal?.addEventListener("abort", cancel, { once: true });
  try { return await job.result; } finally { ctx.signal?.removeEventListener("abort", cancel); }
}
