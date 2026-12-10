import type { Meta, StoryObj } from "@storybook/react-vite";
import { EventLog } from "./EventLog";

const meta = { component: EventLog, args: { entries: [] } } satisfies Meta<typeof EventLog>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Empty: Story = {};
export const Exchange: Story = {
  args: {
    entries: [
      { id: 1, kind: "speechStart", t: 1000 },
      { id: 2, kind: "speechEnd", t: 1700 },
      { id: 3, kind: "speechStart", t: 1950 },
      { id: 4, kind: "speechEnd", t: 2600 },
      { id: 5, kind: "turnEnd", t: 3300 },
      { id: 6, kind: "replyStart", t: 3910 },
      { id: 7, kind: "bargeIn", t: 4500 },
      { id: 8, kind: "replyCut", t: 4800, detail: "300 ms from your first word to silence" },
    ],
  },
};
