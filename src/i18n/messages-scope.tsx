"use client";

import * as React from "react";
import { NextIntlClientProvider, useLocale, useMessages } from "next-intl";

type Messages = ReturnType<typeof useMessages>;

/**
 * A part of the member app adds its own message namespaces to the ones its frame gives (client-namespaces.ts,
 * "member/…"): the frame's messages are sent once with the first page, a part's with that part, and a page
 * never carries every part's. The other settings (time zone, formats) come from the provider above.
 */
export function MessagesScope({ messages, children }: { messages: Partial<Messages>; children: React.ReactNode }) {
  const frame = useMessages();
  const locale = useLocale();
  const all = React.useMemo(() => ({ ...frame, ...messages }) as Messages, [frame, messages]);
  return (
    <NextIntlClientProvider locale={locale} messages={all}>
      {children}
    </NextIntlClientProvider>
  );
}
