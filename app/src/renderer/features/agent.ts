import { useEffect, useRef } from "react";
import type { Address, FunctionInfo, Token } from "../../../../protocol";
import { agentName } from "../../agent/attribution";
import { changeView, createAgentExecutor, type AgentHost, type ConfirmFn } from "../../agent/host";
import { ToolError, type AccessMode, type AgentState, type AgentView } from "../../agent/types";
import { followAgent, followingAgent } from "./agentFollow";
import type { ProgramChange } from "../backend";
import { functionsMayChange } from "../changes";
import { changeLog } from "../changeLog";
import { tokenAt } from "../editActions";
import type { Source } from "../nav";
import { createStore } from "../store/createStore";
import { useSession } from "../store/session";
import type { Views } from "../store/views";
import type { TabsApi } from "../useTabs";

// ---- AgentUi ----
export interface ViewDeps {
  views: { getState(): Views };
  refs: { listingRow: { current: (() => { address: Address; label?: string; mnemonic: string; operands: string } | undefined) | null }; editor: { current: any }; lastPane: { current: "listing" | "decompiler" } };
  /** the active decompiler tab: its entry and result */
  decompiler(): { entry: Address; text: string; tokens: Token[] } | null;
}
/** What the user is looking at. The cursor is the shared `cursorAt`; the text under it is the decompiler token or the listing row, whichever pane had the focus last. */
export function agentView(d: ViewDeps): AgentView {
  const v = d.views.getState(), tab = d.decompiler(), ed = d.refs.editor.current;
  let under: string | null = null, selection: string | null = null;
  if (d.refs.lastPane.current === "decompiler" && tab && ed) {
    const pos = ed.getPosition?.();
    const tok = pos ? tokenAt(tab.tokens, pos.lineNumber, pos.column) : undefined;
    if (tok) under = (tab.text.split("\n")[tok.line] ?? "").slice(tok.colStart, tok.colEnd) || null;
    const sel = ed.getSelection?.();
    if (sel && !sel.isEmpty?.()) selection = ed.getModel?.()?.getValueInRange(sel) || null;
  } else {
    const row = d.refs.listingRow.current?.();
    if (row) under = [row.address, row.label, row.mnemonic, row.operands].filter(Boolean).join(" ");
  }
  return { address: v.cursorAt ?? v.nav.current?.address ?? null, function: v.fn ? { name: v.fn.name, entry: v.fn.entry } : null, tab: tab?.entry ?? null, under, selection };
}

/**
 * `AgentUi.confirm` as the Confirm dialog in the views store. Questions queue (one dialog at a time, oldest first); another open dialog
 * (edit, form) does not block it: it is rendered last and so on top. False when declined, aborted (call cancelled or timed out) or the program is replaced.
 */
export function createConfirmer(views: { getState(): Views; dispatch(a: { type: "set"; patch: Partial<Views> }): void }, onReset: (f: () => void) => () => void): ConfirmFn {
  const queue: NonNullable<Views["agentAsk"]>[] = [];
  const show = () => { if (views.getState().agentAsk !== (queue[0] ?? null)) views.dispatch({ type: "set", patch: { agentAsk: queue[0] ?? null } }); };
  onReset(() => { for (const a of [...queue]) a.answer(false); });
  return (message, { client, signal }) => new Promise<boolean>((resolve) => {
    if (signal.aborted) return resolve(false);
    const ask = { client, message, answer: (ok: boolean) => {
      const i = queue.indexOf(ask);
      if (i < 0) return;
      queue.splice(i, 1); signal.removeEventListener("abort", abort); resolve(ok); show();
    } };
    const abort = () => ask.answer(false);
    signal.addEventListener("abort", abort);
    queue.push(ask); show();
  });
}

// ---- status bar ----
export const agentStatus = createStore<{ state: AgentState; busy: number }, { state?: AgentState; busy?: number }>((s, a) => ({ ...s, ...a }), { state: { mode: "off", clients: [] }, busy: 0 });
/** The status bar's badge: null when no client is connected (the mode alone shows nothing). */
export function agentBadge(state: AgentState, busy: number): { label: string; pulsing: boolean } | null {
  return state.clients.length ? { label: `Agent: ${state.clients.map((id) => agentName(id, state.clients)).join(", ")}`, pulsing: busy > 0 } : null;
}

/**
 * The app's function list for `ctx.functions()`: the store's, while it is trustworthy. It is behind from the moment an edit is recorded in the change log (that is before
 * its program_changed arrives, so the next call already asks the provider) until its refetch lands (a new array). A program_changed that cannot change functions
 * (`functionsMayChange`, the decision the refetch itself uses) ends that: no refetch follows it. A notification that arrived BEFORE its edit's reply (matched by undo-step name, within 5 s) has already decided, so the entry does not mark the list stale again. Only a NEW entry that names its undo step (an edit that committed something) or an undo / redo of one (its `undone` flips) counts: a save, a reconcile or an edit that changed nothing triggers no refetch that could clear the mark. While the program is still being read the list is not there yet: `list()` is null then.
 */
