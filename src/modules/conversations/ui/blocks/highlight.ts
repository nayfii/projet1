import hljs from "highlight.js/lib/core";
import bash from "highlight.js/lib/languages/bash";
import c from "highlight.js/lib/languages/c";
import cpp from "highlight.js/lib/languages/cpp";
import csharp from "highlight.js/lib/languages/csharp";
import css from "highlight.js/lib/languages/css";
import diff from "highlight.js/lib/languages/diff";
import dockerfile from "highlight.js/lib/languages/dockerfile";
import go from "highlight.js/lib/languages/go";
import ini from "highlight.js/lib/languages/ini";
import java from "highlight.js/lib/languages/java";
import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import kotlin from "highlight.js/lib/languages/kotlin";
import markdown from "highlight.js/lib/languages/markdown";
import php from "highlight.js/lib/languages/php";
import powershell from "highlight.js/lib/languages/powershell";
import python from "highlight.js/lib/languages/python";
import ruby from "highlight.js/lib/languages/ruby";
import rust from "highlight.js/lib/languages/rust";
import shell from "highlight.js/lib/languages/shell";
import sql from "highlight.js/lib/languages/sql";
import swift from "highlight.js/lib/languages/swift";
import typescript from "highlight.js/lib/languages/typescript";
import xml from "highlight.js/lib/languages/xml";
import yaml from "highlight.js/lib/languages/yaml";
import { memo } from "./idle";
import "./highlight.css";

/**
 * Code highlighting in answers (docs/CHAT_PARITY.md CP-06, step 15.1): highlight.js's core and the languages an SME
 * team meets most (with their usual aliases: js, ts, py, sh, html, yml, c#…), loaded with the first code block that
 * names its language, never in the chat's first load. highlight.js escapes the code: its output is the code's text in
 * `<span class="hljs-…">`, nothing else. No guessing of a language a block does not name (costly, often wrong).
 */
const LANGUAGES = { bash, c, cpp, csharp, css, diff, dockerfile, go, ini, java, javascript, json, kotlin, markdown, php, powershell, python, ruby, rust, shell, sql, swift, typescript, xml, yaml };
for (const [name, language] of Object.entries(LANGUAGES)) hljs.registerLanguage(name, language);

/** Above this, a block is left plain (highlighting runs on the main thread). */
const LIMIT = 20_000;
const done = memo<string | null>(300);

/** The block's code as highlighted HTML, or null (unknown language, too long). Kept per (language, text). */
export function highlightCode(lang: string, text: string): string | null {
  const key = `${lang}\u0000${text}`;
  if (done.has(key)) return done.get(key) ?? null;
  if (text.length > LIMIT || !hljs.getLanguage(lang)) return done.set(key, null);
  try {
    return done.set(key, hljs.highlight(text, { language: lang, ignoreIllegals: true }).value);
  } catch {
    return done.set(key, null);
  }
}

/** Already highlighted (undefined: not yet). */
export const highlighted = (lang: string, text: string) => done.get(`${lang}\u0000${text}`);
