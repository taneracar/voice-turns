import { assign, setup } from "xstate";

/**
 * Who has the floor. The machine knows nothing about audio: the mic adapter
 * feeds it detector events and it decides what the UI and the reply player
 * should be doing.
 */

export interface Turn {
  id: number;
  startedAt: number;
  endedAt?: number;
  pauses: number;
  /** True when this turn began by talking over the assistant. */
  bargeIn: boolean;
}

export interface ConversationContext {
  turns: Turn[];
  interruptions: number;
  replies: number;
  error?: string;
}

export type ConversationEvent =
  | { type: "START" }
  | { type: "STOP" }
  | { type: "RETRY" }
  | { type: "MIC_GRANTED" }
  | { type: "MIC_DENIED"; reason: string }
  | { type: "DEVICE_LOST" }
  | { type: "SPEECH_START"; t: number }
  | { type: "SPEECH_END"; t: number }
  | { type: "TURN_END"; t: number }
  | { type: "BARGE_IN"; t: number }
  | { type: "REPLY_DONE" };

export const THINKING_MS = 600;

const lastTurn = (ctx: ConversationContext) => ctx.turns[ctx.turns.length - 1];

export const conversationMachine = setup({
  types: {
    context: {} as ConversationContext,
    events: {} as ConversationEvent,
  },
  delays: { thinking: THINKING_MS },
  actions: {
    openTurn: assign(({ context, event }) => {
      const t = "t" in event ? event.t : 0;
      const bargeIn = event.type === "BARGE_IN";
      return {
        turns: [...context.turns, { id: context.turns.length + 1, startedAt: t, pauses: 0, bargeIn }],
        interruptions: context.interruptions + (bargeIn ? 1 : 0),
      };
    }),
    countPause: assign(({ context }) => {
      const turns = context.turns.slice();
      const last = turns[turns.length - 1];
      if (last) turns[turns.length - 1] = { ...last, pauses: last.pauses + 1 };
      return { turns };
    }),
    closeTurn: assign(({ context, event }) => {
      const turns = context.turns.slice();
      const last = turns[turns.length - 1];
      if (last && "t" in event) turns[turns.length - 1] = { ...last, endedAt: event.t };
      return { turns };
    }),
    countReply: assign(({ context }) => ({ replies: context.replies + 1 })),
    rememberError: assign(({ event }) => ({ error: event.type === "MIC_DENIED" ? event.reason : "Microphone disconnected" })),
    clearError: assign({ error: undefined }),
  },
  guards: {
    turnIsOpen: ({ context }) => {
      const last = lastTurn(context);
      return !!last && last.endedAt === undefined;
    },
  },
}).createMachine({
  id: "conversation",
  initial: "idle",
  context: { turns: [], interruptions: 0, replies: 0 },
  on: {
    STOP: { target: ".idle" },
    DEVICE_LOST: { target: ".micLost", actions: "rememberError" },
  },
  states: {
    idle: {
      on: { START: { target: "requestingMic", actions: "clearError" } },
    },
    requestingMic: {
      on: {
        MIC_GRANTED: "listening",
        MIC_DENIED: { target: "denied", actions: "rememberError" },
      },
    },
    denied: {
      on: { RETRY: { target: "requestingMic", actions: "clearError" } },
    },
    micLost: {
      on: { RETRY: { target: "requestingMic", actions: "clearError" } },
    },
    listening: {
      on: { SPEECH_START: { target: "userSpeaking", actions: "openTurn" } },
    },
    userSpeaking: {
      initial: "talking",
      states: {
        talking: { on: { SPEECH_END: { target: "paused", actions: "countPause" } } },
        paused: { on: { SPEECH_START: "talking" } },
      },
      on: {
        TURN_END: { target: "thinking", guard: "turnIsOpen", actions: "closeTurn" },
      },
    },
    thinking: {
      // The user started again before the reply began: drop the reply and
      // treat it as the same turn continuing.
      on: {
        SPEECH_START: {
          target: "userSpeaking",
          actions: assign(({ context }) => {
            const turns = context.turns.slice();
            const last = turns[turns.length - 1];
            if (last) turns[turns.length - 1] = { ...last, endedAt: undefined, pauses: last.pauses + 1 };
            return { turns };
          }),
        },
      },
      after: { thinking: { target: "assistantSpeaking", actions: "countReply" } },
    },
    assistantSpeaking: {
      on: {
        BARGE_IN: { target: "userSpeaking", actions: "openTurn" },
        REPLY_DONE: "listening",
      },
    },
  },
});

export type ConversationState =
  | "idle"
  | "requestingMic"
  | "denied"
  | "micLost"
  | "listening"
  | "userSpeaking"
  | "thinking"
  | "assistantSpeaking";

export const STATE_LABEL: Record<ConversationState, string> = {
  idle: "Off",
  requestingMic: "Asking for the microphone",
  denied: "Microphone blocked",
  micLost: "Microphone disconnected",
  listening: "Listening",
  userSpeaking: "You're talking",
  thinking: "Thinking",
  assistantSpeaking: "Assistant is talking",
};
