import type { LogEntry } from "../useVoiceTurns";

const TEXT: Record<LogEntry["kind"], string> = {
  speechStart: "You started talking",
  speechEnd: "You paused",
  turnEnd: "Your turn ended",
  bargeIn: "You talked over the assistant",
  replyStart: "Assistant started",
  replyEnd: "Assistant finished",
  replyCut: "Assistant stopped",
};

const DOT: Record<LogEntry["kind"], string> = {
  speechStart: "bg-user",
  speechEnd: "bg-muted",
  turnEnd: "bg-ink",
  bargeIn: "bg-warn",
  replyStart: "bg-assistant",
  replyEnd: "bg-muted",
  replyCut: "bg-warn",
};

export function EventLog({ entries }: { entries: LogEntry[] }) {
  if (entries.length === 0) {
    return <p className="text-sm text-muted">Events show up here as you talk.</p>;
  }
  const t0 = entries[0].t;
  return (
    <ol aria-label="Turn events" data-testid="events" className="flex flex-col-reverse gap-2">
      {entries.map((e) => (
        <li key={e.id} data-kind={e.kind} className="flex items-start gap-3 text-sm">
          <span aria-hidden className={`mt-1.5 size-2 shrink-0 rounded-full ${DOT[e.kind]}`} />
          <span className="min-w-0 flex-1">
            {TEXT[e.kind]}
            {e.detail && <span className="block text-xs text-muted">{e.detail}</span>}
          </span>
          <span className="shrink-0 font-mono text-xs tabular-nums text-muted">+{((e.t - t0) / 1000).toFixed(2)} s</span>
        </li>
      ))}
    </ol>
  );
}
