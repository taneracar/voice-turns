import { useActorRef, useSelector } from "@xstate/react";
import { useCallback, useEffect, useRef, useState } from "react";
import { MicError, openBrowserMic, type MicSession, type OpenMic, type ReplyPlayback } from "./audio/mic";
import { createTurnDetector, type DetectorConfig, type DetectorSnapshot, type TurnEvent } from "./audio/turnDetector";
import { conversationMachine, type ConversationState } from "./machine/conversation";

export const REPLY_MS = 2600;
const HISTORY = 250; // frames kept for the meter (5 s at 20 ms)

export interface LogEntry {
  id: number;
  t: number;
  kind: TurnEvent["type"] | "replyStart" | "replyEnd" | "replyCut";
  detail?: string;
}

export interface MeterFrame {
  db: number;
  floorDb: number;
  startDb: number;
  stopDb: number;
}

export interface VoiceTurnsOptions {
  openMic?: OpenMic;
  config?: Partial<DetectorConfig>;
  replyMs?: number;
}

export function useVoiceTurns({ openMic = openBrowserMic, config, replyMs = REPLY_MS }: VoiceTurnsOptions = {}) {
  const actor = useActorRef(conversationMachine);
  const state = useSelector(actor, (s) => (typeof s.value === "string" ? s.value : Object.keys(s.value)[0]) as ConversationState);
  const paused = useSelector(actor, (s) => s.matches({ userSpeaking: "paused" }));
  const context = useSelector(actor, (s) => s.context);

  const detectorRef = useRef(createTurnDetector(config));
  const sessionRef = useRef<MicSession | null>(null);
  const replyRef = useRef<{ id: number; playback: ReplyPlayback } | null>(null);
  const history = useRef<MeterFrame[]>([]);
  const logId = useRef(0);
  const replySeq = useRef(0);
  const [log, setLog] = useState<LogEntry[]>([]);
  const [snapshot, setSnapshot] = useState<DetectorSnapshot>(() => detectorRef.current.snapshot());
  const [deviceLabel, setDeviceLabel] = useState<string>();
  const [bargeInMs, setBargeInMs] = useState<number[]>([]);

  const addLog = useCallback((kind: LogEntry["kind"], t: number, detail?: string) => {
    const entry = { id: ++logId.current, kind, t, detail };
    setLog((l) => [...l.slice(-49), entry]);
  }, []);

  const onFrame = useCallback(
    ({ db, t }: { db: number; t: number }) => {
      const det = detectorRef.current;
      const events = det.push(db, t);
      const snap = det.snapshot();
      const h = history.current;
      h.push({ db, floorDb: snap.floorDb, startDb: snap.startThresholdDb, stopDb: snap.stopThresholdDb });
      if (h.length > HISTORY) h.splice(0, h.length - HISTORY);
      for (const ev of events) {
        addLog(ev.type, ev.t);
        if (ev.type === "bargeIn") {
          const reply = replyRef.current;
          replyRef.current = null;
          if (reply) {
            const silentAt = reply.playback.cut();
            const ms = Math.round(silentAt - ev.t);
            setBargeInMs((b) => [...b, ms]);
            addLog("replyCut", silentAt, `${ms} ms from your first word to silence`);
          }
        }
        actor.send(
          ev.type === "speechStart"
            ? { type: "SPEECH_START", t: ev.t }
            : ev.type === "speechEnd"
              ? { type: "SPEECH_END", t: ev.t }
              : ev.type === "turnEnd"
                ? { type: "TURN_END", t: ev.t }
                : { type: "BARGE_IN", t: ev.t },
        );
      }
      // The meter reads `history` itself; React only re-renders for state that
      // changes at human speed.
      setSnapshot((prev) =>
        prev.speaking === snap.speaking && prev.inTurn === snap.inTurn && Math.abs(prev.floorDb - snap.floorDb) < 1 ? prev : snap,
      );
    },
    [actor, addLog],
  );

  // Start/stop the stand-in reply as the machine enters and leaves assistantSpeaking.
  useEffect(() => {
    const det = detectorRef.current;
    const session = sessionRef.current;
    if (state === "assistantSpeaking" && session && !replyRef.current) {
      det.setMode("assistantSpeaking");
      const id = ++replySeq.current;
      const playback = session.playReply(replyMs);
      replyRef.current = { id, playback };
      addLog("replyStart", session.now());
      void playback.done.then(() => {
        if (replyRef.current?.id !== id) return; // cut by a barge-in
        replyRef.current = null;
        det.setMode("listening");
        addLog("replyEnd", sessionRef.current?.now() ?? 0);
        actor.send({ type: "REPLY_DONE" });
      });
    } else if (state !== "assistantSpeaking") {
      det.setMode("listening");
      if (replyRef.current) {
        replyRef.current.playback.cut();
        replyRef.current = null;
      }
    }
  }, [state, actor, addLog, replyMs]);

  const stopMic = useCallback(() => {
    sessionRef.current?.stop();
    sessionRef.current = null;
    replyRef.current = null;
    detectorRef.current.reset();
    history.current = [];
  }, []);

  const start = useCallback(
    async (deviceId?: string) => {
      stopMic();
      actor.send(actor.getSnapshot().matches("idle") ? { type: "START" } : { type: "RETRY" });
      try {
        const session = await openMic(
          {
            onFrame,
            onEnded: () => {
              stopMic();
              actor.send({ type: "DEVICE_LOST" });
            },
          },
          { deviceId, frameMs: detectorRef.current.config.frameMs },
        );
        if (actor.getSnapshot().matches("idle")) {
          // Stopped while the permission prompt was open.
          session.stop();
          return;
        }
        sessionRef.current = session;
        setDeviceLabel(session.deviceLabel);
        actor.send({ type: "MIC_GRANTED" });
      } catch (err) {
        const reason = err instanceof MicError || err instanceof Error ? err.message : "Could not start the microphone.";
        actor.send({ type: "MIC_DENIED", reason });
      }
    },
    [actor, onFrame, openMic, stopMic],
  );

  const stop = useCallback(() => {
    stopMic();
    actor.send({ type: "STOP" });
  }, [actor, stopMic]);

  useEffect(() => stopMic, [stopMic]);

  return { state, paused, context, log, snapshot, deviceLabel, bargeInMs, history, start, stop };
}
