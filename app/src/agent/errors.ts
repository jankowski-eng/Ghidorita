import { BackendError } from "../renderer/backend";
import { esc } from "./format";
import { ToolError, type JsonSchema } from "./types";

/** What to do about "busy", by what the backend says is busy: analysis, an open in progress, the debugger. */
function busy(m: string): ToolError {
  if (/^analysis (already )?running\b/i.test(m)) return new ToolError(`Busy: ${m}. Reads still work but edits wait: call wait_for_analysis, then retry.`);
  if (/^(the target |already attached|pause the target )/i.test(m)) return new ToolError(`Busy: ${m}. The target is changing state; call debug_state, then retry.`);
  if (/^open_binary (already )?in progress\b/i.test(m)) return new ToolError(`Busy: ${m}. A program is being opened; call status shortly, then retry.`);
  return new ToolError(m ? `Busy: ${m}.` : "Busy: the backend is occupied. Call status shortly, then retry.");
}

/**
 * Anything a handler's backend call throws, as the text the agent reads (docs/AGENTS_MCP.md "Errors are instructions").
 * A `ToolError` passes through. `canRaiseTimeout`: the tool has a `timeoutSecs` argument, so a timeout message may suggest it. The executor applies this to every handler failure, and handlers use it to add context or to decide on a retry (`kind`).
 */
export function toToolError(e: unknown, canRaiseTimeout = false): ToolError {
  if (e instanceof ToolError) return e;
  if (e instanceof BackendError) {
    const m = esc(e.message, 300); // may carry names from the binary (a data type path, a symbol): escaped and bounded like every other untrusted text
    switch (e.kind) {
      case "busy": return busy(m.replace(/^busy\b:?\s*/i, "")); // the provider's message often starts with "Busy:" itself
      case "stale":
      case "noProgram": return new ToolError("The user opened, replaced or closed the program while this ran. Call status to see what is open now.");
      case "timeout": return new ToolError(`Timed out: ${m}. Retry ${canRaiseTimeout ? "with a larger timeoutSecs, or " : ""}on a smaller target.`);
      case "cancelled": return new ToolError(`Cancelled: ${m}. Another change raced this one; retry it.`);
      case "notFound": return new ToolError(`Not found: ${m}`);
      case "invalid": return new ToolError(`Invalid argument: ${m}`);
      case "unsupported": return new ToolError(`This provider does not support that (${m}). Check the capabilities in status.`);
      case "target": return new ToolError(`Debug target error: ${m}`);
      case "projectLocked": return new ToolError(`The project is locked by another Ghidorita process: ${m}`);
      default: return new ToolError(`Ghidorita's backend failed (${e.kind}): ${m}. Call status; the user may need to restart the app.`);
    }
  }
  if (e instanceof Error && e.name === "AbortError") return new ToolError("Cancelled.");
  return new ToolError(e instanceof Error ? e.message : String(e));
}
export const isKind = (e: unknown, kind: BackendError["kind"]): boolean => e instanceof BackendError && e.kind === kind;

/** Whether a tool takes `timeoutSecs`, so its timeout message may tell the agent to raise it. */
export const hasTimeout = (s: JsonSchema): boolean => "timeoutSecs" in (s.properties ?? {});
