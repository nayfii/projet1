"use client";

import dynamic from "next/dynamic";
import type { PickerModel } from "@/modules/conversations/ui/model-picker";

/**
 * Scheduled tasks from the chat (CHAT_PARITY 17.2): the only part in the chat's first load. One regular
 * expression on the person's last message; when it holds a word of repetition, the detector and the
 * "Planifier" card load (`schedule-card.tsx`) and decide. Ordinary turns get nothing else.
 */
const MAY_REPEAT = /\b(?:chaque|tou(?:te)?s les|every|each|daily|weekly|hourly|quotidien|hebdomadaire|en semaine|du lundi|weekdays?|on \w+days)\b/i;

const ScheduleCard = dynamic(() => import("./schedule-card").then((m) => m.ScheduleCard), { ssr: false });

export type ScheduleOfferProps = {
  conversationId: string;
  /** The person's last message. */
  text: string;
  modelChoice: string;
  models: PickerModel[];
  onScheduled: (task: { id: string; name: string }) => void;
  /** A test's result was posted into the conversation (the page shows it). */
  onPosted: (messageId: string) => void;
};

export function ScheduleOffer(props: ScheduleOfferProps) {
  return MAY_REPEAT.test(props.text) ? <ScheduleCard {...props} /> : null;
}
