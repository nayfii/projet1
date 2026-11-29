"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { CodeIcon, DownloadIcon, Maximize2Icon, WorkflowIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Tooltip } from "@/components/ui/tooltip";
import { ArtifactMessageContext } from "@/modules/artifacts/ui/artifact-card";
import { estimateDiagramHeight, type Diagram } from "../../blocks/diagram";
import { whenIdle } from "./idle";
import { BlockPlaceholder, type BlockViewProps } from "./lazy-block";
import { drawDiagram, drawnDiagram, readDiagramTheme, subscribeTheme, themeVersion } from "./mermaid";

/** The height a diagram reserves before it is drawn (no layout shift when it arrives), learned per text once drawn. */
const heights = new Map<string, number>();
const diagramHeight = (diagram: Diagram) => heights.get(diagram.text) ?? estimateDiagramHeight(diagram);

/**
 * A Mermaid diagram in an answer (CHAT_PARITY CP-09): drawn once the answer is written, in idle time, again when the
 * theme changes (the SVG is kept per text and colours). Its name for screen readers says what it is; "Voir le code"
 * shows the text it was drawn from (its text alternative, copyable); "Agrandir" and an SVG download. A diagram Mermaid
 * refuses stays code.
 */
export default function DiagramView({ data, children }: BlockViewProps<Diagram>) {
  const t = useTranslations("chat.blocks");
  const live = React.useContext(ArtifactMessageContext)?.live === true;
  // A theme change draws the page again (and so this diagram, in the new colours).
  React.useSyncExternalStore(subscribeTheme, themeVersion, () => 0);
  const theme = typeof document === "undefined" ? null : readDiagramTheme();
  const text = data.text;
  const key = `${theme?.signature}\u0000${text}`;
  // Already drawn with these colours (an answer drawn again, a conversation opened again): there at once.
  const ready = theme ? drawnDiagram(text, theme) : undefined;
  const [drawn, setDrawn] = React.useState<{ key: string; text: string; svg: string | null } | null>(null);
  const [showCode, setShowCode] = React.useState(false);
  const [enlarged, setEnlarged] = React.useState(false);
  const kind = t(`diagram.kind.${data.kind}`);
  const label = data.title ? t("diagram.labelTitled", { kind, title: data.title }) : t("diagram.label", { kind });

  React.useEffect(() => {
    if (live || !theme || ready !== undefined) return;
    let cancelled = false;
    const cancel = whenIdle(() => {
      void drawDiagram(text, theme).then((svg) => {
        if (!cancelled) setDrawn({ key, text, svg });
      });
    });
    return () => {
      cancelled = true;
      cancel();
    };
  }, [live, theme, ready, key, text]);

  // While the new colours are drawn, the diagram keeps its former ones (nothing flashes on a theme change).
  const svg = ready !== undefined ? ready : drawn?.key === key ? drawn.svg : drawn?.text === text && drawn.svg ? drawn.svg : undefined;
  if (svg === null) return <>{children}</>;

  function download() {
    if (!svg) return;
    const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `${(data.title || kind).replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "").toLowerCase() || "diagramme"}.svg`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1_000);
  }

  return (
    <figure className="my-4 overflow-hidden rounded-xl border bg-card" data-testid="diagram">
      <figcaption className="flex items-center gap-2 border-b py-1 pl-3 pr-1 text-xs text-muted-foreground">
        <WorkflowIcon className="size-3.5 shrink-0" />
        <span className="min-w-0 flex-1 truncate">{data.title ? `${kind} · ${data.title}` : kind}</span>
        <Button variant="ghost" size="sm" className="h-7 gap-1.5 px-2 text-xs" aria-pressed={showCode} onClick={() => setShowCode((v) => !v)}>
          <CodeIcon className="size-3.5" />
          {showCode ? t("diagram.showDiagram") : t("diagram.showCode")}
        </Button>
        <Tooltip content={t("diagram.enlarge")}>
          <Button variant="ghost" size="icon-sm" className="size-7" aria-label={t("diagram.enlarge")} disabled={!svg} onClick={() => setEnlarged(true)}>
            <Maximize2Icon className="size-3.5" />
          </Button>
        </Tooltip>
        <Tooltip content={t("diagram.download")}>
          <Button variant="ghost" size="icon-sm" className="size-7" aria-label={t("diagram.download")} disabled={!svg} onClick={download}>
            <DownloadIcon className="size-3.5" />
          </Button>
        </Tooltip>
      </figcaption>
      {showCode ? (
        <div className="px-3 [&>div]:my-3">{children}</div>
      ) : svg ? (
        <DiagramSvg svg={svg} label={label} heightOf={data.text} />
      ) : (
        <BlockPlaceholder height={diagramHeight(data)} label={t("diagram.drawing")} className="m-0 rounded-none bg-transparent" />
      )}
      <Dialog open={enlarged} onOpenChange={setEnlarged}>
        <DialogContent closeLabel={t("close")} className="max-h-[calc(100dvh-2rem)] max-w-[min(72rem,calc(100%-2rem))] grid-rows-[auto_minmax(0,1fr)]">
          <DialogTitle>{data.title || kind}</DialogTitle>
          {svg && enlarged ? <DiagramSvg svg={svg} label={label} large /> : null}
        </DialogContent>
      </Dialog>
    </figure>
  );
}

/**
 * The SVG Mermaid made (sanitised by it in strict mode: no script, no handler, no link), with an accessible name.
 * Mermaid's own markup is inserted as is; nothing of the model's text reaches the page unescaped.
 */
function DiagramSvg({ svg, label, large = false, heightOf }: { svg: string; label: string; large?: boolean; heightOf?: string }) {
  const ref = React.useRef<HTMLDivElement>(null);
  React.useLayoutEffect(() => {
    const element = ref.current?.querySelector("svg");
    if (!element) return;
    element.setAttribute("role", "img");
    element.setAttribute("aria-label", label);
    // Mermaid names the drawing by its own title element (aria-labelledby): ours says what it is, with that title.
    element.removeAttribute("aria-roledescription");
    element.removeAttribute("aria-labelledby");
    if (large) element.style.maxWidth = "none";
    if (heightOf !== undefined) heights.set(heightOf, ref.current!.offsetHeight);
  }, [svg, label, large, heightOf]);
  return (
    <div
      ref={ref}
      className={large ? "min-h-0 overflow-auto [&_svg]:mx-auto [&_svg]:h-auto [&_svg]:min-w-full" : "motion-fade overflow-x-auto p-4 [&_svg]:mx-auto [&_svg]:h-auto [&_svg]:max-w-full"}
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}
