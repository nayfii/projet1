import { describe, expect, it } from "vitest";
import { adaptedVariant } from "@/modules/agents/definitions";
import { builtinAgent } from "@/modules/agents/builtins";
import { CAPABILITIES } from "@/modules/integrations/capabilities";
import {
  compareSystem,
  editedFollowUp,
  followUpSystem,
  minutesMaterial,
  nextBriefSystem,
  parseComparison,
  parseFollowUp,
  parseNextBrief,
  recipients,
} from "@/modules/meetings/intelligence";
import {
  cleanSpeaker,
  joinPieces,
  MEETING_TYPES,
  meetingTriggerInput,
  minutesSystem,
  parseSubtitles,
  simulatedPartSegments,
  speakerNames,
  speakerPassages,
  transcriptPassages,
} from "@/modules/meetings/rules";
import { nodeDef } from "@/modules/workflows/nodes";

/** Cendr Meeting, step B (Mission 25): the pure rules — speakers, templates, follow-ups, the workflow trigger. */

describe("speakers", () => {
  it("names the transcription's labels Personne 1, Personne 2… by letter, else by first appearance", () => {
    expect([...speakerNames(["A", "B", "A"], "fr")]).toEqual([
      ["A", "Personne 1"],
      ["B", "Personne 2"],
    ]);
    expect(speakerNames(["B"], "en").get("B")).toBe("Person 2");
    expect([...speakerNames(["agent", "customer"], "fr").values()]).toEqual(["Personne 1", "Personne 2"]);
  });

  it("turns a part's speakers into passages at their real time, a new speaker starting a new passage", () => {
    const passages = speakerPassages(
      [
        { speaker: "A", text: "Bonjour.", start: 0, end: 1.5 },
        { speaker: "A", text: "On commence.", start: 1.5, end: 3 },
        { speaker: "B", text: "D'accord.", start: 3.2, end: 4 },
        { speaker: "A", text: "  ", start: 4, end: 5 },
      ],
      120_000,
      "fr",
    );
    expect(passages).toEqual([
      { text: "Bonjour. On commence.", start: 120_000, end: 123_000, speaker: "Personne 1" },
      { text: "D'accord.", start: 123_200, end: 124_000, speaker: "Personne 2" },
    ]);
  });

  it("keeps a name on one line, 80 characters at most", () => {
    expect(cleanSpeaker("  Nathalie\n\tPetit ")).toBe("Nathalie Petit");
    expect(cleanSpeaker("   ")).toBeNull();
    expect(cleanSpeaker("x".repeat(100))).toHaveLength(80);
  });

  it("reads WebVTT voices (with classes) as speakers, and never joins two speakers' cues", () => {
    const vtt = "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\n<v.loud Jean Dupont>Bonjour.\n\n00:00:02.000 --> 00:00:03.000\n<v Jean Dupont>Ça va ?\n\n00:00:03.000 --> 00:00:04.000\n<v Marie>Oui.";
    expect(parseSubtitles(vtt).map((c) => c.speaker)).toEqual(["Jean Dupont", "Jean Dupont", "Marie"]);
    expect(transcriptPassages(vtt, "vtt")).toEqual([
      { text: "Bonjour. Ça va ?", start: 1000, end: 3000, speaker: "Jean Dupont" },
      { text: "Oui.", start: 3000, end: 4000, speaker: "Marie" },
    ]);
    // Without speakers, pieces still join as before.
    expect(joinPieces([{ text: "Un.", start: null, end: null }, { text: "Deux.", start: null, end: null }])).toEqual([{ text: "Un. Deux.", start: null, end: null }]);
  });

  it("simulates speaker separation in test mode: A and B in turn, marked [TEST]", () => {
    expect(simulatedPartSegments(0, "fr", 60_000)).toEqual([{ speaker: "A", text: expect.stringContaining("[TEST] (partie 1)"), start: 0, end: 60 }]);
    expect(simulatedPartSegments(1, "fr", 60_000)[0].speaker).toBe("B");
  });
});

describe("report templates per kind of meeting", () => {
  it("has one template per kind, kept with the Meeting Minutes app's instructions", () => {
    const variants = builtinAgent("meeting_minutes")!.variants!;
    expect(Object.keys(variants).sort()).toEqual([...MEETING_TYPES].sort());
    // A job interview is never scored or ranked (EU AI Act: filtering candidates is high-risk).
    expect(variants.interview).toMatch(/never score, rank, judge or recommend the candidate/);
  });

  it("adds the kind's instructions, then the company's own, after the app's", () => {
    const template = adaptedVariant("Type of meeting: sales.", { sales: " Note the budget. ", client: "x" }, "sales");
    expect(template).toBe("Type of meeting: sales.\nCompany adaptations for this type:\nNote the budget.");
    expect(adaptedVariant(null, { sales: "Only ours." }, "sales")).toBe("Company adaptations for this type:\nOnly ours.");
    expect(adaptedVariant("x", {}, null)).toBeNull();
    const system = minutesSystem("App instructions.", "fr", template);
    expect(system.indexOf("App instructions.")).toBeLessThan(system.indexOf("Type of meeting: sales."));
    expect(system).toContain("Personne 1:");
    expect(minutesSystem("App instructions.", "en")).not.toContain("Company adaptations");
  });
});

