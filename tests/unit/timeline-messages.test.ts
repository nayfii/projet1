import { describe, expect, it } from "vitest";
import type { TimelineMessage } from "@/modules/conversations/types";
import { mergeMessages, pendingUserMessage, shownOf } from "@/modules/conversations/ui/timeline-messages";

const message = (id: string, seq: number, over: Partial<TimelineMessage> = {}): TimelineMessage => ({ ...pendingUserMessage(id, { id: "colleague", name: "Olivier" }), id, seq, ...over });

describe("what a browser already shows of a conversation, to find what it missed", () => {
  it("is its last saved message, whatever the order, and the answers it saw being written", () => {
    const list = [message("b", 7), message("a", 3), message("answer", 8, { role: "assistant", status: "streaming" })];
    expect(shownOf(list, null)).toEqual({ lastSeq: 8, unfinished: ["answer"] });
  });

  it("leaves the message being sent and the answer streaming here to the stream", () => {
    const list = [message("a", 3), pendingUserMessage("en cours", { id: "me", name: null }), message("live", 5, { role: "assistant", status: "streaming" })];
    expect(shownOf(list, "live")).toEqual({ lastSeq: 3, unfinished: [] });
  });

  it("starts from the beginning when nothing is shown", () => {
    expect(shownOf([], null)).toEqual({ lastSeq: 0, unfinished: [] });
  });
});

describe("messages read again", () => {
  it("adds what was missed once, in order, even announced twice", () => {
    const missed = message("missed", 4);
    const once = mergeMessages([message("a", 3), message("c", 5)], ["missed"], [missed], null, "me");
    expect(mergeMessages(once, ["missed"], [missed], null, "me").map((m) => m.id)).toEqual(["a", "missed", "c"]);
  });

  it("does not add the person's own message while it is still being sent here", () => {
    const list = [message("a", 3), pendingUserMessage("en cours", { id: "me", name: null })];
    const saved = message("mine", 4, { author: { id: "me", name: null } });
    expect(mergeMessages(list, ["mine"], [saved], null, "me").map((m) => m.id)).toEqual(["a", "pending-user"]);
  });
});
