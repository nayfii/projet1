import type { ReactNode } from "react";
import { prerenderToNodeStream } from "react-dom/static";

/**
 * A component's HTML as our server sends it: everything it waits for drawn (code loaded on demand included), like
 * Next.js's streamed render — not `renderToStaticMarkup`, which cannot wait (a view still loading is left out).
 */
export async function renderAll(node: ReactNode): Promise<string> {
  const { prelude } = await prerenderToNodeStream(node);
  let html = "";
  for await (const chunk of prelude) html += typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8");
  return html;
}
