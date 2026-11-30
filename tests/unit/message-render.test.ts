import { createElement, type ComponentProps } from "react";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
import fr from "../../messages/fr.json";
import { renderAll } from "../helpers/render";
import { TooltipProvider } from "@/components/ui/tooltip";
import { MessageItem } from "@/modules/conversations/ui/message-item";
import type { TimelineMessage } from "@/modules/conversations/types";
import * as blocks from "@/modules/exports/blocks";

// The export check, counted (the real function underneath).
vi.mock("@/modules/exports/blocks", async (original) => {
  const real = await original<typeof import("@/modules/exports/blocks")>();
  return { ...real, hasTable: vi.fn(real.hasTable) };
});

/**
 * Drawing a conversation (Mission 28 pass 4, docs/PERFORMANCE_BASELINE.md §7.21): an answer's Markdown is read once, by
 * the answer itself. Whether it holds a table to export as CSV or Excel is asked only when its "Exporter" menu is opened
 * (the menu's items are drawn then), never for every answer each time the timeline is drawn — that second full reading
 * cost ≈ 1.2 ms per answer on our server and as much again in the browser. The menu's answer is `hasTable` itself
 * (tests/unit/step7.test.ts, interactive-blocks.test.ts), so it cannot differ from what the export route finds.
 */

const intl = { locale: "fr", messages: fr, timeZone: "Europe/Paris" } as ComponentProps<typeof NextIntlClientProvider>;

const answer = (content: string): TimelineMessage =>
  ({
    id: "00000000-0000-4000-8000-000000000001",
    seq: 2,
    role: "assistant",
    content,
    status: "complete",
    errorCode: null,
    createdAt: "2026-11-30T10:00:00.000Z",
    author: null,
    model: { id: "gpt-test", provider: "openai", label: "ChatGPT" },
    routing: null,
    omittedMessages: 0,
    attachments: [],
    sources: [],
    maskedContent: null,
    hideCounts: null,
    hideSpans: [],
    contextLimited: false,
    suggestedColleagues: [],
    webSources: [],
    confrontation: null,
  }) as TimelineMessage;

const draw = (message: TimelineMessage) =>
  renderAll(
    createElement(
      NextIntlClientProvider,
      intl,
      createElement(
        TooltipProvider,
        null,
        createElement(MessageItem, {
          message,
          isLastAnswer: false,
          busy: false,
          models: [],
          onRegenerate: () => undefined,
          memoryTargets: [],
          conversationId: "00000000-0000-4000-8000-000000000002",
          meId: "00000000-0000-4000-8000-000000000003",
        }),
      ),
    ),
  );

describe("an answer drawn in the timeline", () => {
  beforeEach(() => vi.mocked(blocks.hasTable).mockClear());

  it("is read once: its table check waits for the export menu", async () => {
    const withTable = "## Budget\n\n| Poste | Montant |\n|---|---|\n| Licence | 70 € |\n\nEn résumé.";
    const html = await draw(answer(withTable));
    expect(html).toContain("<table>");
    expect(html).toContain('aria-label="Exporter"');
    // The menu is closed: no format drawn, the answer not read a second time.
    expect(html).not.toContain("Excel");
    expect(blocks.hasTable).not.toHaveBeenCalled();
  });

  it("asks nothing either for an answer without a table, or one still being written", async () => {
    await draw(answer("Une réponse sans tableau."));
    await draw({ ...answer("| a | b |\n|---|---|\n| 1 | 2 |"), status: "streaming" });
    expect(blocks.hasTable).not.toHaveBeenCalled();
  });
});
