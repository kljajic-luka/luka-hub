import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Markdown } from "../src/components/Markdown.tsx";
import { findOutput, isOutputPathText, outputTarget } from "../src/utils/outputLinks.ts";

const RUN = "849a1642-9ca6-4108-9345-5398aa332711";
const DIR = `/Users/me/hub/.hub/runs/${RUN}/outputs`;
const target = { runId: RUN, relPath: "Plan/S1.md" };

/** The names of the file buttons a reply shows, on the live renderer and the plain one. */
function chips(source: string) {
  const [live, plain] = [{ turnId: "turn" }, {}].map((props) =>
    [...renderToStaticMarkup(createElement(Markdown, { ...props, onOpenWorkspaceFile: () => {}, children: source }))
      .matchAll(/<button[^>]*title="Open ([^"]*)"[^>]*>.*?<span>(.*?)<\/span>/g)].map((m) => [m[2], m[1]!.replace(/.*outputs\//, "")]));
  expect(live).toEqual(plain);
  return live;
}

describe("a path into a run's outputs", () => {
  it("names the run and the file, from every way a reply writes it", () => {
    for (const path of [`${DIR}/Plan/S1.md`, `.hub/runs/${RUN}/outputs/Plan/S1.md`, `./.hub/runs/${RUN}/outputs/Plan/S1.md`, `${DIR}/Plan/S1.md:12`, `${DIR}/Plan/S1.md:12-20`]) {
      expect(outputTarget(path), path).toEqual(target);
    }
    for (const path of ["docs/a.md", `/Users/me/.hub/runs/${RUN}/notes.md`, `/Users/me/.hub/runs/${RUN}/outputs/`, ".hub/runs/../outputs/a.md", `x.hub/runs/${RUN}/outputs/a.md`]) {
      expect(outputTarget(path), path).toBeNull();
    }
  });

  it("is a button for a file URL, a full path, a hub path and inline code", () => {
    expect(chips([
      `[**Open it**](file://${DIR}/Start-Here.html)`, `[Zip](file://${DIR}/Handoff.zip)`, `[Prompt](file://${DIR}/Plan/S1.md)`,
      `[Home](<${DIR}/shots/home 12.png>)`, `[Clip](.hub/runs/${RUN}/outputs/clip.mp4)`, `\`${DIR}/study-3.html\``
    ].join(" and "))).toEqual([
      ["Open it", "Start-Here.html"], ["Zip", "Handoff.zip"], ["Prompt", "Plan/S1.md"],
      ["Home", "shots/home 12.png"], ["Clip", "clip.mp4"], ["study-3.html", "study-3.html"]
    ]);
  });

  it("leaves web addresses, commands, patterns and folders alone", () => {
    expect(chips([`[Site](https://example.com/.hub/runs/${RUN}/outputs/a.html)`, `[Other](//example.com/.hub/runs/${RUN}/outputs/a.html)`,
      `\`open ${DIR}/a.html\``, `\`${DIR}/*.png\``, `\`${DIR}/shots\``, "`.hub/runs/<run>/outputs/<path>`"].join(" and "))).toEqual([]);
    expect(isOutputPathText(`${DIR}/home 12.png`)).toBe(true);
  });
});

describe("opening it", () => {
  afterEach(() => vi.unstubAllGlobals());
  const answer = (outputs: unknown[], status = 200) => {
    const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ outputs }), { status, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetch);
    vi.stubGlobal("localStorage", { getItem: () => null });
    return fetch;
  };

  it("asks for this thread's own record and opens it", async () => {
    const record = { id: "o1", relPath: "Plan/S1.md" };
    const fetch = answer([record]);
    expect(await findOutput(target, "mine", null)).toEqual({ output: record });
    const url = new URL(String(fetch.mock.calls[0]![0]), "http://hub");
    expect([url.pathname, Object.fromEntries(url.searchParams)]).toEqual(["/api/outputs", { threadId: "mine", runId: RUN, path: "Plan/S1.md" }]);
  });

  it("opens nothing without a record or its file, and says why", async () => {
    const unavailable = { message: "File unavailable. It isn't saved with this thread." };
    answer([]);
    expect(await findOutput(target, "mine", null)).toEqual(unavailable);
    answer([]);
    expect(await findOutput(target, "mine", "done")).toEqual({ message: "This file opens when the run is done." });
    answer([]);
    expect(await findOutput(target, "mine", "ready")).toEqual({ message: "This file isn't ready yet. Try again in a moment." });
    answer([{ id: "o1", missing: true }]);
    expect(await findOutput(target, "mine", "done")).toEqual(unavailable);
    answer([], 500);
    expect(await findOutput(target, "mine", null)).toEqual({ message: "The hub didn't answer. Try again." });
  });
});