describe("follow-up, next meeting, comparison", () => {
  const report = { summary: "Point projet.", decisions: ["Lancer en mars."], actions: [{ action: "Envoyer la proposition", owner: "Olivier", due: "vendredi" }], questions: ["Budget ?"] };

  it("gives the model the minutes and the actions' state, never the transcript", () => {
    const text = minutesMaterial({ title: "Point", date: "2026-11-29T10:00:00Z", type: "sales", report, actions: [{ action: "Envoyer la proposition", owner: "Olivier", due: "vendredi", done: true }] });
    expect(text).toBe(
      ["Meeting: Point", "Date: 2026-11-29", "Type: sales", "", "Summary: Point projet.", "Decisions:\n- Lancer en mars.", "Actions:\n- [done] Envoyer la proposition (Olivier, vendredi)", "Open questions:\n- Budget ?"].join("\n"),
    );
    expect(minutesMaterial({ title: "P", date: "2026-11-29", type: null, report: { ...report, decisions: [] } })).toContain("Decisions:\n- none");
  });

  it("asks for drafts only, in the person's language, Meeting Prep's instructions first for the next meeting", () => {
    expect(followUpSystem("fr", "chaleureux")).toMatch(/^Task: write a meeting follow-up e-mail\.[\s\S]*Tone: chaleureux[\s\S]*You never send anything[\s\S]*Write in French\.$/);
    expect(nextBriefSystem("Prepare a one-page brief.", "en")).toMatch(/^Task: prepare the next meeting\.\n\nPrepare a one-page brief\./);
    expect(compareSystem("en")).toMatch(/^Task: compare meetings\./);
  });

  it("reads what the model wrote, and nothing that is not what was asked", () => {
    expect(parseFollowUp('Here: {"subject": " Suivi\\n de réunion ", "body": "Bonjour,\\n\\nMerci."}')).toEqual({ subject: "Suivi de réunion", body: "Bonjour,\n\nMerci." });
    expect(parseFollowUp('{"subject": "", "body": "x"}')).toBeNull();
    expect(parseFollowUp("pas du JSON")).toBeNull();
    expect(parseNextBrief('{"summary": "Où en est-on", "actions": [{"action": "Relancer", "owner": "?", "due": "lundi"}], "follow_ups": ["Budget"], "agenda": [], "questions": []}')).toEqual({
      summary: "Où en est-on",
      actions: [{ action: "Relancer", owner: null, due: "lundi" }],
      questions: [],
      followUps: ["Budget"],
      agenda: [],
    });
    expect(parseNextBrief('{"summary": ""}')).toBeNull();
    const compared = parseComparison('{"summary": "", "decisions": {"added": ["Recruter"]}, "actions": {}, "questions": {"resolved": ["Budget ?"]}}');
    expect(compared?.decisions).toEqual({ added: ["Recruter"], changed: [], dropped: [] });
    expect(compared?.questions.resolved).toEqual(["Budget ?"]);
    expect(parseComparison('{"decisions": {}, "actions": {}, "questions": {}}')).toBeNull();
    expect(editedFollowUp({ subject: "  ", body: "x" })).toBeNull();
  });

  it("checks recipients before a card is prepared", () => {
    expect(recipients("a@example.com, b@example.fr; a@example.com")).toEqual({ valid: ["a@example.com", "b@example.fr"], invalid: [] });
    expect(recipients("a@example.com pas-une-adresse").invalid).toEqual(["pas-une-adresse"]);
  });

  it("sends from a meeting only through mail writes the registry marks for meetings", () => {
    const fromMeetings = CAPABILITIES.filter((c) => c.uses.includes("meeting")).map((c) => c.id);
    expect(fromMeetings.sort()).toEqual(["gmail.draft", "gmail.send", "outlook.draft", "outlook.send", "sim_mail.send"]);
    expect(CAPABILITIES.filter((c) => c.uses.includes("meeting")).every((c) => c.kind === "write" && c.data === "email" && !c.shared)).toBe(true);
  });
});

describe("workflows: « Une réunion est terminée »", () => {
  it("is an available trigger that may keep to one kind of meeting", () => {
    const def = nodeDef("trigger.meeting")!;
    expect(def).toMatchObject({ category: "trigger", status: "available" });
    expect(def.fields[0].options).toEqual(["meeting_any", "meeting_general", ...MEETING_TYPES.map((t) => `meeting_${t}`)]);
  });

  it("gives the workflow the report as text and a link to the meeting, never the transcript", () => {
    const input = meetingTriggerInput(
      "m-1",
      { title: "Point", date: "2026-11-29T10:00:00Z", type: null, client: "Atlas", project: null, report: { summary: "S.", decisions: ["D1", "D2"], actions: [{ action: "A", owner: "Olivier", due: null }], questions: [] } },
      "https://app.cendr.fr",
    );
    expect(input).toEqual({
      meeting_id: "m-1",
      title: "Point",
      date: "2026-11-29",
      type: "general",
      client: "Atlas",
      project: "",
      summary: "S.",
      decisions: "- D1\n- D2",
      actions: "- A · Olivier",
      questions: "",
      link: "https://app.cendr.fr/meetings/m-1",
    });
  });
});
