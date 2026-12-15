import { DraftDestinationDialog, type DestinationPromptState } from "../../components/composer/DraftDestinationDialog.tsx";
import { HeavySendDialog, MobileUploadConfirmDialog, type HeavySendPromptState, type MobileUploadPromptState } from "../../components/composer/AttachmentReviewDialogs.tsx";
import type { RefObject, SetStateAction } from "react";
import type { AttachmentIntakeSource } from "../../utils/attachmentIntake.ts";

interface AttachmentInputsProps {
  destinationPrompt: DestinationPromptState | null;
  attachmentsEnabled: boolean;
  heavySendPrompt: HeavySendPromptState | null;
  mobileUploadPrompt: MobileUploadPromptState | null;
  photosInputRef: RefObject<HTMLInputElement | null>;
  setMissingBytesKey: (value: SetStateAction<string | null>) => void;
  attachmentStripKey: string;
  enqueuePickedFiles: (files: readonly File[], source: AttachmentIntakeSource) => void;
  cameraInputRef: RefObject<HTMLInputElement | null>;
  filesInputRef: RefObject<HTMLInputElement | null>;
  reselectInputRef: RefObject<HTMLInputElement | null>;
  reselectItemIdRef: RefObject<string | null>;
  handleReselectFile: (clientItemId: string, file: File) => void;
}

export function AttachmentInputs({ destinationPrompt, attachmentsEnabled, heavySendPrompt, mobileUploadPrompt, photosInputRef, setMissingBytesKey, attachmentStripKey, enqueuePickedFiles, cameraInputRef, filesInputRef, reselectInputRef, reselectItemIdRef, handleReselectFile }: AttachmentInputsProps) {
  return (
    <>
      <DraftDestinationDialog prompt={destinationPrompt} />
      {attachmentsEnabled && (
        <>
          <HeavySendDialog prompt={heavySendPrompt} />
          <MobileUploadConfirmDialog prompt={mobileUploadPrompt} />
        </>
      )}
      {attachmentsEnabled && (
        <div className="hidden" aria-hidden>
          <input
            ref={photosInputRef}
            type="file"
            accept="image/*"
            multiple
            data-attachment-input="photos"
            onChange={(e) => {
              const picked = Array.from(e.currentTarget.files ?? []);
              e.currentTarget.value = "";
              if (picked.length > 0) {
                setMissingBytesKey((cur) => (cur === attachmentStripKey ? null : cur));
                enqueuePickedFiles(picked, "photos");
              }
            }}
          />
          <input
            ref={cameraInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            data-attachment-input="camera"
            onChange={(e) => {
              const picked = Array.from(e.currentTarget.files ?? []);
              e.currentTarget.value = "";
              if (picked.length > 0) {
                setMissingBytesKey((cur) => (cur === attachmentStripKey ? null : cur));
                enqueuePickedFiles(picked, "camera");
              }
            }}
          />
          <input
            ref={filesInputRef}
            type="file"
            multiple
            data-attachment-input="files"
            onChange={(e) => {
              const picked = Array.from(e.currentTarget.files ?? []);
              e.currentTarget.value = "";
              if (picked.length > 0) {
                setMissingBytesKey((cur) => (cur === attachmentStripKey ? null : cur));
                enqueuePickedFiles(picked, "files");
              }
            }}
          />
          <input
            ref={reselectInputRef}
            type="file"
            data-attachment-input="reselect"
            onChange={(e) => {
              const picked = e.currentTarget.files?.[0] ?? null;
              e.currentTarget.value = "";
              const targetItemId = reselectItemIdRef.current;
              reselectItemIdRef.current = null;
              if (picked && targetItemId) {
                handleReselectFile(targetItemId, picked);
              }
            }}
          />
        </div>
      )}
    </>
  );
}
