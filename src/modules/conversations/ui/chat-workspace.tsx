"use client";

import * as React from "react";
import type { ArtifactVersion } from "@/modules/artifacts/parse";
import type { PassageRange } from "@/modules/artifacts/edit";
import { ArtifactPanel } from "@/modules/artifacts/ui/artifact-panel";
import { ArtifactWorkspace, useStoredWidth } from "@/modules/artifacts/ui/artifact-workspace";

/**
 * The workspace on the right of the conversation (CHAT_PARITY 14.3): the open artifact's panel and the
 * column's width, kept on this device. Mounted with the chat page (the width lives as long as the page) and
 * drawn only while an artifact is open. Memoised with stable callbacks: typing, the header or a scroll do not
 * draw the panel again; dragging its edge draws this part only.
 */
export const ChatWorkspace = React.memo(function ChatWorkspace({
  versions,
  version,
  onVersion,
  onClose,
  onSave,
  onEditPassage,
  canEdit,
  updating,
}: {
  /** The open artifact's versions; nothing is shown without them. */
  versions: ArtifactVersion[] | undefined;
  version: number | null;
  onVersion: (version: number) => void;
  onClose: () => void;
  onSave: (artifact: ArtifactVersion, body: string, restoring?: number) => Promise<boolean>;
  onEditPassage: (artifact: ArtifactVersion, range: PassageRange, request: string) => Promise<boolean>;
  canEdit: boolean;
  updating: boolean;
}) {
  const [width, setWidth] = useStoredWidth();
  if (!versions?.length) return null;
  return (
    <ArtifactWorkspace
      width={width}
      onWidth={setWidth}
      onClose={onClose}
      panel={
        <ArtifactPanel
          versions={versions}
          version={version}
          onVersion={onVersion}
          onClose={onClose}
          onSave={onSave}
          onEditPassage={onEditPassage}
          canEdit={canEdit}
          updating={updating}
        />
      }
    />
  );
});