export function trackFunctions(s: { store: { getState(): { program: unknown; map: unknown; reading: boolean; funcs: FunctionInfo[] } }; onChanged(f: (p: ProgramChange) => void): () => void }, log?: { items: readonly { id: number; undoName?: string; undone?: boolean }[]; subscribe(f: () => void): () => void }) {
  let behind: FunctionInfo[] | null = null;
  const seen = new Map<number, boolean>((log?.items ?? []).map((c) => [c.id, !!c.undone])); // entry id -> undone, as last seen
  // The notification (program_changed) and the reply (the change-log entry) of one edit arrive in either order. Each side waits for the other, each pair cancels, and a pair is never reused:
  const early: { names: string[]; at: number }[] = []; // notifications that came first, until their entry shows up
  const waiting: { name: string; at: number }[] = []; // entries that came first (they marked the list stale), until their notification shows up
  const prune = (now: number) => { for (const q of [early, waiting]) while (q.length && now - q[0].at > 5000) q.shift(); }; // before every match: a stale event never pairs
  const offChanged = s.onChanged((p) => {
    const funcs = s.store.getState().funcs;
    behind = functionsMayChange(p, funcs) ? funcs : null;
    const now = Date.now(), names = [p.undo?.undoName, p.undo?.redoName].filter((n): n is string => !!n); // an edit or a redo names its step in undoName, an undo in redoName
    prune(now);
    const j = waiting.findIndex((w) => names.includes(w.name));
    if (j >= 0) waiting.splice(j, 1); else early.push({ names, at: now });
  });
  const offLog = log?.subscribe(() => {
    let changed = false;
    const now = Date.now();
    for (const c of log.items) { // a new entry, or an old one undone / redone
      if (seen.get(c.id) === !!c.undone) continue;
      seen.set(c.id, !!c.undone);
      if (!c.undoName) continue;
      prune(now);
      const i = early.findIndex((r) => r.names.includes(c.undoName!)); // its notification already decided (above): do not mark the list stale again with nothing left to clear it
      if (i >= 0) early.splice(i, 1); else { changed = true; waiting.push({ name: c.undoName, at: now }); }
    }
    if (changed) behind = s.store.getState().funcs;
  });
  return { dispose: () => { offChanged(); offLog?.(); }, list: (): FunctionInfo[] | null => { const st = s.store.getState(); return st.program && st.map && !st.reading && st.funcs !== behind ? st.funcs : null; } };
}

/** Wires the executor to the app: the active program, the views, navigation through `go` (source "agent"), the Confirm dialog. Handlers are registered once and read the latest closures. */
export function useAgent(tabs: TabsApi, go: (a: Address, s: Source) => Promise<void>) {
  const s = useSession();
  const latest = useRef({ tabs, go }); latest.current = { tabs, go };
  useEffect(() => {
    const host = (window as any).host as Partial<AgentHost> | undefined;
    if (!host?.onAgentCall || !host.onAgentCancel || !host.onAgentState || !host.agentReady || !host.agentReply) return;
    const fns = trackFunctions(s, changeLog);
    const follow = followAgent(s, (a) => latest.current.go(a, "agent"));
    let offReset = () => {}; // the confirmer's reset listener
    const ex = createAgentExecutor({
      backend: s.backend, program: () => s.program(), functions: fns.list, changes: changeView(() => changeLog.items), host: host as AgentHost,
      ui: {
        view: async () => agentView({ views: s.views, refs: s.refs, decompiler: () => {
          const { tabs: t } = latest.current, tab = t.state.tabs.find((x) => x.id === t.state.active), d = tab && t.data[tab.id];
          return tab && d ? { entry: tab.entry, text: d.text, tokens: d.tokens } : null;
        } }),
        goto: (a) => latest.current.go(a, "agent"),
        // s.open and s.closeProgram swallow their failures (the window shows them): the tools read the outcome back from the backend
        openProgram: async (t, signal) => {
          // only an open this call started may be cancelled: the store's current open job could be the user's own import
          let started = false;
          const onAbort = () => { if (started) s.cancelOpen(); };
          signal?.addEventListener("abort", onAbort, { once: true });
          const begin = () => {
            if (signal?.aborted) throw new ToolError("cancelled before it started");
            if (s.blocked()) throw new ToolError("The window is busy (an open or a save is in progress). Try again in a moment.");
            started = true; // open() starts synchronously from here, so the job it creates is ours
          };
          try {
            if ("path" in t) { begin(); await s.open(t.path, {}, undefined, "background"); }
            else {
              const entry = (await s.backend.projects.list()).find((e) => e.programId === t.programId);
              if (!entry) throw new ToolError("That stored program no longer exists.");
              begin();
              await s.open(entry.name, {}, entry, "background");
            }
          } finally { signal?.removeEventListener("abort", onAbort); }
        },
        closeProgram: () => s.closeProgram(),
        highlight: async (h) => s.views.dispatch({ type: "set", patch: { agentHl: h } }),
        clearHighlight: async () => s.views.dispatch({ type: "set", patch: { agentHl: null } }),
      },
      onCall: (tool, args) => { if (followingAgent()) follow(tool, args); },
      confirm: createConfirmer(s.views, (f) => (offReset = s.onReset(f))), onBusy: (busy) => agentStatus.dispatch({ busy }),
    });
    const off = ex.listen(host as AgentHost, (state) => agentStatus.dispatch({ state }));
    return () => { off(); offReset(); fns.dispose(); follow.cancel(); agentStatus.dispatch({ state: { mode: "off" as AccessMode, clients: [] }, busy: 0 }); };
  }, []); // eslint-disable-line
}
