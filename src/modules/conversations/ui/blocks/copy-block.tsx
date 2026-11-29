"use client";

import * as React from "react";
import { CheckIcon, CopyIcon, FileTextIcon, MailIcon, MessageCircleIcon, Share2Icon, SparklesIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import type { CopyKind } from "../../blocks/registry";

const FIELD_SIZING = typeof CSS !== "undefined" && CSS.supports("field-sizing", "content");
const COPY_ICONS: Record<CopyKind, typeof MailIcon> = { email: MailIcon, message: MessageCircleIcon, linkedin: Share2Icon, prompt: SparklesIcon, text: FileTextIcon };

/**
 * Content meant to leave the conversation (an email, a WhatsApp message, a LinkedIn post, a prompt):
 * a clean card, editable in place, copied in one click. What is copied is what the person sees,
 * edits included. The answer itself is not changed.
 */
export function CopyBlock({ kind, text }: { kind: CopyKind; text: string }) {
  const t = useTranslations("chat.copyBlock");
  const [value, setValue] = React.useState(text);
  const [copied, setCopied] = React.useState(false);
  const area = React.useRef<HTMLTextAreaElement>(null);
  // The model is still writing: follow its text until the person edits it.
  const [edited, setEdited] = React.useState(false);
  if (!edited && value !== text) setValue(text);
  // Sized to its text by CSS (`field-sizing`), already in the server's HTML: measuring it after hydration made the
  // card grow under the page's first paint (a layout shift, PERFORMANCE_BASELINE §7.9). Measured only where the
  // browser cannot size a field to its content.
  React.useLayoutEffect(() => {
    const el = area.current;
    if (!el || FIELD_SIZING) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [value]);
  const Icon = COPY_ICONS[kind];
  return (
    <div className="my-4 overflow-hidden rounded-xl border bg-card" data-testid="copy-block">
      <div className="flex items-center justify-between gap-2 border-b px-3.5 py-2">
        <span className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
          <Icon className="size-3.5" />
          {t(`kind.${kind}`)}
          {edited ? <span className="font-normal">· {t("edited")}</span> : null}
        </span>
        <button
          type="button"
          onClick={async () => {
            await navigator.clipboard.writeText(value);
            setCopied(true);
            setTimeout(() => setCopied(false), 1600);
          }}
          className={cn(
            "inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors",
            copied ? "bg-success/15 text-success" : "bg-muted text-foreground hover:bg-accent",
          )}
        >
          {copied ? <CheckIcon className="motion-pop size-3.5" /> : <CopyIcon className="size-3.5" />}
          {copied ? t("copied") : t("copy")}
        </button>
      </div>
      <textarea
        ref={area}
        value={value}
        onChange={(e) => {
          setEdited(true);
          setValue(e.target.value);
        }}
        aria-label={t(`kind.${kind}`)}
        spellCheck
        className="block w-full resize-none [field-sizing:content] bg-transparent px-3.5 py-3 text-[14.5px] leading-relaxed outline-none"
      />
    </div>
  );
}
