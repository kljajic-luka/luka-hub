import { useId, useState, type Ref } from "react";
import { PixelBuddyCanvas } from "../mascot/PixelBuddyCanvas.tsx";
import type { PixelBuddyControls } from "../mascot/rig/renderer.ts";
import type { MascotManifestResponse, MascotState } from "../types.ts";
import { DEFAULT_MASCOT_MANIFEST } from "../utils/mascot.ts";

/**
 * Which tier draws the mascot. "auto" tries them in order: the pixel rig
 * (layered TS renderer, Rive-ready), a custom PNG strip, the built-in SVG.
 */
export type MascotRenderer = "auto" | "rig" | "strip" | "svg";

interface MascotSpriteProps {
  state: MascotState;
  size?: number;
  manifest?: MascotManifestResponse | null;
  previewUrl?: string | null;
  fpsOverride?: number;
  pixelatedOverride?: boolean;
  className?: string;
  /** Force a tier (Mascot Lab); the app uses "auto". */
  renderer?: MascotRenderer;
  /** Pixel rig only: force reduced motion on or off instead of the system setting. */
  reducedMotionOverride?: boolean;
  /** Pixel rig only: switch states without the minimum hold. */
  immediate?: boolean;
  /** Pixel rig only: boop, blink and gaze controls for the Lab. */
  rigControlsRef?: Ref<PixelBuddyControls | null>;
}

export function MascotSprite({
  state,
  size = 28,
  manifest,
  previewUrl,
  fpsOverride,
  pixelatedOverride,
  className = "",
  renderer = "auto",
  reducedMotionOverride,
  immediate,
  rigControlsRef
}: MascotSpriteProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const [rigUnavailable, setRigUnavailable] = useState(false);

  const assetInfo = manifest?.states?.[state];
  const useRig = !previewUrl && !rigUnavailable && (renderer === "auto" || renderer === "rig");
  if (useRig) {
    return (
      <PixelBuddyCanvas
        state={state}
        size={size}
        className={className}
        reducedMotion={reducedMotionOverride}
        immediate={immediate}
        controlsRef={rigControlsRef}
        onUnavailable={() => setRigUnavailable(true)}
      />
    );
  }

  const resolvedManifest = manifest?.manifest ?? DEFAULT_MASCOT_MANIFEST;
  const stateSpec = resolvedManifest.states?.[state];
  const frames = Math.max(1, stateSpec?.frames ?? resolvedManifest.frames ?? 6);
  const fps = Math.max(1, fpsOverride ?? stateSpec?.fps ?? resolvedManifest.fps ?? 8);
  const pixelated = pixelatedOverride ?? stateSpec?.pixelated ?? resolvedManifest.pixelated ?? true;

  const activeUrl = previewUrl || (renderer !== "svg" && assetInfo?.custom ? assetInfo.url : null);

  if (activeUrl && !imgFailed) {
    const durationSec = (frames / fps).toFixed(3);
    return (
      <span
        className={`relative inline-block shrink-0 overflow-hidden select-none ${className}`}
        style={{ width: size, height: size }}
        aria-hidden
      >
        <img
          src={activeUrl}
          alt=""
          draggable={false}
          onError={() => setImgFailed(true)}
          style={{
            width: `${frames * 100}%`,
            height: "100%",
            maxWidth: "none",
            display: "block",
            imageRendering: pixelated ? "pixelated" : "auto",
            animation: `mascot-strip-play ${durationSec}s steps(${frames}, end) infinite`
          }}
        />
      </span>
    );
  }

  return <ObsidianSootSpriteSvg state={state} size={size} className={className} />;
}

