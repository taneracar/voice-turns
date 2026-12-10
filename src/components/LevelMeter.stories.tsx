import type { Meta, StoryObj } from "@storybook/react-vite";
import type { MeterFrame } from "../useVoiceTurns";
import { LevelMeter } from "./LevelMeter";

// Synthetic traces, drawn by the real component.
function trace(segs: [db: number, frames: number, bargeIn?: boolean][]): () => MeterFrame[] {
  const out: MeterFrame[] = [];
  for (const [db, n, bargeIn] of segs) {
    for (let i = 0; i < n; i++) {
      const wobble = db > -40 ? 3 * Math.sin(i / 3) : Math.sin(i * 7) * 0.8;
      out.push({ db: db + wobble, floorDb: -60, startDb: bargeIn ? -42 : -48, stopDb: -54 });
    }
  }
  return () => out;
}

const meta = { component: LevelMeter, args: { label: "Microphone level trace", frames: (): MeterFrame[] => [] } } satisfies Meta<typeof LevelMeter>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Empty: Story = {};
export const OneTurnWithPause: Story = {
  args: { frames: trace([[-60, 50], [-24, 30], [-60, 18], [-24, 32], [-60, 120]]) },
};
export const BargeIn: Story = {
  args: { frames: trace([[-60, 60], [-60, 60, true], [-18, 40], [-60, 90]]) },
};
