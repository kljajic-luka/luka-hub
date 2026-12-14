import {
  selectedImageMode,
  selectedImageSize,
  type AttachmentDraftSelection,
  type AttachmentImageSize,
  type AttachmentPictureMode,
  type AttachmentPreviewBlock
} from "@luka-ai-hub/core/attachments";
import { Loader2 } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { fetchAttachmentPictureBlob } from "../../api.ts";
import { openHubPicture, pictureSizeChoices, type HubPicture } from "../../utils/attachmentPictures.ts";
import { formatTileBytes } from "../../utils/attachmentTileStrip.ts";
import { formatTokensShort } from "../../utils/cacheState.ts";
import { ZoomPicture } from "./ZoomPicture.tsx";

export interface PictureScope {
  workspaceId: string;
  threadId?: string | null;
}

interface HubPictureState {
  picture: HubPicture | null;
  error: string | null;
  loading: boolean;
  /** It cannot be opened, not here and not later. */
  hopeless?: boolean;
}

/**
 * A picture the hub made, decoded and ready to show. The one before stays until the next is
 * ready, so nothing jumps. Its address is released when it is replaced or the view closes.
 */
function useHubPicture(attachmentId: string | null, what: "thumbnail" | AttachmentImageSize, scope: PictureScope | null): HubPictureState {
  const [state, setState] = useState<HubPictureState>({ picture: null, error: null, loading: Boolean(attachmentId && scope) });
  const workspaceId = scope?.workspaceId;
  const threadId = scope?.threadId ?? null;
  useEffect(() => {
    if (!attachmentId || !workspaceId) return;
    setState((prev) => ({ ...prev, error: null, loading: true }));
    return openHubPicture(
      (signal) => fetchAttachmentPictureBlob(attachmentId, what, { workspaceId, threadId }, signal),
      (picture) => setState({ picture, error: null, loading: false }),
      (error, hopeless) => setState({ picture: null, error, loading: false, hopeless })
    );
  }, [attachmentId, what, workspaceId, threadId]);
  return state;
}

/**
 * The small picture on a tile or a sent file: at once from the file on this device where the
 * browser can open it, then the hub's own copy in the same place. Until then `children` show.
 */
export function PictureThumb({ localUrl, attachmentId, scope, children }: {
  localUrl?: string | null;
  /** Null until the hub has the file and it may be read. */
  attachmentId: string | null;
  scope: PictureScope | null;
  children: ReactNode;
}) {
  const { picture, hopeless } = useHubPicture(attachmentId, "thumbnail", scope);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  // A browser draws half a file as an empty picture. The hub knows better.
  const local = localUrl && localUrl !== failedUrl && !hopeless ? localUrl : null;
  const src = picture?.url ?? local;
  if (!src) return children;
  return (
    <img
      src={src}
      data-thumb={picture ? "hub" : "local"}
      alt=""
      decoding={picture ? "sync" : "async"}
      draggable={false}
      onError={() => {
        if (!picture) setFailedUrl(localUrl ?? null);
      }}
      className="att-thumb-image"
    />
  );
}

const Waiting = ({ children }: { children: ReactNode }) => (
  <span role="status" className="att-picture-wait">
    <Loader2 aria-hidden className="h-4 w-4 motion-safe:animate-spin" />
    {children}
  </span>
);

/**
 * The original where the browser can show it. Where it cannot (HEIC outside Safari, or a file too
 * large to fetch just for a look), the hub's copy at full size, and a line that says so.
 */
export function OriginalPicture({ url, why, attachmentId, filename, scope, onCannotShow }: {
  /** The original on this device, or fetched. */
  url: string | null;
  /** Why the copy is shown instead. */
  why?: string;
  attachmentId: string | null;
  filename: string;
  scope: PictureScope | null;
  onCannotShow?: () => void;
}) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const original = url && url !== failedUrl ? url : null;
  const copy = useHubPicture(original ? null : attachmentId, "original", scope);
  if (original) {
    return (
      <ZoomPicture
        key={original}
        url={original}
        alt={filename}
        onError={() => {
          setFailedUrl(original);
          onCannotShow?.();
        }}
      />
    );
  }
  if (copy.picture) {
    return (
      <div className="att-picture-stack">
        <ZoomPicture key={copy.picture.url} url={copy.picture.url} alt={filename} />
        <p data-original-copy className="att-picture-caption">
          {why ?? "This browser cannot show this kind of picture."} This is the hub&apos;s copy, {copy.picture.width} × {copy.picture.height}.
        </p>
      </div>
    );
  }
  if (copy.loading && attachmentId && scope) return <Waiting>Opening picture…</Waiting>;
  return (
    <p role={copy.error ? "alert" : undefined} className="px-4 text-center text-ui text-fg-2">
      {copy.error ?? "The picture can be shown once it is uploaded."}
    </p>
  );
}

