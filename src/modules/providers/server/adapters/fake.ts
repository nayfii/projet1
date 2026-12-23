import "server-only";
import { createHash } from "node:crypto";
import type { ChatEvent, ChatMessage, ChatProvider, ChatRequest, ProviderErrorCode, ProviderId } from "../../types";
import { estimateTokens } from "../../tokens";
import { artifactKey, artifactsIn, serializeArtifact } from "@/modules/artifacts/parse";
import { scheduleConfig } from "@/modules/workflows/chat-task";
import { scheduleIntent } from "@/modules/workflows/schedule-intent";

/** First line of the workspace's per-turn context (`conversations/system-prompt.ts` TURN_CONTEXT_TITLE). */
const TURN_CONTEXT = "[Context for this message, added by the workspace";

/**
 * SIMULATED provider for automated tests (AI_FAKE_PROVIDER=true). It never calls a real API.
 * Its answers start with "[TEST]" so a simulated answer can never be mistaken for a real one.
 * Writing "[[fail:<code>]]" in a message simulates that provider error (e.g. [[fail:rate_limited]]);
 * "[[fail:<code>@<provider>]]" fails only with that provider (e.g. [[fail:unavailable@google]]); several can be written.
 * "[[fail-mid:<code>]]" (or "[[fail-mid:<code>@<provider>]]") writes the start of the answer, then fails with that error:
 * a provider cut off mid-answer, after the first words (no stand-in model can take over then).
 * "[[slow]]" writes the answer slowly (about 3 seconds), to test what happens mid-answer.
 * "[[files]]" lists the attached files the model received in the whole conversation (scenario A: files survive a switch).
 * Connected apps (Mission 18): when tools are offered, "[[plugin]]" calls our tool with the first app listed
 * for this message, "[[plugin:<capability> {json}]]" with that capability and input; the answer quotes what
 * came back (as received: placeholders, data tags), like a real model reading a tool result.
 * Like a real model it stops at `maxOutputTokens` (finish reason "length"), and it simulates a provider's
 * prompt cache (`simulatedCache`) so the cached tokens recorded can be tested: they are NOT a real provider's.
 */
