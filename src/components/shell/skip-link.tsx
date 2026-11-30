"use client";

/**
 * "Aller au contenu": the first stop of the keyboard on every page with a menu (WCAG 2.4.1). Hidden until it has the
 * focus; Enter moves the focus to the page's content, past the menu's links. No motion: it answers a key press.
 */
export function SkipLink({ label, target }: { label: string; target: string }) {
  return (
    <a
      href={`#${target}`}
      onClick={(e) => {
        const content = document.getElementById(target);
        if (!content) return;
        e.preventDefault();
        content.focus();
      }}
      className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[60] focus:rounded-full focus:bg-primary focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-primary-foreground"
    >
      {label}
    </a>
  );
}
