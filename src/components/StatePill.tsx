import { STATE_LABEL, type ConversationState } from "../machine/conversation";

const TONE: Record<ConversationState, string> = {
  idle: "text-muted",
  requestingMic: "text-muted",
  denied: "text-danger",
  micLost: "text-danger",
  listening: "text-ink",
  userSpeaking: "text-user",
  thinking: "text-muted",
  assistantSpeaking: "text-assistant",
};

const LIVE = new Set<ConversationState>(["userSpeaking", "assistantSpeaking", "thinking"]);

export function StatePill({ state, paused = false }: { state: ConversationState; paused?: boolean }) {
  const label = state === "userSpeaking" && paused ? "You paused" : STATE_LABEL[state];
  return (
    <p
      data-testid="state"
      data-state={state}
      role="status"
      className={`inline-flex items-center gap-2 rounded-full border border-line bg-panel px-3 py-1.5 text-sm font-medium ${TONE[state]}`}
    >
      <span aria-hidden className={`size-2 rounded-full bg-current ${LIVE.has(state) && !paused ? "pulse" : ""}`} />
      {label}
    </p>
  );
}
