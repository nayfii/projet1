import "server-only";
import { getMessages } from "next-intl/server";
import { CLIENT_NAMESPACES, pickMessages, type ClientArea } from "./client-namespaces";

/**
 * The messages a part of the app gives its client components, for its layout's
 * `<NextIntlClientProvider messages={await clientMessages("member")}>` (see client-namespaces.ts).
 * Server components keep reading the whole catalogue (`getTranslations`): nothing of it is sent.
 */
export async function clientMessages(area: ClientArea) {
  return pickMessages((await getMessages()) as Parameters<typeof pickMessages>[0], CLIENT_NAMESPACES[area]);
}
