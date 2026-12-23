"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { UploadIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/form";
import { DOCUMENT_ACCEPT } from "@/modules/documents/file-types";
import { uploadMemoryDocument } from "./upload-document";

/** Adds documents to a memory. The server reads and indexes them after the upload (status shown in the list). */
export function DocumentUploader({
  spaceId,
  onUploaded,
  variant = "outline",
}: {
  spaceId: string;
  onUploaded?: () => void;
  variant?: "outline" | "default" | "brand";
}) {
  const t = useTranslations("memory");
  const input = React.useRef<HTMLInputElement>(null);
  const [busy, setBusy] = React.useState(false);

  async function upload(files: FileList | null) {
    if (!files?.length) return;
    setBusy(true);
    for (const file of Array.from(files)) {
      const sent = await uploadMemoryDocument(spaceId, file);
      if (!sent.ok) {
        toast.error(t(`uploadErrors.${sent.error}`, { name: file.name }));
        continue;
      }
      toast.success(t("uploaded", { name: file.name }));
    }
    setBusy(false);
    onUploaded?.();
  }

  return (
    <>
      <Button variant={variant} onClick={() => input.current?.click()} disabled={busy}>
        {busy ? <Spinner /> : <UploadIcon />}
        {t("addDocument")}
      </Button>
      <input
        ref={input}
        type="file"
        multiple
        accept={DOCUMENT_ACCEPT}
        className="hidden"
        data-testid="memory-document-input"
        onChange={(e) => {
          void upload(e.target.files);
          e.target.value = "";
        }}
      />
    </>
  );
}