/**
 * The hub's copy for a model, with what was done to it. No agent gets it yet, and that is the
 * first thing it says.
 */
export function PreparedPicture({
  block,
  selection,
  scope,
  engineLabel = "Agent",
  canToggleMode = false,
  onSize,
  onSelectMode
}: {
  block: AttachmentPreviewBlock;
  selection: AttachmentDraftSelection | null | undefined;
  scope: PictureScope | null;
  engineLabel?: string;
  canToggleMode?: boolean;
  onSize: (size: AttachmentImageSize) => void;
  onSelectMode?: (mode: AttachmentPictureMode) => void;
}) {
  const chosen = selectedImageSize(selection);
  const currentMode = selectedImageMode(selection);
  const isNative = block.imageDelivery === "native";
  const { picture, error, loading } = useHubPicture(block.attachmentId, chosen, scope);
  const choices = pictureSizeChoices(block.image, chosen, {
    engine: block.image?.engine,
    visionTier: block.image?.visionTier,
    showTokens: isNative
  });
  const modeChoices: Array<{ mode: AttachmentPictureMode; label: string }> = [
    { mode: "auto", label: "Picture and text" },
    { mode: "vision", label: "Picture only" },
    { mode: "ocr", label: "Text only" }
  ];
  return (
    <section
      data-prepared-picture
      aria-label={isNative ? `Copy sent to ${engineLabel}` : "Prepared copy"}
      className="att-prepared"
    >
      <div className="att-prepared-head">
        <div className="min-w-0">
          <p className="text-meta font-medium text-fg">
            {isNative ? `Copy sent to ${engineLabel}` : "Prepared copy, not sent"}
          </p>
          <p data-prepared-facts role="status" className="text-caption text-fg-3">
            {picture
              ? `${picture.width} × ${picture.height} · ${picture.type} · ${formatTileBytes(picture.bytes)} · no location or camera data`
              : (error ?? "Preparing the copy…")}
          </p>
        </div>
        {choices.length > 0 && (
          <div role="group" aria-label="Size of the copy" className="att-sizes">
            {choices.map((choice) => {
              const tokenText =
                choice.estimatedTokens !== undefined ? `~${formatTokensShort(choice.estimatedTokens)}` : null;
              return (
                <button
                  key={choice.size}
                  type="button"
                  data-picture-size={choice.size}
                  aria-pressed={choice.size === chosen}
                  aria-label={
                    tokenText
                      ? `${choice.label}, ${choice.width} by ${choice.height} pixels, about ${formatTokensShort(choice.estimatedTokens!)} tokens`
                      : `${choice.label}, ${choice.width} by ${choice.height} pixels`
                  }
                  onClick={() => {
                    if (choice.size !== chosen) onSize(choice.size);
                  }}
                  className="att-page"
                >
                  {tokenText ? `${choice.label} · ${tokenText}` : choice.label}
                </button>
              );
            })}
          </div>
        )}
      </div>
      {canToggleMode && onSelectMode && (
        <div role="group" aria-label="Picture delivery mode" className="att-picture-modes">
          {modeChoices.map((option) => (
            <button
              key={option.mode}
              type="button"
              data-picture-mode={option.mode}
              aria-pressed={currentMode === option.mode}
              onClick={() => {
                if (currentMode !== option.mode) onSelectMode(option.mode);
              }}
              className="att-page"
            >
              {option.label}
            </button>
          ))}
        </div>
      )}
      <div className="att-prepared-view" aria-busy={loading || undefined}>
        {picture ? (
          <ZoomPicture
            url={picture.url}
            alt={`${isNative ? `Copy sent to ${engineLabel}` : "Prepared copy"} of ${block.filename}`}
          />
        ) : (
          loading && <Waiting>Preparing…</Waiting>
        )}
      </div>
      <p className="text-caption text-fg-3">
        {isNative
          ? block.image?.imageTokens
            ? `Sent upright without metadata (~${formatTokensShort(block.image.imageTokens)} tokens, est.).`
            : block.image?.imageTokensUnknown
              ? "Sent upright without location or camera metadata. Picture token cost is not known for this model."
              : "Sent upright without location or camera metadata."
          : block.image?.pictureOmittedReason || `${engineLabel} cannot get pictures from the hub yet.`}
      </p>
    </section>
  );
}