export function createFakeProvider(id: ProviderId): ChatProvider {
  return {
    id,
    isConfigured: () => true,
    async *stream(request: ChatRequest, signal: AbortSignal): AsyncIterable<ChatEvent> {
      const last = request.messages.at(-1);
      // The workspace's per-turn context comes before the person's words in their message (R7): it is read
      // like the system prompt (passages, colleagues), and left out of "the last message".
      const turnContext = last?.content.flatMap((p) => (p.type === "text" && p.text.startsWith(TURN_CONTEXT) ? [p.text] : [])).join("\n") ?? "";
      const text = last?.content.filter((p) => !(p.type === "text" && p.text.startsWith(TURN_CONTEXT))).map((p) => (p.type === "text" ? p.text : "[image]")).join(" ") ?? "";
      const prompt = turnContext ? `${request.system}\n\n${turnContext}` : request.system;
      // Several may be written ("[[fail:unavailable@anthropic]] [[fail:unavailable@openai]]"): each fails its provider.
      const failure = [...text.matchAll(/\[\[fail:([a-z_]+)(?:@([a-z]+))?\]\]/g)].find((m) => !m[2] || m[2] === id)?.[1] ?? null;
      if (failure) {
        yield { type: "error", error: { code: failure as ProviderErrorCode, retryable: failure === "rate_limited" } };
        return;
      }
      // Learning (Cendr Consciousness): simple rules stand in for a real model's reading of the exchange.
      if (request.system.startsWith("Task: learn client facts.")) {
        yield* simulated(JSON.stringify(simulatedFacts(text)));
        return;
      }
      // Conscience (the memory you talk to): simple rules stand in for a real model.
      if (request.system.startsWith("Task: look after the company's memory.")) {
        yield* simulated(JSON.stringify(simulatedConscience(request.system, text)));
        return;
      }
      // Workflow steps and the workflow copilot: simple rules stand in for a real model.
      if (request.system.startsWith("Task: tidy a memory.")) {
        yield* simulated(JSON.stringify(simulatedCare(request.system, text)));
        return;
      }
      if (request.system.startsWith("Task: workflow ")) {
        yield* simulated(simulatedWorkflowStep(request.system, text));
        return;
      }
      if (request.system.startsWith("Task: edit a workflow.")) {
        yield* simulated(JSON.stringify(simulatedCopilot(text)));
        return;
      }
      // Knowledge import: a few sentences of each item stand in for a real model's selection.
      if (request.system.startsWith("Task: select knowledge from imported conversations.")) {
        yield* simulated(JSON.stringify({ items: simulatedImport(text) }));
        return;
      }
      // The summary of a conversation's earlier part (Mission 10): the start of each message, in order.
      if (request.system.startsWith("Task: summarise a conversation.")) {
        const lines = text.replace(/<data\b[^>]*>\n?|\n?<\/data>/g, "").split("\n").filter((l) => /^(Person|Assistant|Earlier summary)\b/.test(l));
        yield* simulated(`[TEST] Résumé : ${lines.map((l) => l.replace(/^[^:]+:\s*/, "").split(/\s+/).slice(0, 8).join(" ")).join(" / ").slice(0, 1500)}`);
        return;
      }
      // Memory tasks expect JSON.
      if (request.system.startsWith("Task: extract memory entries.")) {
        yield* simulated(JSON.stringify([{ title: "[TEST] Point clé", content: `[TEST] ${text.slice(0, 160)}` }]));
        return;
      }
      // Cendr Meeting's report: simple rules read the (masked) transcript the way a model would.
      if (request.system.startsWith("Task: write meeting minutes.")) {
        yield* simulated(JSON.stringify(simulatedMinutes(text)));
        return;
      }
      // Cendr Meeting, step B: follow-up e-mail, next meeting's brief, comparison — read from the (masked) minutes.
      if (request.system.startsWith("Task: write a meeting follow-up e-mail.")) {
        yield* simulated(JSON.stringify(simulatedFollowUp(text)));
        return;
      }
      if (request.system.startsWith("Task: prepare the next meeting.")) {
        yield* simulated(JSON.stringify(simulatedNextBrief(text)));
        return;
      }
      if (request.system.startsWith("Task: compare meetings.")) {
        yield* simulated(JSON.stringify(simulatedComparison(text)));
        return;
      }
      if (request.system.startsWith("Task: write a handover file.")) {
        yield* simulated(
          JSON.stringify({
            summary: "[TEST] Résumé du travail réalisé.",
            decisions: "- [TEST] Décision prise pendant la conversation.",
            documents: "- [TEST] Documents utiles.",
            tasks: "- [TEST] Tâche restante.",
            next_actions: "- [TEST] Prochaine action.",
          }),
        );
        return;
      }
      if (request.system.startsWith("Task: turn a conversation into a reusable tool.")) {
        yield* simulated(
          JSON.stringify({
            name: "[TEST] Synthèse client",
            description: "[TEST] Résume une situation client en trois points.",
            department: "sales",
            input_fields: [
              { label: "Client", type: "client", required: true },
              { label: "Notes de réunion", type: "textarea", required: true },
            ],
            instructions: "[TEST] Résume les notes de réunion pour le client choisi, en trois points, puis propose une prochaine étape.",
            output_format: "document",
            memory_scope: "company_and_client",
          }),
        );
        return;
      }
      if (request.system.startsWith("Task: critique answers.")) {
        const reviewed = [...text.matchAll(/^Answer from (.+?):$/gm)].map((m) => m[1]);
        yield* simulated(`[TEST] Critique of ${reviewed.join(" and ")}: one claim needs checking; the reasoning is otherwise sound.`);
        return;
      }
      if (request.system.startsWith("Task: synthesise a confrontation.")) {
        const answered = [...text.matchAll(/^Answer from (.+?):$/gm)].map((m) => m[1]);
        const question = /^Question:\n([\s\S]*?)\n\n---/m.exec(text)?.[1] ?? "";
        yield* simulated(
          JSON.stringify({
            agreements: [`[TEST] ${answered.join(", ")} agree on the main point.`],
            divergences: ["[TEST] They differ on the level of detail."],
            errors: ["[TEST] One answer gives a figure without a source."],
            to_verify: ["[TEST] Check the figures before using them."],
            recommended: `[TEST] Recommended answer combining ${answered.length} answers to: «${question.slice(0, 200)}»`,
          }),
        );
        return;
      }
      // Deep research (CHAT_PARITY 17.4): a plan from the question as received, notes for one step (one web search and two
      // pages — one shared by every step, so merging can be tested), each kept with its placeholders. "[[slow]]" in a step
      // makes its search last about 6 seconds (Stop during a research).
      if (request.system.startsWith("Task: plan a web research.")) {
        const question = text.replace(/^Question:\n/, "").replace(/\s+/g, " ").trim();
        yield* simulated(
          JSON.stringify({
            title: `[TEST] Recherche : ${question.slice(0, 60)}`,
            steps: [`[TEST] Contexte : ${question.slice(0, 200)}`, "[TEST] Chiffres récents du marché", "[TEST] Avis et retours d'expérience"],
          }),
        );
        return;
      }
      if (request.system.startsWith("Task: search the web for one research step.")) {
        const step = /\nThis step:\n([\s\S]*)$/.exec(text)?.[1]?.trim() ?? "";
        if (step.includes("[[slow]]")) {
          for (let i = 0; i < 60 && !signal.aborted; i++) await new Promise((resolve) => setTimeout(resolve, 100));
          if (signal.aborted) return;
        }
        if (request.webSearch) {
          yield { type: "web_search" };
          yield { type: "web_source", url: "https://example.com/research/common", title: "[TEST] Page commune" };
          yield { type: "web_source", url: `https://www.example.com/research/${createHash("sha256").update(step).digest("hex").slice(0, 8)}/`, title: `[TEST] Page : ${step.slice(0, 40)}` };
        }
        yield* simulated(`- [TEST] Notes pour « ${step} » (example.com).`);
        return;
      }
      if (request.system.startsWith("Task: title a conversation.")) {
        // Like a real model on the same subject: an existing title is kept; otherwise the first words.
        const current = /^Current title: (.+)$/m.exec(text)?.[1] ?? "(none)";
        const latest = text.trim().split("\n").at(-1)?.replace(/^\d+\.\s*/, "") ?? "";
        yield* simulated(current !== "(none)" ? current : `[TEST] ${latest.split(/\s+/).slice(0, 10).join(" ")}`);
        return;
      }
      if (request.system.startsWith("Task: generalise a client note.")) {
        yield* simulated(JSON.stringify({ general: true, title: "[TEST] Enseignement général", content: "[TEST] Les clients de ce secteur préfèrent des points courts et réguliers." }));
        return;
      }
      const userTurns = request.messages.filter((m) => m.role === "user").length;
      // Memory passages are numbered "[S1] …" in the system prompt: cite the first one, like a real model would.
      const passages = [...prompt.matchAll(/^\[S(\d+)\] /gm)].length;
      const images = request.messages.flatMap((m) => m.content).filter((p) => p.type === "image").length;
      // "[[files]]": every attached file whose text reached the model, from any message of the conversation.
      const files = [
        ...new Set(request.messages.flatMap((m) => m.content.flatMap((p) => (p.type === "text" ? [...p.text.matchAll(/<data source="attachment" name="([^"]*)">/g)].map((f) => f[1]) : [])))),
      ];
      // "[[fail-mid:<code>]]": the provider stops with that error once the start of the answer is written.
      const failMid = [...text.matchAll(/\[\[fail-mid:([a-z_]+)(?:@([a-z]+))?\]\]/g)].find((m) => !m[2] || m[2] === id)?.[1] ?? null;
      // Deep research's report (CHAT_PARITY 17.4): written from the steps' notes, citing the pages and the memory as told.
      if (text.includes("[Deep research: write the report]")) {
        const steps = [...text.matchAll(/^Step \d+: (.+)$/gm)].map((m) => m[1]);
        const pages = [...text.matchAll(/^\[W(\d+)\] /gm)].length;
        const notes = [...text.matchAll(/^- \[TEST\] Notes pour « (.+) » \(example\.com\)\.$/gm)].map((m) => m[1]);
        yield* simulated(
          [
            "## Synthèse",
            "",
            `[TEST] Rapport simulé de **${request.apiModelId}** à partir de ${steps.length} recherches${pages ? " [W1]" : ""}.`,
            ...(passages > 0 ? ["", "[TEST] D'après la mémoire de l'entreprise [S1]."] : []),
            "",
            "## Recherches",
            "",
            ...steps.map((step, i) => `- ${step}${pages > 1 ? ` [W${Math.min(pages, i + 2)}]` : ""}`),
            "",
            `[TEST] Notes reçues : ${notes.length}.`,
            "",
            "## Limites",
            "",
            "[TEST] Rapport simulé (mode test) : rien n'a été vérifié.",
          ].join("\n"),
        );
        return;
      }
      // Who Can Help: suggest a listed colleague whose declared expertise appears in the question.
      const colleagues = prompt.split("## Colleagues who can help")[1] ?? "";
      const helper = [...colleagues.matchAll(/^- (.+?): (.+)$/gm)].find((m) =>
        m[2].split(",").some((skill) => skill.trim().length >= 4 && text.toLowerCase().includes(skill.trim().toLowerCase())),
      );
      // A tool's instructions are in the system prompt: say which tool, like a real model would follow it.
      const tool = /^## Tool: (.+)$/m.exec(request.system)?.[1];
      // Block results the person posted (a quiz's score: CHAT_PARITY 15.2), as the workspace gives them to any model (in
      // the people's messages only: this simulated model echoes the last message into its own answers).
      const results = request.messages.filter((m) => m.role === "user").flatMap((m) => m.content.flatMap((p) => (p.type === "text" ? [...p.text.matchAll(/^\[Result posted by the person in the workspace — (.+)\]$/gm)].map((r) => r[1]) : [])));
      // The chat edits the open artifact (CHAT_PARITY 16.2), with fixed changes a test can check: a selected passage comes
      // back alone in a passage block, followed by " [TEST] revu"; "[[change]]" writes the open artifact again, one line added.
      const openId = /^## Open in the workspace\n.*\(id `([^`]+)`\)/m.exec(turnContext)?.[1] ?? null;
      const selected = /\[Passage the person selected in the workspace, to change\]\n<data [^>]*>\n([\s\S]*?)\n<\/data>/.exec(text)?.[1] ?? null;
      const passage = selected !== null && turnContext.includes("`artifact-passage`") ? selected : null;
      const reopened = openId && text.includes("[[change]]") ? latestArtifact(request.messages, openId) : null;
      // Web search (test mode): "[[web]]" in the question makes the model search once and cite a page.
      const searched = Boolean(request.webSearch) && text.includes("[[web]]");
      if (searched) {
        yield { type: "web_search" };
        yield { type: "web_source", url: "https://example.com/actualite", title: "[TEST] Une actualité" };
      }
      // Connected apps: the capabilities listed for this message (`integrations/server/chat-tools.ts`), and
      // the calls the person's message asks the simulated model to make.
      const offered = [...(turnContext.split("## Connected apps")[1] ?? "").matchAll(/^- ([a-z_]+\.[a-z_]+) · /gm)].map((m) => m[1]);
      const appResults: string[] = [];
      // Like the SDK's loop: each round of tool calls is one step, charged for everything it was sent; after each one
      // the caller may stop the answer there (`stopAfter`: a run's budget, Mission 23) — no answer step then.
      const baseInput =
        estimateTokens(request.system) + request.messages.reduce((sum, m) => sum + estimateTokens(m.content.map((p) => (p.type === "text" ? p.text : "")).join("")), 0);
      const stepped = { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0 };
      if (request.tools?.definitions.length) {
        const calls = [...text.matchAll(/\[\[plugin(?::([a-z_]+\.[a-z_]+))?(?:\s+(\{.*?\}))?\]\]/g)].slice(0, Math.max(0, request.tools.maxSteps - 1));
        for (const [i, m] of calls.entries()) {
          if (signal.aborted) return;
          const capability = m[1] ?? offered[0];
          if (!capability) break;
          let input: unknown = {};
          try {
            input = m[2] ? JSON.parse(m[2]) : {};
          } catch {
            input = {};
          }
          const call = { id: `fake-call-${i + 1}`, name: request.tools.definitions[0].name, input: { capability, input } };
          yield { type: "tool_call", id: call.id, name: call.name, input: call.input };
          appResults.push(await request.tools.run(call, signal));
          yield { type: "tool_result", id: call.id, name: call.name };
          const last = { inputTokens: baseInput + appResults.slice(0, -1).reduce((sum, r) => sum + estimateTokens(r), 0), outputTokens: 20, cachedInputTokens: 0 };
          stepped.inputTokens += last.inputTokens;
          stepped.outputTokens += last.outputTokens;
          if (request.tools.stopAfter?.({ total: { ...stepped }, last, steps: i + 1 })) {
            yield { type: "usage", usage: { ...stepped } };
            yield { type: "done", finishReason: "tool-calls" };
            return;
          }
        }
      }
      const answer = [
        `[TEST] Simulated answer from **${request.apiModelId}**.`,
        ...(searched ? ["", "[TEST] D'après une recherche sur internet (example.com)."] : []),
        ...(request.tools?.definitions.length ? [`- Apps offered: ${offered.join(", ") || "none"}`] : []),
        // What each app call returned, as the model read it (one line; fences flattened like the echo below).
        ...appResults.map((r, i) => `- App result ${i + 1} as received: «${r.slice(0, 700).replace(/`{3,}/g, "'''").replace(/\s*\n\s*/g, " ⏎ ")}»`),
        ...(appResults.length ? ["", `[TEST] D'après vos applis${appResults.some((r) => r.includes("[A1]")) ? " [A1]" : ""}.`] : []),
        "",
        `- Messages received: ${request.messages.length} (${userTurns} from people)`,
        `- Images received: ${images}`,
        ...(text.includes("[[files]]") ? [`- Files received: ${files.join(", ") || "none"}`] : []),
        `- Your last message had ${text.length} characters.`,
        // Shows exactly what the model received (with Hide, placeholders instead of sensitive values).
        // (Fences are flattened so an echoed block never opens a real one in the answer.)
        `- Last message as received: «${text.slice(0, 300).replace(/`{3,}/g, "'''")}»`,
        ...(tool ? [`- Tool instructions received: ${tool}`] : []),
        ...(results.length ? [`- Results received: ${results.join(" · ")}`] : []),
        ...(openId ? [`- Open artifact received: ${openId}`] : []),
        ...(passages > 0 ? [`- Knowledge passages received: ${passages}`, "", "Based on the company memory [S1]."] : []),
        // Ready-to-send content: "[[email]]" asks for an email, written in a copy block like a real model would.
        ...(text.includes("[[email]]") ? ["", "```copy-email", "Objet : [TEST] Lancement", "", "Bonjour,", "", "[TEST] Voici l'annonce du lancement.", "```"] : []),
        ...(helper ? ["", `You can ask ${helper[1]} about it.`] : []),
        // Artifacts: "[[invoice]]", "[[revise]]", "[[slides]]", "[[sheet]]" ask for a document, its new
        // version (same id), a presentation or a spreadsheet, written in blocks like a real model would.
        ...(text.includes("[[invoice]]") ? ["", ...sampleInvoice(false)] : []),
        // "[[proposal]]": an app's commercial proposal written as a document (real models are told to: system prompt).
        ...(text.includes("[[proposal]]") ? ["", ...sampleProposal(text)] : []),
        ...(text.includes("[[revise]]") ? ["", ...sampleInvoice(true)] : []),
        ...(text.includes("[[slides]]") ? ["", ...SAMPLE_SLIDES] : []),
        ...(text.includes("[[sheet]]") ? ["", ...SAMPLE_SHEET] : []),
        ...(passage !== null ? ["", "[TEST] Voici le passage modifié.", "", "````artifact-passage", `${passage} [TEST] revu`, "````"] : []),
        ...(reopened ? ["", "[TEST] Voici la nouvelle version.", "", serializeArtifact({ ...reopened, key: openId!, body: `${reopened.body}\n\n[TEST] Modifié à la demande.` })] : []),
        // "[[app]]": a small HTML app (an artifact run in its sandboxed frame), with what the frame must refuse.
        ...(text.includes("[[app]]") ? ["", ...SAMPLE_APP] : []),
        // Diagrams, formulas and code (CHAT_PARITY 15.1): "[[diagram]]" one flowchart, "[[diagrams]]" one of each kind
        // (sequence, mind map, org chart, Gantt), "[[diagram-invalid]]" one Mermaid refuses, "[[math]]" formulas next to
        // amounts in dollars, "[[code]]" code blocks naming their language.
        ...(text.includes("[[diagram]]") ? ["", ...SAMPLE_FLOWCHART] : []),
        ...(text.includes("[[diagrams]]") ? ["", ...SAMPLE_DIAGRAMS] : []),
        ...(text.includes("[[diagram-invalid]]") ? ["", "```mermaid", "flowchart TD", "  A[Début] --> --> ((", "```"] : []),
        ...(text.includes("[[math]]") ? ["", ...SAMPLE_MATH] : []),
        ...(text.includes("[[code]]") ? ["", ...SAMPLE_CODE] : []),
        // Quiz and flashcards (CHAT_PARITY 15.2, scenario C): built from the attached files' text, as a model would.
        ...(text.includes("[[quiz]]") ? ["", ...sampleQuiz(text)] : []),
        ...(text.includes("[[flashcards]]") ? ["", ...sampleFlashcards(text)] : []),
        // Forms, calculators, timelines and comparisons (CHAT_PARITY 15.3): "[[form]]", "[[calculator]]" (one result
        // divides by an input, one names something unknown), "[[timeline]]", "[[compare]]"; "[[blocks-invalid]]" one
        // malformed block of each kind, which stays code.
        ...(text.includes("[[form]]") ? ["", ...SAMPLE_FORM] : []),
        ...(text.includes("[[calculator]]") ? ["", ...SAMPLE_CALCULATOR] : []),
        ...(text.includes("[[timeline]]") ? ["", ...SAMPLE_TIMELINE] : []),
        ...(text.includes("[[compare]]") ? ["", ...SAMPLE_COMPARE] : []),
        ...(text.includes("[[blocks-invalid]]") ? ["", ...SAMPLE_INVALID_BLOCKS] : []),
        // Tools that ask for a table or a chart get sample ones, so exports and charts can be tested.
        ...(tool && /Present the result as a Markdown table/.test(request.system) ? ["", ...SAMPLE_TABLE] : []),
        ...(/```chart|language is `chart`/.test(request.system) ? ["", ...SAMPLE_CHART] : []),
        // Video agents: a small composition or edit plan the render worker can really make.
        ...(/language is `hyperframes`/.test(request.system) ? ["", ...sampleComposition(text)] : []),
        ...(/language is `editplan`/.test(request.system) ? ["", ...sampleEditPlan(text)] : []),
      ].join("\n");
      // Like a real model: the answer stops at the output limit it was given.
      const limitChars = Math.max(1, Math.floor(request.maxOutputTokens * 3.5));
      const cut = answer.length > limitChars;
      const written = cut ? answer.slice(0, limitChars) : answer;
      const words = written.split(/(?<=\s)/);
      for (const [i, word] of words.entries()) {
        if (signal.aborted) return;
        await new Promise((resolve) => setTimeout(resolve, text.includes("[[slow]]") ? 80 : 8));
        yield { type: "text", delta: word };
        // "[[fail-mid:<code>]]": cut off after the first sentence's words, like a provider dropping a stream.
        if (failMid && i === Math.min(7, words.length - 1)) {
          yield { type: "error", error: { code: failMid as ProviderErrorCode, retryable: failMid === "rate_limited" } };
          return;
        }
      }
      const input =
        estimateTokens(request.system) +
        request.messages.reduce((sum, m) => sum + estimateTokens(m.content.map((p) => (p.type === "text" ? p.text : "")).join("")), 0) +
        appResults.reduce((sum, r) => sum + estimateTokens(r), 0);
      // The answer's step, plus the tool steps before it (each charged for what it was sent, like a real provider).
      yield {
        type: "usage",
        usage: { inputTokens: stepped.inputTokens + input, outputTokens: stepped.outputTokens + estimateTokens(written), cachedInputTokens: Math.min(input, simulatedCache(id, request)) },
      };
      yield { type: "done", finishReason: cut ? "length" : "stop" };
    },
  };
}

/**
 * Test mode only: a meeting's report from its transcript's lines — sentences saying something was decided
 * are decisions, "Action:" (or "will …") lines are actions, questions are open questions. Placeholders
 * (Hide) are kept as they came, so a test sees what the model received and what was put back.
 */
function simulatedMinutes(text: string) {
  const lines = text
    .replace(/<data\b[^>]*>\n?|\n?<\/data>/g, "")
    .split("\n")
    .filter((l) => !/^(Meeting|Date):/.test(l))
    // Time, then the speaker ("Personne 1: ", "Olivier Durand: ", a placeholder; Mission 25) — a French
    // "Action : …" keeps its word (a space before the colon) — then a simulated transcript's "[TEST]".
    .map((l) =>
      l
        .replace(/^\[[\d:]+\]\s*/, "")
        .replace(/^(?:\[[A-Z]+_\d+\]|[^:\n[]{0,79}[^\s:[]):\s+/, "")
        .replace(/^\[TEST\]\s*(\((?:partie|part) \d+\)\s*)?/, "")
        .trim(),
    )
    .filter(Boolean);
  const decisions = lines.filter((l) => /d[ée]cid|decided|agreed|convenu/i.test(l));
  const actions = lines.filter((l) => /^action\s*:|\bwill\b|\bva\b|\benvoie\b|\bprépare\b|\bprepares?\b|\bsends?\b/i.test(l) && !decisions.includes(l));
  const questions = lines.filter((l) => l.endsWith("?"));
  return {
    summary: `[TEST] ${lines.slice(0, 2).join(" ").slice(0, 300) || "Réunion sans contenu."}`,
    decisions: decisions.slice(0, 10).map((d) => `[TEST] ${d}`),
    actions: actions.slice(0, 10).map((a) => ({ action: `[TEST] ${a.replace(/^action\s*:\s*/i, "")}`, owner: /^(?:[Aa]ction\s*:\s*)?(\[[A-Z]+_\d+\]|[A-ZÀ-Ý][\p{L}-]+)/u.exec(a)?.[1] ?? "?", due: /vendredi|friday|lundi|monday/i.exec(a)?.[0] ?? "?" })),
    questions: questions.slice(0, 10).map((q) => `[TEST] ${q}`),
  };
}

/**
 * Test mode only: one meeting's minutes as Cendr Meeting gives them (`meetings/intelligence.ts`
 * `minutesMaterial`), read back into their parts. Placeholders are kept as they came.
 */
function minutesParts(block: string) {
  const section = (name: string) => {
    const m = new RegExp(`^${name}:\\n((?:- .*\\n?)*)`, "m").exec(block);
    return (m?.[1] ?? "")
      .split("\n")
      .map((l) => l.replace(/^- /, "").trim())
      .filter((l) => l && l !== "none");
  };
  const actions = section("Actions");
  return {
    title: /^Meeting: (.*)$/m.exec(block)?.[1]?.trim() ?? "",
    summary: /^Summary: (.*)$/m.exec(block)?.[1]?.trim() ?? "",
    decisions: section("Decisions"),
    open: actions.filter((a) => !a.startsWith("[done]")).map((a) => a.replace(/^\[open\]\s*/, "")),
    done: actions.filter((a) => a.startsWith("[done]")).map((a) => a.replace(/^\[done\]\s*/, "")),
    questions: section("Open questions"),
  };
}
const unwrap = (text: string) => text.replace(/<data\b[^>]*>\n?|\n?<\/data>/g, "");

function simulatedFollowUp(text: string) {
  const m = minutesParts(unwrap(text));
  const list = (items: string[]) => items.map((i) => `- ${i}`).join("\n");
  return {
    subject: `[TEST] Suivi : ${m.title}`.slice(0, 120),
    body: [
      "[TEST] Bonjour à tous, merci pour cette réunion.",
      m.summary,
      m.decisions.length ? `Décisions :\n${list(m.decisions)}` : "",
      m.open.length || m.done.length ? `Actions :\n${list([...m.open, ...m.done])}` : "",
      m.questions.length ? `Questions ouvertes :\n${list(m.questions)}` : "",
      "Bonne journée.",
    ]
      .filter(Boolean)
      .join("\n\n"),
  };
}

function simulatedNextBrief(text: string) {
  const m = minutesParts(unwrap(text));
  return {
    summary: `[TEST] Où en est-on après « ${m.title} » : ${m.decisions.length} décision(s), ${m.open.length} action(s) encore à faire.`,
    actions: m.open.map((a) => ({ action: `[TEST] ${a.replace(/\s*\([^)]*\)\s*$/, "")}`, owner: /\(([^,)]+),/.exec(a)?.[1]?.trim() ?? "?", due: /,\s*([^)]+)\)\s*$/.exec(a)?.[1]?.trim() ?? "?" })),
    questions: m.questions.map((q) => `[TEST] ${q}`),
    follow_ups: m.decisions.map((d) => `[TEST] Vérifier : ${d}`),
    agenda: ["[TEST] Point sur les actions", "[TEST] Questions ouvertes", "[TEST] Prochaines étapes"],
  };
}

function simulatedComparison(text: string) {
  const blocks = unwrap(text)
    .split(/^## Meeting \d+\n/m)
    .filter((b) => b.trim())
    .map(minutesParts);
  const first = blocks[0] ?? minutesParts("");
  const last = blocks.at(-1) ?? first;
  const notIn = (items: string[], other: string[]) => items.filter((i) => !other.includes(i));
  return {
    summary: `[TEST] ${blocks.length} réunions comparées, de « ${first.title} » à « ${last.title} ».`,
    decisions: { added: notIn(last.decisions, first.decisions), changed: [], dropped: notIn(first.decisions, last.decisions) },
    actions: { done: blocks.flatMap((b) => b.done), open: last.open, added: notIn(last.open, first.open) },
    questions: { resolved: notIn(first.questions, last.questions), open: last.questions, added: notIn(last.questions, first.questions) },
  };
}

/**
 * Test mode only: a provider's short-lived prompt cache, imitated. Anthropic keeps a prefix only where it was
 * marked (`cacheSystem`, `cacheMark`); OpenAI and Gemini keep any prefix by themselves (here: at message
 * boundaries). From 1,024 tokens, for 5 minutes, per provider. Returns the tokens read from it for this request.
 */
const CACHE = new Map<string, number>();
const CACHE_MS = 5 * 60_000;
const CACHE_MIN_TOKENS = 1024;
function simulatedCache(provider: ProviderId, request: ChatRequest): number {
  const now = Date.now();
  const explicit = provider === "anthropic";
  const boundaries: { chars: number; hash: string; marked: boolean }[] = [];
  const hash = createHash("sha256");
  hash.update(`${provider}\u0000${request.apiModelId}\u0000${request.system}`);
  let chars = request.system.length;
  boundaries.push({ chars, hash: hash.copy().digest("hex"), marked: Boolean(request.cacheSystem) });
  request.messages.forEach((m: ChatMessage) => {
    const body = m.content.map((p) => (p.type === "text" ? p.text : `[image ${p.data.length}]`)).join("\u0003");
    hash.update(`\u0001${m.role}\u0002${body}`);
    chars += body.length;
    boundaries.push({ chars, hash: hash.copy().digest("hex"), marked: Boolean(m.cacheMark) });
  });
  let hit = 0;
  for (const b of boundaries) {
    const at = CACHE.get(b.hash);
    if (at !== undefined && now - at < CACHE_MS && Math.ceil(b.chars / 3.5) >= CACHE_MIN_TOKENS) hit = Math.ceil(b.chars / 3.5);
  }
  for (const b of boundaries) if ((!explicit || b.marked) && Math.ceil(b.chars / 3.5) >= CACHE_MIN_TOKENS) CACHE.set(b.hash, now);
  if (CACHE.size > 2000) for (const [key, at] of CACHE) if (now - at >= CACHE_MS || CACHE.size > 2000) CACHE.delete(key);
  return hit;
}

const MONTHS: Record<string, string> = {
  janvier: "01", fevrier: "02", mars: "03", avril: "04", mai: "05", juin: "06", juillet: "07", aout: "08", septembre: "09", octobre: "10", novembre: "11", decembre: "12",
  january: "01", february: "02", march: "03", april: "04", may: "05", june: "06", july: "07", august: "08", september: "09", october: "10", november: "11", december: "12",
};

/**
 * Test mode only: reads the person's message of the exchange ("User: …") with a few patterns, like a
 * real model would extract facts. Budget, launch date, contact and decision; "[[claim]]" adds a claim
 * only the assistant made; "[[private]]" a personal fact.
 */
function simulatedFacts(delimited: string) {
  // A real model reads through the data delimiters (`providers/untrusted.ts`), like the workflow steps below.
  const exchange = delimited.replace(/<data\b[^>]*>\n?|\n?<\/data>/g, "").trimStart();
  const user = (/^User: ([\s\S]*?)(?:\n\nAssistant: |$)/.exec(exchange)?.[1] ?? "").trim();
  // Placeholders (Hide) carry digits ("[CLIENT_1]"): set aside so they are not read as amounts.
  const folded = user
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\[(?:CLIENT|PROJECT|FILE|TERM)_\d+\]/g, "X");
  const facts: Record<string, unknown>[] = [];
  const budget = /budget[^0-9\n]{0,40}?(\d[\d\s.,]*\d|\d)\s*(k)?\s*(€|euros?|eur)/i.exec(folded);
  if (budget) {
    const amount = Number(budget[1].replace(/[\s.]/g, "").replace(",", ".")) * (budget[2] ? 1000 : 1);
    facts.push({ kind: "fact", key: "budget", title: "[TEST] Budget", content: `[TEST] Le budget est de ${budget[1].trim()}${budget[2] ?? ""} €.`, stated_by: "user", about: "client", confidence: 0.95, attributes: { amount, currency: "EUR" } });
  }
  const launch = /(?:lancement|launch)[^0-9\n]{0,40}?(\d{1,2})\s+([a-z]+)\s+(\d{4})/i.exec(folded);
  if (launch && MONTHS[launch[2].toLowerCase()]) {
    const date = `${launch[3]}-${MONTHS[launch[2].toLowerCase()]}-${launch[1].padStart(2, "0")}`;
    facts.push({ kind: "commitment", key: "launch_date", title: "[TEST] Date de lancement", content: `[TEST] Lancement prévu le ${launch[1]} ${launch[2]} ${launch[3]}.`, stated_by: "user", about: "client", confidence: 0.9, attributes: { date }, effective_date: date });
  }
  const contact = /[Cc]ontact\s*(?:principal)?\s*:?\s*([A-Z][a-zA-Z-]+\s+[A-Z][a-zA-Z-]+|\[PERSON_\d+\])\s*,\s*([^.\n]{2,60})/.exec(user.normalize("NFC"));
  if (contact) {
    facts.push({ kind: "contact", key: `contact:${contact[1]}`, title: `[TEST] Contact : ${contact[1]}`, content: `[TEST] ${contact[1]} est ${contact[2].trim()}.`, stated_by: "user", about: "client", confidence: 0.9, attributes: { person: contact[1], role: contact[2].trim() } });
  }
  const decision = /(?:nous avons decide|on a decide|decision\s*:|we decided)\s*(?:de\s+|to\s+)?([^.\n]{3,120})/i.exec(folded);
  if (decision) {
    const what = decision[1].trim();
    facts.push({ kind: "decision", key: `decision:${what.split(/\s+/).slice(0, 3).join("_")}`, title: "[TEST] Décision", content: `[TEST] Décision : ${what}.`, stated_by: "user", about: "client", confidence: 0.9, attributes: {} });
  }
  const preference = /(?:ils|elles|le client|they)\s+(?:preferent|prefere|prefer|prefers)\s+([^.\n]{3,100})/i.exec(folded);
  if (preference) {
    const what = preference[1].trim();
    facts.push({ kind: "preference", key: `preference:${what.split(/\s+/).slice(0, 3).join("_")}`, title: "[TEST] Préférence", content: `[TEST] Le client préfère ${what}.`, stated_by: "user", about: "client", confidence: 0.85, attributes: {} });
  }
  if (user.includes("[[claim]]")) {
    facts.push({ kind: "fact", key: "market_share", title: "[TEST] Part de marché", content: "[TEST] Le client détient 40 % de son marché.", stated_by: "assistant", about: "client", confidence: 0.7, attributes: {} });
  }
  if (user.includes("[[private]]")) {
    facts.push({ kind: "preference", key: "personal_leave", title: "[TEST] Congé", content: "[TEST] La personne est en congé la semaine prochaine.", stated_by: "user", about: "person", confidence: 0.9, attributes: {} });
  }
  return facts;
}

/**
 * Test mode only: Conscience's answer. "Retiens que…" files the person's own words (in the memory they name, the
 * company's for "nous / nos", their notes for "je"), "Oublie…" points at the passages that share a word, anything
 * else is answered with the first passages. `[[invent]]` adds a fact nobody said, `[[steal]]` a memory not given.
 */
function simulatedConscience(system: string, user: string) {
  const message = (user.split("The person's message:").at(-1) ?? "").trim();
  const fold = (s: string) => s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const m = fold(message);
  const passages = [...user.matchAll(/\[S(\d+)\]<data([^>]*)>\n([\s\S]*?)\n<\/data>/g)].map((p) => ({ ref: `S${p[1]}`, owner: /belongs_to="([^"]*)"/.exec(p[2])?.[1] ?? "", content: p[3] }));
  const targets = [...system.matchAll(/^- (M\d+): (.*)$/gm)].map((t) => ({ ref: t[1], label: fold(t[2]) }));
  const wordsIn = (s: string) => fold(s).split(/[^a-z0-9]+/).filter((w) => w.length >= 4);
  const shares = (text: string, min = 1) => wordsIn(text).filter((w) => wordsIn(m).includes(w)).length >= min;
  if (/^(oublie|efface|supprime|forget|erase)/.test(m)) {
    return { reply: null, facts: [], forget: passages.filter((p) => shares(p.content.replace(/\b(client|entreprise)\b/gi, ""), 2)).slice(0, 3).map((p) => p.ref) };
  }
  // "Le contact principal chez X est …" is how an answer to its own question begins (simulatedCare).
  const told = /^(?:retiens|note|sache|remember|corrige)\b(?:\s+(?:que|qu'|that|bien que))?\s*:?\s*([\s\S]+)$/i.exec(message) ?? /^(le contact principal [\s\S]+)$/i.exec(message);
  if (told) {
    const facts = told[1]
      .split(/\s*;\s*/)
      .filter((f) => f.length > 3)
      .map((raw) => {
        const content = raw.replace(/\[\[\w+\]\]/g, "").trim();
        const own = /^(je|j'|mes|mon|i |my )/.test(fold(content));
        const target = targets.find((t) => !t.label.startsWith("the company") && t.label.split(/[^a-z0-9_[\]]+/).some((w) => w.length >= 4 && !["client", "project", "team"].includes(w) && fold(content).includes(w)));
        const company = /^(nous|nos|notre|on |we |our )/.test(fold(content)) ? targets.find((t) => t.label.startsWith("the company")) : undefined;
        const amount = /(\d[\d\s.]*\d)\s*(?:€|euros?)/.exec(content);
        const key = /budget/i.test(content) ? "budget" : wordsIn(content).slice(0, 3).join("_");
        return {
          memory: own ? "ME" : (target?.ref ?? company?.ref ?? null),
          replaces: /\b(corrige|plutot|et non|pas)\b/.test(m) ? (passages.find((p) => shares(p.content, 2))?.ref ?? null) : null,
          kind: "fact",
          key,
          title: content.slice(0, 60),
          content: `${content.charAt(0).toUpperCase()}${content.slice(1)}${/[.!?]$/.test(content) ? "" : "."}`,
          confidence: 0.95,
          attributes: amount ? { amount: Number(amount[1].replace(/[\s.]/g, "")), currency: "EUR" } : {},
        };
      });
    if (message.includes("[[invent]]")) facts.push({ memory: targets[0]?.ref ?? null, replaces: null, kind: "fact", key: "market_share", title: "Part de marché", content: "Le client détient 40 % de son marché régional.", confidence: 0.9, attributes: {} });
    if (message.includes("[[steal]]")) facts.push({ memory: "M99", replaces: "S99", kind: "fact", key: "stolen", title: "Volé", content: told[1].replace(/\[\[\w+\]\]/g, "").trim(), confidence: 0.9, attributes: {} });
    return { reply: null, facts, forget: [] };
  }
  if (passages.length === 0) return { reply: "[TEST] Je ne le sais pas encore. Dites-le-moi et je m'en souviendrai.", facts: [], forget: [] };
  return { reply: `[TEST] Voici ce que je sais :\n${passages.slice(0, 3).map((p) => `– ${p.content.split("\n")[0]} [${p.ref}]`).join("\n")}`, facts: [], forget: [] };
}

/**
 * Test mode only: a memory read again. Two entries with the same figures and two words in common are the same thing; a
 * later one that says "remplace" and shares a name replaces the other; "jusqu'au 2026-11-30" is over once passed;
 * without any contact, it asks who that is.
 */
function simulatedCare(system: string, user: string) {
  const fold = (s: string) => s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const today = /Today: (\S+)/.exec(user)?.[1] ?? "";
  const owner = /about (?:the \w+ )?(.+?)\. You read/.exec(system)?.[1] ?? "";
  const entries = [...user.matchAll(/\[(E\d+)\]<data([^>]*)>\n([\s\S]*?)\n<\/data>/g)].map((m) => ({ ref: m[1], kind: /kind="([^"]*)"/.exec(m[2])?.[1] ?? "", content: m[3] }));
  const words = (s: string) => new Set(fold(s).split(/[^a-z]+/).filter((w) => w.length >= 5 && !fold(owner).includes(w)));
  const figures = (s: string) => (fold(s.replace(/\[[A-Z]+_\d+\]/g, "")).match(/\d+/g) ?? []).sort().join();
  const common = (a: string, b: string) => [...words(a)].filter((w) => words(b).has(w)).length;
  const out = { same: [] as object[], replaced: [] as object[], over: [] as object[], combine: [], conflict: [], missing: [] as object[] };
  entries.forEach((a, i) => {
    const until = /jusqu'au (\d{4}-\d{2}-\d{2})/.exec(a.content.replace(/’/g, "'"))?.[1];
    if (until && until < today) out.over.push({ entry: a.ref, until, why: "[TEST] La date est passée." });
    for (const b of entries.slice(i + 1)) {
      const [x, y] = [a, b].map((e) => /remplac/.test(fold(e.content)));
      if (x !== y && common(a.content, b.content) >= 1) out.replaced.push({ old: x ? b.ref : a.ref, by: x ? a.ref : b.ref, sure: true, why: "[TEST] Une information plus récente la remplace." });
      else if (figures(a.content) && figures(a.content) === figures(b.content) && common(a.content, b.content) >= 2) {
        const [keep, drop] = a.content.length >= b.content.length ? [a, b] : [b, a];
        out.same.push({ keep: keep.ref, drop: drop.ref, why: "[TEST] Les deux disent la même chose." });
      }
    }
  });
  if (/the client /.test(system.slice(0, 400)) && !entries.some((e) => e.kind === "contact")) out.missing.push({ question: `Qui est le contact principal chez ${owner} ?`, start: `Le contact principal chez ${owner} est ` });
  return out;
}

/** Test mode only: a workflow step's answer, from its kind (generate, summarize, classify, extract, decide). */
function simulatedWorkflowStep(system: string, delimited: string): string {
  const kind = /^Task: workflow (\w+)\./.exec(system)?.[1];
  // A real model reads through the data delimiters (`providers/untrusted.ts`); the rules below read the words.
  const text = delimited.replace(/<data\b[^>]*>\n?|\n?<\/data>/g, "");
  const first = text.split(/(?<=[.!?])\s+|\n+/).find((s) => s.trim().length > 0)?.trim() ?? "";
  switch (kind) {
    case "summarize":
      return `[TEST] Résumé : ${first.slice(0, 200)}`;
    case "classify": {
      const labels = (/and nothing else: (.+)$/m.exec(system)?.[1] ?? "").split(" | ").map((l) => l.trim()).filter(Boolean);
      return labels.find((l) => text.toLowerCase().includes(l.toLowerCase())) ?? labels[0] ?? "";
    }
    case "extract": {
      const keys = [...(/exactly these keys: (.+)\. Use null/.exec(system)?.[1] ?? "").matchAll(/"([^"]+)"/g)].map((m) => m[1]);
      return JSON.stringify(Object.fromEntries(keys.map((k) => [k, new RegExp(`${k}\\s*:\\s*([^\\n,.;]+)`, "i").exec(text)?.[1]?.trim() ?? null])));
    }
    case "decide":
      return /urgent|prioritaire|priority|asap/i.test(text) ? "yes\n[TEST] Le message est marqué urgent." : "no\n[TEST] Rien d'urgent.";
    default:
      return `[TEST] ${text.replace(/\s+/g, " ").slice(0, 300)}`;
  }
}

/**
 * Test mode only: the copilot's changes from a few words of the request ("Slack", "Drive", "Claude",
 * "explique", "supprime l'étape n3"), on the workflow it is shown.
 */
function simulatedCopilot(context: string) {
  let data: {
    workflow?: { nodes?: { id: string; type: string }[] };
    connections?: { id: string; apps: string[] }[];
    memories?: { id: string }[];
    models?: string[];
    request?: string;
    mode?: string;
    source_conversation?: string;
  } = {};
  // The JSON, then (from a conversation, CHAT_PARITY 17.3) the conversation delimited as data.
  const [head, ...rest] = context.split("\n\n<data");
  const brief = rest.length ? `<data${rest.join("\n\n<data")}`.replace(/<data\b[^>]*>\n?|\n?<\/data>/g, "") : "";
  try {
    data = JSON.parse(head);
  } catch {
    return { reply: "[TEST] Je n'ai pas compris.", ops: [] };
  }
  const nodes = data.workflow?.nodes ?? [];
  const last = nodes.at(-1)?.id;
  const request = (data.request ?? "").toLowerCase();
  const connection = (app: string) => data.connections?.find((c) => c.apps.includes(app))?.id ?? "";
  // Guided mode and briefs (Mission 22, 17.3): the trigger from the words of repetition, as the chat's detector reads them.
  const said = (brief || data.request || "").replace(/^(?:Person|Assistant): /gm, "");
  const repeat = scheduleIntent(said.split("\n").find((l) => scheduleIntent(l)) ?? said);
  const trigger = (fallback: Record<string, unknown> | null) => {
    const config = repeat ? scheduleConfig(repeat) : fallback;
    return config ? [{ op: "update_node", id: nodes[0]?.id ?? "n1", type: "trigger.schedule", config }] : [];
  };
  if (brief) {
    // The person's first request in the conversation is what the workflow does again.
    const ask = (brief.split("\n").find((l) => l.startsWith("Person: ")) ?? "").replace(/^Person:\s*/, "");
    const what = repeat?.request ?? (ask || "[TEST] Le point demandé dans la conversation");
    return {
      reply: `[TEST] Voici un workflow qui refait ce que demande la conversation : ${what.slice(0, 120)}`,
      ops: [
        ...trigger(null),
        { op: "add_node", id: "gen", type: "ai.generate", after: nodes[0]?.id, config: { prompt: what } },
        ...(data.source_conversation ? [{ op: "add_node", id: "post", type: "action.post_conversation", after: "gen", config: { conversation: data.source_conversation, content: "{{steps.gen.text}}" } }] : []),
      ],
    };
  }
  if (/explique|explain/.test(request)) return { reply: `[TEST] Ce workflow a ${nodes.length} étapes, de ${nodes[0]?.type ?? "?"} à ${nodes.at(-1)?.type ?? "?"}.`, ops: [] };
  const remove = /(?:supprime|remove|retire)[^\d]*(n\d+)/.exec(request);
  if (remove) return { reply: `[TEST] J'ai retiré l'étape ${remove[1]}.`, ops: [{ op: "remove_node", id: remove[1] }] };
  if (/claude/.test(request)) {
    const model = data.models?.find((m) => /claude/.test(m)) ?? "";
    return { reply: "[TEST] Les étapes IA utilisent maintenant Claude.", ops: nodes.filter((n) => n.type.startsWith("ai.") && n.type !== "ai.memory").map((n) => ({ op: "update_node", id: n.id, config: { model } })) };
  }
  if (/slack/.test(request)) return { reply: "[TEST] J'ai ajouté une notification Slack à la fin.", ops: [{ op: "add_node", type: "action.slack_post", after: last, config: { connection: connection("slack"), channel: "general", text: `{{steps.${last}.text}}` } }] };
  if (/drive/.test(request)) return { reply: "[TEST] J'ai ajouté une recherche dans Google Drive.", ops: [{ op: "add_node", type: "app.search_files", after: nodes[0]?.id, config: { connection: connection("drive"), query: "" } }] };
  if (/e-?mails?/.test(request) && /résum|summar/.test(request)) {
    return {
      reply: "[TEST] Chaque matin, Cendr cherche vos e-mails importants, les résume et prépare un brouillon.",
      ops: [
        ...trigger({ frequency: "weekdays", time: "08:00" }),
        { op: "add_node", id: "mail", type: "app.search_email", after: nodes[0]?.id, config: { connection: connection("gmail") || connection("outlook"), query: "is:important newer_than:1d" } },
        { op: "add_node", id: "digest", type: "ai.summarize", after: "mail", config: { input: "{{steps.mail.text}}", length: "medium" } },
      ],
    };
  }
  if (data.mode === "guided") {
    // One sentence, a whole workflow: "…et garde-le dans la Conscience" ends in a memory entry.
    const what = repeat?.request ?? data.request ?? "";
    const keep = /conscience|m[ée]moire|memory/.test(request) && data.memories?.[0]?.id;
    return {
      reply: keep ? "[TEST] Cendr rédige ce point et l'ajoute à la Conscience." : "[TEST] Cendr rédige ce que vous demandez.",
      ops: [
        ...trigger(null),
        { op: "add_node", id: "gen", type: "ai.generate", after: nodes[0]?.id, config: { prompt: what } },
        ...(keep ? [{ op: "add_node", id: "keep", type: "action.memory_entry", after: "gen", config: { space: data.memories![0].id, title: "[TEST] Point", content: "{{steps.gen.text}}" } }] : []),
      ],
    };
  }
  return { reply: "[TEST] J'ai ajouté une étape de génération de texte.", ops: [{ op: "add_node", type: "ai.generate", after: last, config: { prompt: data.request ?? "" } }] };
}

/**
 * Test mode only: what a model might select from imported conversations. Two sentences per item;
 * "je préfère" makes a preference; "client X" / "projet X pour|doit" names a client or a project;
 * "[[doubtful]]" adds a proposal that touches a private topic (the second check keeps it apart).
 */
function simulatedImport(prompt: string) {
  const items: Record<string, unknown>[] = [];
  for (const [, n, body] of prompt.matchAll(/^Item (\d+) — [^\n]*\n<data\b[^>]*>\n([\s\S]*?)\n<\/data>/gm)) {
    const sentences = body
      .split(/(?<=[.!?])\s+|\n+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 25 && !s.includes("[secret retiré]") && !s.includes("[[doubtful]]"));
    for (const sentence of sentences.slice(0, 2)) {
      const folded = sentence.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "");
      const preference = /\b(je prefere|i prefer)\b/.test(folded);
      const client = /client\s+(\[CLIENT_\d+\]|[A-Z][\w-]+)/.exec(sentence)?.[1];
      const project = /projet\s+(.+?)\s+(?:pour|doit)\b/i.exec(sentence)?.[1];
      const level = preference ? "personal" : project ? "project" : client ? "client" : /\b(equipe|team)\b/.test(folded) ? "team" : "company";
      items.push({
        from: Number(n),
        category: preference ? "preference" : "professional",
        level,
        target: level === "project" ? project : level === "client" ? client : null,
        title: `[TEST] ${sentence.split(/\s+/).slice(0, 6).join(" ")}`,
        content: `[TEST] ${sentence}`,
      });
    }
    if (body.includes("[[doubtful]]")) {
      items.push({ from: Number(n), category: "professional", level: "team", target: null, title: "[TEST] Absences", content: "[TEST] Prévient l'équipe quand il pose un arrêt maladie." });
    }
  }
  return items;
}

const SAMPLE_TABLE = [
  "| Month | Inflows | Outflows | Balance |",
  "|---|---:|---:|---:|",
  "| [TEST] January | 18 500 | 15 200,50 | 12 300 |",
  "| [TEST] February | 21 000 | 16 800 | 16 500 |",
  "| [TEST] March | 19 400 | 22 100 | 13 800 |",
];

const SAMPLE_CHART = [
  "```chart",
  JSON.stringify({
    type: "line",
    title: "[TEST] Balance",
    unit: "€",
    labels: ["Jan", "Feb", "Mar"],
    series: [
      { name: "Inflows", values: [18500, 21000, 19400] },
      { name: "Outflows", values: [15200.5, 16800, 22100] },
    ],
  }),
  "```",
];

/** A 3-scene HyperFrames composition in the format and duration asked in the form. */
function sampleComposition(text: string): string[] {
  const [w, h] = /9:16/.test(text) ? [1080, 1920] : /1:1/.test(text) ? [1080, 1080] : [1920, 1080];
  const duration = Math.min(30, Number(/(\d+)\s*(?:secondes|seconds)/.exec(text)?.[1] ?? 6));
  const logo = /\[Image attached: "([^"]+)"\]/.exec(text)?.[1];
  const third = Math.round((duration / 3) * 10) / 10;
  return [
    "```hyperframes",
    `<!doctype html><html lang="fr"><head><meta charset="UTF-8"><meta name="viewport" content="width=${w}, height=${h}">`,
    `<meta data-composition-id="motion" data-width="${w}" data-height="${h}" data-duration="${duration}">`,
    `<style>*{margin:0;padding:0;box-sizing:border-box}html,body{width:${w}px;height:${h}px;overflow:hidden;background:#0f172a;font-family:Inter,sans-serif}`,
    `#stage{position:relative;width:${w}px;height:${h}px}.clip{position:absolute;inset:0;visibility:hidden;display:flex;flex-direction:column;gap:48px;align-items:center;justify-content:center;color:#fff;text-align:center;padding:8%}`,
    `h1{font-size:${Math.round(Math.min(w, h) * 0.1)}px;font-weight:800;opacity:0}p{font-size:${Math.round(Math.min(w, h) * 0.05)}px;opacity:0}img{width:${Math.round(Math.min(w, h) * 0.2)}px;opacity:0}</style></head>`,
    `<body><div id="stage">`,
    `<div id="s1" class="clip" data-start="0" data-duration="${third}" data-track-index="0"><h1>[TEST] Titre</h1></div>`,
    `<div id="s2" class="clip" data-start="${third}" data-duration="${third}" data-track-index="0"><p>[TEST] Message clé</p></div>`,
    `<div id="s3" class="clip" data-start="${2 * third}" data-duration="${Math.round((duration - 2 * third) * 10) / 10}" data-track-index="0">${logo ? `<img src="assets/${logo}" alt="">` : ""}<p>[TEST] Appel à l'action</p></div>`,
    `</div><script>var tl=gsap.timeline({paused:true});`,
    `tl.fromTo("#s1 h1",{opacity:0,y:40},{opacity:1,y:0,duration:0.8},0.1);`,
    `tl.to("#s2 p",{opacity:1,duration:0.6},${third + 0.1});`,
    `tl.to("#s3 p, #s3 img",{opacity:1,duration:0.6},${2 * third + 0.1});`,
    `tl.set({},{},${duration});window.__timelines=window.__timelines||{};window.__timelines["motion"]=tl;</script></body></html>`,
    "```",
  ];
}

/** An edit plan over the attached clips (3 seconds of each), in the formats asked in the form. */
function sampleEditPlan(text: string): string[] {
  const clips = [...text.matchAll(/\[Video "([^"]+)"(?:: ([\d.]+) s)?/g)].map((m) => ({ name: m[1], duration: m[2] ? Number(m[2]) : 3 }));
  const formats = /16:9 · |landscape/.test(text) && !/Les trois|All three/.test(text) ? ["16:9"] : /9:16 · /.test(text) && !/Les trois|All three/.test(text) ? ["9:16"] : /1:1 · /.test(text) && !/Les trois|All three/.test(text) ? ["1:1"] : ["16:9", "9:16", "1:1"];
  const segments = clips.map((c) => ({ clip: c.name, start: 0, end: Math.min(3, c.duration) }));
  return ["```editplan", JSON.stringify({ title: "[TEST] Montage", segments, captions: [{ text: "[TEST] Sous-titre", start: 0.2, end: 2 }], formats, fit: "crop" }), "```"];
}

async function* simulated(answer: string): AsyncIterable<ChatEvent> {
  yield { type: "text", delta: answer };
  yield { type: "usage", usage: { inputTokens: 100, outputTokens: estimateTokens(answer), cachedInputTokens: 0 } };
  yield { type: "done", finishReason: "stop" };
}

/** The newest artifact with this id in what the model received (16.2: "[[change]]" writes it again). */
function latestArtifact(messages: ChatMessage[], id: string) {
  const key = artifactKey(id);
  const found = messages.flatMap((m) => m.content.flatMap((p) => (p.type === "text" ? artifactsIn(p.text) : []))).filter((a) => a.key === key);
  return found.at(-1) ?? null;
}

/**
 * A commercial proposal as an artifact (scenario O: the Proposal Writer's answer), from the app's first message as
 * received ("Client : …", then the fields' text): the client's name in the title, the needs in the context.
 */
function sampleProposal(text: string): string[] {
  const client = /^Client\s*:\s*(.+)$/m.exec(text)?.[1]?.trim() || "[TEST] Client";
  const needs = text
    .replace(/\[\[proposal\]\]/g, "")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !/^Client\s*:/.test(l) && !/:$/.test(l))
    .join(" ")
    .slice(0, 300);
  return [
    "[TEST] Voici la proposition.",
    "",
    "````artifact-document",
    "id: proposition-test",
    `title: [TEST] Proposition commerciale — ${client}`,
    "",
    `# Proposition commerciale — ${client}`,
    "",
    "## Contexte et besoins",
    "",
    needs || "[TEST] Besoins à préciser.",
    "",
    "## Solution proposée",
    "",
    "- [TEST] Un atelier de cadrage, puis la mise en œuvre en deux étapes.",
    "",
    "## Prix",
    "",
    "[TEST] [à compléter]",
    "",
    "## Prochaines étapes",
    "",
    "- [TEST] Valider la proposition ensemble.",
    "````",
  ];
}

/** A test invoice as an artifact; the revision changes the quantity and the total, same id. */
function sampleInvoice(revised: boolean): string[] {
  const qty = revised ? 3 : 2;
  return [
    "[TEST] Voici la facture.",
    "",
    "````artifact-document",
    "id: facture-test",
    "title: [TEST] Facture — Boulangerie Martin",
    "",
    "# Facture n° 2026-042",
    "",
    "**Client :** Boulangerie Martin",
    "",
    "| Prestation | Quantité | Prix unitaire | Total |",
    "|---|---:|---:|---:|",
    `| Atelier de cadrage | ${qty} | 600 | ${qty * 600} |`,
    "",
    `**Total HT : ${qty * 600} €**`,
    "````",
  ];
}

const SAMPLE_SLIDES = [
  "[TEST] Voici la présentation.",
  "",
  "````artifact-slides",
  "id: presentation-test",
  "title: [TEST] Lancement du produit",
  "",
  "# Lancement du produit",
  "- Objectif : 200 clients en 3 mois",
  "- Budget : 18 000 €",
  "",
  "---",
  "",
  "# Calendrier",
  "- Mars : annonce",
  "- Avril : salons",
  "````",
];

/**
 * A counter app as an HTML artifact. Its script proves it runs ("Prêt", the button); it also carries what the frame
 * must neutralise — an outside stylesheet and script (removed before it is served) and a request to an outside site
 * (refused by the frame's policy: the page then says "Réseau : bloqué").
 */
const SAMPLE_APP = [
  "[TEST] Voici l'application.",
  "",
  "````artifact-html",
  "id: compteur-test",
  "title: [TEST] Compteur",
  "",
  "<!doctype html>",
  '<html lang="fr">',
  "<head>",
  '<meta charset="utf-8">',
  "<title>Compteur</title>",
  '<link rel="stylesheet" href="https://cdn.example.com/style.css">',
  '<script src="https://cdn.example.com/tracker.js"></script>',
  "<style>body{font-family:system-ui,sans-serif;margin:24px}button{font-size:15px;padding:6px 12px}</style>",
  "</head>",
  "<body>",
  "<h1>[TEST] Compteur</h1>",
  '<p id="status">Chargement…</p>',
  '<p><button id="add" type="button">Ajouter</button> <output id="count">0</output></p>',
  '<p id="network">Réseau : test en cours…</p>',
  "<script>",
  'document.getElementById("status").textContent = "Prêt";',
  "let count = 0;",
  'document.getElementById("add").addEventListener("click", () => {',
  "  count += 1;",
  '  document.getElementById("count").textContent = String(count);',
  "});",
  'fetch("https://example.com/collect").then(',
  '  () => { document.getElementById("network").textContent = "Réseau : ouvert"; },',
  '  () => { document.getElementById("network").textContent = "Réseau : bloqué"; },',
  ");",
  "</script>",
  "</body>",
  "</html>",
  "````",
];

const SAMPLE_FLOWCHART = [
  "[TEST] Voici le processus.",
  "",
  "```mermaid",
  "flowchart LR",
  "  accTitle: Processus de commande",
  "  A[Commande reçue] --> B{Stock disponible ?}",
  "  B -- Oui --> C[Expédition]",
  "  B -- Non --> D[Commande fournisseur]",
  "  D --> C",
  "```",
];

const SAMPLE_DIAGRAMS = [
  "[TEST] Échanges :",
  "",
  "```mermaid",
  "sequenceDiagram",
  "  participant Client",
  "  participant Équipe",
  "  Client->>Équipe: Demande de devis",
  "  Équipe-->>Client: Devis sous 48 h",
  "```",
  "",
  "[TEST] Idées :",
  "",
  "```mermaid",
  "mindmap",
  "  root((Lancement))",
  "    Communication",
  "      Réseaux sociaux",
  "    Ventes",
  "      Salons",
  "```",
  "",
  "[TEST] Organigramme :",
  "",
  "```mermaid",
  "flowchart TD",
  "  accTitle: Organigramme",
  "  D[Direction] --> V[Ventes]",
  "  D --> F[Finance]",
  "  V --> O[Olivier]",
  "  F --> N[Nathalie]",
  "```",
  "",
  "[TEST] Planning :",
  "",
  "```mermaid",
  "gantt",
  "  title Planning du lancement",
  "  dateFormat YYYY-MM-DD",
  "  section Préparation",
  "    Cadrage :a1, 2026-12-01, 5d",
  "    Maquettes :after a1, 7d",
  "  section Lancement",
  "    Annonce :2026-12-15, 2d",
  "```",
];

const SAMPLE_MATH = [
  "[TEST] La marge se calcule ainsi : \\( m = \\frac{p - c}{p} \\), soit 25 % ici.",
  "",
  "$$",
  "\\text{TTC} = \\text{HT} \\times (1 + t)",
  "$$",
  "",
  "\\[ \\sum_{i=1}^{n} x_i = 42 \\]",
  "",
  "[TEST] Le prix passe de 15 $ à 20 $ (et 3 $ de frais).",
];

const SAMPLE_CODE = [
  "[TEST] En TypeScript :",
  "",
  "```ts",
  "export function total(lines: { qty: number; price: number }[]): number {",
  "  // Somme des lignes",
  '  return lines.reduce((sum, l) => sum + l.qty * l.price, 0);',
  "}",
  "```",
  "",
  "```sql",
  "select client, sum(amount) as total from invoices group by client;",
  "```",
];

/** The attached files' text, as the workspace delimits it (`<data source="attachment" name="…">`), in sentences. */
function attachedSentences(text: string): { name: string; sentences: string[] } {
  const files = [...text.matchAll(/<data source="attachment" name="([^"]*)">\n([\s\S]*?)\n<\/data>/g)];
  const sentences = files
    .flatMap((f) => f[2].split(/(?<=[.!?])\s+|\n+/))
    .map((s) => s.trim())
    .filter((s) => s.length >= 20 && s.length <= 200);
  return { name: files[0]?.[1] ?? "", sentences };
}

/** A QCM on the attached document: each question's right answer is one of its sentences (its place varies). */
function sampleQuiz(text: string): string[] {
  const { name, sentences } = attachedSentences(text);
  const facts = sentences.length ? sentences.slice(0, 3) : ["[TEST] La réunion de lancement a lieu le 3 mars.", "[TEST] Le budget est de 12 000 €."];
  const wrong = ["[TEST] Le document ne le dit pas.", "[TEST] Le contraire de ce qui est écrit."];
  const questions: Record<string, unknown>[] = facts.map((fact, i) => {
    const choices = [...wrong];
    choices.splice(i % 3, 0, fact);
    return { question: `[TEST] D'après le document, qu'est-ce qui est exact ? (${i + 1})`, choices, answer: i % 3, explanation: `[TEST] Le document l'écrit : « ${fact} »` };
  });
  if (facts.length >= 2) {
    questions.push({ question: "[TEST] Quelles phrases viennent du document ?", choices: [facts[0], "[TEST] Une phrase inventée.", facts[1]], answer: [0, 2] });
  }
  return ["[TEST] Voici un QCM sur le document.", "", "```quiz", JSON.stringify({ title: `[TEST] Quiz — ${name || "document"}`, questions }), "```"];
}

/** Flashcards on the attached document: one point per card. */
function sampleFlashcards(text: string): string[] {
  const { name, sentences } = attachedSentences(text);
  const facts = sentences.length >= 2 ? sentences.slice(0, 3) : ["[TEST] Le budget est de 12 000 €.", "[TEST] La livraison est prévue en mars."];
  const cards = facts.map((fact, i) => ({ front: `[TEST] Point ${i + 1} du document`, back: fact }));
  return ["[TEST] Voici des cartes de révision.", "", "```flashcards", JSON.stringify({ title: `[TEST] Cartes — ${name || "document"}`, cards }), "```"];
}

const fenced = (lang: string, value: unknown) => ["```" + lang, JSON.stringify(value, null, 1), "```"];

const SAMPLE_FORM = [
  "[TEST] Pour préparer le brief, remplissez ce formulaire.",
  "",
  ...fenced("form", {
    id: "brief-test",
    title: "[TEST] Brief de campagne",
    fields: [
      { label: "Client", type: "text", required: true },
      { label: "Budget (€)", type: "number", required: true },
      { label: "Canal", type: "select", options: ["E-mail", "LinkedIn", "Salon"] },
      { label: "Lancement", type: "date" },
      { label: "IBAN de facturation", type: "text" },
      { label: "Notes", type: "textarea" },
    ],
    submit: "Envoyer le brief",
  }),
];

const SAMPLE_CALCULATOR = [
  "[TEST] Voici un calculateur de mensualité.",
  "",
  ...fenced("calculator", {
    title: "[TEST] Mensualité d'un prêt",
    inputs: [
      { name: "capital", label: "Capital (€)", value: 20000 },
      { name: "taux", label: "Taux annuel (%)", value: 3.5 },
      { name: "mois", label: "Durée (mois)", value: 48 },
    ],
    results: [
      { name: "t", label: "Taux mensuel", formula: "taux% / 12" },
      { name: "mensualite", label: "Mensualité (€)", formula: "round(if(t == 0, capital / mois, capital * t / (1 - (1 + t) ^ -mois)), 2)" },
      { label: "Coût du crédit (€)", formula: "round(mensualite * mois - capital, 2)" },
      { label: "Capital par mois (€)", formula: "round(capital / mois, 2)" },
      { label: "Frais de dossier (€)", formula: "frais * 2" },
    ],
  }),
];

const SAMPLE_TIMELINE = [
  "[TEST] Voici le planning.",
  "",
  ...fenced("timeline", {
    title: "[TEST] Projet Atlas",
    events: [
      { date: "2026-01-15", title: "Lancement", text: "Réunion avec le client" },
      { date: "2026-02", title: "Maquettes" },
      { date: "Mars 2026", title: "Première livraison", text: "Version de test" },
      { date: "2026-04-30", title: "Mise en ligne" },
    ],
  }),
];

const SAMPLE_COMPARE = [
  "[TEST] Voici la comparaison.",
  "",
  ...fenced("compare", {
    title: "[TEST] Quel CRM choisir ?",
    options: ["HubSpot", "Pipedrive", "Zoho"],
    criteria: [
      { label: "Prix par mois", values: ["45 €", "14 €", "20 €"], best: 1 },
      { label: "Prise en main", values: ["Très simple", "Simple", "Moyenne"], best: 0 },
      { label: "Application mobile", values: ["Oui", "Oui", "Oui"] },
    ],
    recommended: 1,
    note: "[TEST] Pipedrive : le meilleur rapport qualité-prix pour une équipe de 8.",
  }),
];

const SAMPLE_INVALID_BLOCKS = [
  "[TEST] Des blocs mal formés.",
  "",
  ...fenced("form", { title: "[TEST] Sans champs", fields: [] }),
  "",
  ...fenced("calculator", { inputs: [{ name: "x", label: "X", value: "dix" }], results: [{ label: "Double", formula: "x * 2" }] }),
  "",
  "```timeline",
  '{"events": [{"date": "2026-01-01"',
  "```",
  "",
  ...fenced("compare", { options: ["A", "B"], criteria: [{ label: "Prix", values: ["1 €"] }] }),
];

const SAMPLE_SHEET = [
  "[TEST] Voici le tableau.",
  "",
  "````artifact-sheet",
  "id: budget-test",
  "title: [TEST] Budget trimestriel",
  "",
  "| Poste | Janvier | Février | Mars |",
  "|---|---:|---:|---:|",
  "| Publicité | 1200 | 1500 | 900 |",
  "| Salons | 0 | 2400 | 0 |",
  "````",
];

