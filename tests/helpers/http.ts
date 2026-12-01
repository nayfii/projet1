/**
 * A form posted the way a browser posts it: encoded once, with its length declared (`content-length`). The upload
 * routes read that length before the body and refuse a form without one (src/lib/upload-size.ts); a `Request` built
 * straight from a `FormData` declares none.
 */
export async function formRequest(url: string, form: FormData, headers: Record<string, string> = {}): Promise<Request> {
  const encoded = new Response(form);
  const body = new Uint8Array(await encoded.arrayBuffer());
  return new Request(url, {
    method: "POST",
    body,
    headers: { "content-type": encoded.headers.get("content-type") ?? "multipart/form-data", "content-length": String(body.byteLength), ...headers },
  });
}

/**
 * A request whose body records whether anything read it: a route that refuses on the declared length must answer
 * without pulling a byte. `length` is the declared length (none when null).
 */
export function watchedRequest(url: string, length: number | null, size = 1024): { request: Request; read: () => boolean } {
  let pulled = false;
  // No queue to fill ahead (highWaterMark 0): `pull` runs only when someone reads the body.
  const body = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        pulled = true;
        controller.enqueue(new Uint8Array(size));
        controller.close();
      },
    },
    { highWaterMark: 0 },
  );
  const headers: Record<string, string> = { "content-type": "multipart/form-data; boundary=----cendr-test" };
  if (length !== null) headers["content-length"] = String(length);
  const request = new Request(url, { method: "POST", body, headers, duplex: "half" } as RequestInit);
  return { request, read: () => pulled };
}