function ObsidianSootSpriteSvg({
  state,
  size,
  className
}: {
  state: MascotState;
  size: number;
  className?: string;
}) {
  const uid = useId().replace(/:/g, "");
  const gradId = `sootBodyGrad-${uid}`;
  const glowId = `sootGlow-${uid}`;
  const bodyAnim =
    state === "celebrating"
      ? "mascot-bounce"
      : state === "dizzy"
        ? "mascot-wobble"
        : "mascot-float";

  const isTyping = state === "typing";
  const isTerminal = state === "terminal";
  const isSearching = state === "searching";
  const isThinking = state === "thinking";
  const isWaiting = state === "waiting";
  const isCelebrating = state === "celebrating";
  const isDizzy = state === "dizzy";

  return (
    <span
      className={`relative inline-flex shrink-0 items-center justify-center select-none ${className}`}
      style={{ width: size, height: size }}
      aria-hidden
    >
      <svg
        viewBox="0 0 48 48"
        width={size}
        height={size}
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="overflow-visible"
      >
        <defs>
          <radialGradient id={gradId} cx="42%" cy="32%" r="68%">
            <stop offset="0%" stopColor="#26262f" />
            <stop offset="62%" stopColor="#141419" />
            <stop offset="100%" stopColor="#09090c" />
          </radialGradient>
          <filter id={glowId} x="-30%" y="-30%" width="160%" height="160%">
            <feDropShadow dx="0" dy="0" stdDeviation="1.4" floodColor="#8b8cff" floodOpacity="0.45" />
          </filter>
        </defs>

        {/* Ground shadow */}
        <ellipse
          cx="24"
          cy="43.5"
          rx={isCelebrating ? 9 : 12}
          ry="2.2"
          fill="#000000"
          opacity={isCelebrating ? 0.22 : 0.35}
        />

        <g className={bodyAnim}>
          {/* Fuzzy soot-sprite silhouette */}
          <path
            d="M24 9.5 C26.4 7.5 29.2 8.2 29.8 11 C32.8 9.9 35.4 12 34.8 14.8 C37.8 15.2 39.2 18.2 37.4 20.6 C39.8 22.8 39.2 26.2 36.6 27.6 C38 30.4 36.2 33.4 33.4 33.8 C33.8 36.6 31.2 38.6 28.4 37.6 C27.2 40 24.4 40.4 22.8 38.4 C20.4 40.2 17.4 39.2 17 36.4 C14.2 36.8 12.2 34.4 13.2 31.8 C10.4 30.8 9.6 27.6 11.4 25.4 C9.2 23.2 10 19.6 12.8 18.6 C11.4 15.8 13.4 12.8 16.4 13.2 C16.4 10.4 19.2 8.6 21.8 10.2 C22.5 8.8 23.4 9 24 9.5 Z"
            fill={`url(#${gradId})`}
            stroke="rgba(139, 140, 255, 0.38)"
            strokeWidth="1.05"
          />

          {/* Subtle top iris rim highlight */}
          <path
            d="M16.5 14.2 C19.5 11.6 28.5 11.6 31.5 14.2"
            stroke="rgba(180, 181, 255, 0.35)"
            strokeWidth="1.2"
            strokeLinecap="round"
          />

          {/* Eyes */}
          {isCelebrating ? (
            <g stroke="#4ade80" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
              <path d="M16.2 23.5 Q18.8 20.4 21.4 23.5" />
              <path d="M26.6 23.5 Q29.2 20.4 31.8 23.5" />
            </g>
          ) : isDizzy ? (
            <g stroke="#f87171" strokeWidth="1.8" strokeLinecap="round">
              <path d="M16.5 21.2 L20.8 25.5 M20.8 21.2 L16.5 25.5" />
              <path d="M27.2 21.2 L31.5 25.5 M31.5 21.2 L27.2 25.5" />
            </g>
          ) : isWaiting ? (
            <g filter={`url(#${glowId})`}>
              <path d="M16.2 23.4 Q18.8 24.4 21.4 23.4" stroke="#8b8cff" strokeWidth="2.2" strokeLinecap="round" />
              <path d="M26.6 23.4 Q29.2 24.4 31.8 23.4" stroke="#8b8cff" strokeWidth="2.2" strokeLinecap="round" />
            </g>
          ) : (
            <g className="mascot-blink" filter={`url(#${glowId})`}>
              <ellipse
                cx={isThinking ? 19.6 : isSearching ? 17.8 : 18.8}
                cy={isThinking ? 22.3 : 23.2}
                rx="2.35"
                ry={isSearching ? 2.75 : 2.9}
                fill="#8b8cff"
              />
              <ellipse
                cx={isThinking ? 30 : isSearching ? 28.2 : 29.2}
                cy={isThinking ? 22.3 : 23.2}
                rx="2.35"
                ry={isSearching ? 2.75 : 2.9}
                fill="#8b8cff"
              />
              <circle cx={isThinking ? 20.2 : 19.4} cy={isThinking ? 21.3 : 22.2} r="0.85" fill="#ededef" />
              <circle cx={isThinking ? 30.6 : 29.8} cy={isThinking ? 21.3 : 22.2} r="0.85" fill="#ededef" />
            </g>
          )}

          {/* Terminal safety visor */}
          {isTerminal && (
            <rect
              x="14.2"
              y="19.6"
              width="19.6"
              height="6.8"
              rx="3.2"
              fill="rgba(139, 140, 255, 0.16)"
              stroke="#b4b5ff"
              strokeWidth="1.1"
            />
          )}

          {/* Hands & State Props */}
          {isTyping ? (
            <>
              <rect x="13" y="34.5" width="22" height="3.2" rx="1.6" fill="#23232c" stroke="rgba(139,140,255,0.45)" strokeWidth="0.9" />
              <circle cx="17" cy="33.5" r="2.5" fill="#18181f" stroke="rgba(139,140,255,0.45)" strokeWidth="0.9" className="mascot-tap-l" />
              <circle cx="31" cy="33.5" r="2.5" fill="#18181f" stroke="rgba(139,140,255,0.45)" strokeWidth="0.9" className="mascot-tap-r" />
            </>
          ) : isCelebrating ? (
            <>
              <circle cx="9.8" cy="21" r="2.6" fill="#18181f" stroke="rgba(74,222,128,0.65)" strokeWidth="1" />
              <circle cx="38.2" cy="21" r="2.6" fill="#18181f" stroke="rgba(74,222,128,0.65)" strokeWidth="1" />
              <path d="M11 10 L12.2 12.6 L14.8 13.8 L12.2 15 L11 17.6 L9.8 15 L7.2 13.8 L9.8 12.6 Z" fill="#4ade80" className="mascot-spark" />
              <path d="M37 8.5 L38 10.6 L40.1 11.6 L38 12.6 L37 14.7 L36 12.6 L33.9 11.6 L36 10.6 Z" fill="#8b8cff" className="mascot-spark" />
            </>
          ) : isSearching ? (
            <>
              <circle cx="11.5" cy="29.5" r="2.3" fill="#18181f" stroke="rgba(139,140,255,0.4)" strokeWidth="0.9" />
              <g transform="translate(31, 25)">
                <line x1="5.2" y1="5.2" x2="9.2" y2="9.2" stroke="#b4b5ff" strokeWidth="1.9" strokeLinecap="round" />
                <circle cx="3" cy="3" r="4.2" fill="rgba(139,140,255,0.16)" stroke="#b4b5ff" strokeWidth="1.4" />
              </g>
            </>
          ) : isWaiting ? (
            <>
              <circle cx="11.5" cy="29.5" r="2.3" fill="#18181f" stroke="rgba(139,140,255,0.4)" strokeWidth="0.9" />
              <g transform="translate(32.5, 27)">
                <rect x="0" y="2" width="7.2" height="7" rx="1.6" fill="#2a2a33" stroke="#f5b544" strokeWidth="1" />
                <path d="M7.2 3.5 C9.2 3.5 9.2 7 7.2 7" stroke="#f5b544" strokeWidth="1" fill="none" />
                <path d="M2.2 0 Q3 -2 2.2 -4" stroke="#ededef" strokeOpacity="0.65" strokeWidth="1" strokeLinecap="round" className="mascot-steam" />
                <path d="M5 0.4 Q5.8 -1.6 5 -3.6" stroke="#ededef" strokeOpacity="0.55" strokeWidth="1" strokeLinecap="round" className="mascot-steam" />
              </g>
            </>
          ) : isTerminal ? (
            <>
              <circle cx="10.8" cy="29" r="2.4" fill="#18181f" stroke="rgba(139,140,255,0.45)" strokeWidth="0.9" />
              <circle cx="37.2" cy="29" r="2.4" fill="#18181f" stroke="rgba(139,140,255,0.45)" strokeWidth="0.9" />
              <circle cx="40.5" cy="14" r="1.5" fill="#4ade80" className="mascot-spark" />
              <circle cx="8" cy="15.5" r="1.2" fill="#8b8cff" className="mascot-spark" />
            </>
          ) : isThinking ? (
            <>
              <circle cx="11" cy="29.5" r="2.3" fill="#18181f" stroke="rgba(139,140,255,0.4)" strokeWidth="0.9" />
              <circle cx="29.5" cy="29.8" r="2.3" fill="#18181f" stroke="rgba(139,140,255,0.4)" strokeWidth="0.9" />
              <circle cx="24" cy="5.5" r="2" fill="#8b8cff" className="mascot-orbit" />
            </>
          ) : isDizzy ? (
            <>
              <circle cx="10.5" cy="30.5" r="2.3" fill="#18181f" stroke="rgba(248,113,113,0.5)" strokeWidth="0.9" />
              <circle cx="37.5" cy="30.5" r="2.3" fill="#18181f" stroke="rgba(248,113,113,0.5)" strokeWidth="0.9" />
              <path d="M38.5 11.5 C38.5 11.5 41 15 41 16.5 A2.5 2.5 0 1 1 36 16.5 C36 15 38.5 11.5 38.5 11.5 Z" fill="#60a5fa" opacity="0.85" />
            </>
          ) : (
            <>
              <circle cx="10.8" cy="29.8" r="2.3" fill="#18181f" stroke="rgba(139,140,255,0.4)" strokeWidth="0.9" />
              <circle cx="37.2" cy="29.8" r="2.3" fill="#18181f" stroke="rgba(139,140,255,0.4)" strokeWidth="0.9" />
            </>
          )}
        </g>
      </svg>
    </span>
  );
}
