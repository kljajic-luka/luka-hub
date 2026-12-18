import { useState } from "react";
import { copyToClipboard } from "../utils/format.ts";
import { copyStats } from "../utils/copyPayload.ts";

export function CopyPayload({ text }: { text: string }) {
  const [result, setResult] = useState<"idle" | "copied" | "manual">("idle");
  const { lines, characters, excerpt } = copyStats(text);
  const unit = lines === 1 ? "line" : "lines";
  const copy = async () => {
    setResult(await copyToClipboard(text) ? "copied" : "manual");
  };
  return <div className="jade-copy">
    <div className="jade-copy-actions"><small>{characters} characters</small>
      <button type="button" onClick={() => void copy()}>{result === "copied" ? "Copied" : "Copy all"} {lines} {unit}</button>
    </div>
    <span role="status">{result === "copied" ? excerpt : result === "manual" ? "Clipboard unavailable. Select and copy the original text." : ""}</span>
    {result === "manual" && <textarea ref={el => { if (el) { el.focus(); el.select(); } }}
      aria-label="Original text for manual copy" readOnly value={text} />}
  </div>;
}
