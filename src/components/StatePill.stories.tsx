import type { Meta, StoryObj } from "@storybook/react-vite";
import { StatePill } from "./StatePill";

const meta = { component: StatePill, args: { state: "listening" } } satisfies Meta<typeof StatePill>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Listening: Story = {};
export const UserTalking: Story = { args: { state: "userSpeaking" } };
export const UserPaused: Story = { args: { state: "userSpeaking", paused: true } };
export const Thinking: Story = { args: { state: "thinking" } };
export const AssistantTalking: Story = { args: { state: "assistantSpeaking" } };
export const Blocked: Story = { args: { state: "denied" } };
