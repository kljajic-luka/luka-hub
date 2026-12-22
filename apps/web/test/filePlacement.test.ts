import { describe, expect, it } from "vitest";
import { placeFiles, type Placement } from "../src/features/files/placement.ts";
import type { RunOutputRecord as Output } from "../src/types.ts";

/** The eight rules of ADR 0082, "Where it appears", in their order. */
const RUN = "849a1642-9ca6-4108-9345-5398aa332711";
const DIR = `/Users/me/hub/.hub/runs/${RUN}/outputs`;
const TYPES: Record<string, [Output["kind"], string]> = {
  png: ["image", "image/png"], svg: ["image", "image/svg+xml"], html: ["mockup", "text/html; charset=utf-8"],
  md: ["report", "text/markdown; charset=utf-8"], json: ["report", "application/json; charset=utf-8"],
  mp4: ["file", "video/mp4"], zip: ["file", "application/zip"]
};
function file(relPath: string, changes: Partial<Output> = {}): Output {
  const [kind, mimeType] = TYPES[relPath.split(".").at(-1)!]!;
  return {
    id: relPath, relPath, filename: relPath.split("/").at(-1)!, title: relPath, kind, mimeType, sizeBytes: 83, runId: RUN, threadId: "t",
    workspaceId: "global", messageId: "reply", agent: "claude", createdAt: "2026-12-22", previewText: kind === "report" ? "# Title\n\nFirst line." : null, ...changes
  };
}
const files = (...paths: string[]) => paths.map((relPath) => file(relPath));
const link = (relPath: string, label = relPath.split("/").at(-1)!) => `[${label}](<${DIR}/${relPath}>)`;

/** One line per placement: where, what, which files. */
const line = (p: Placement) => {
  if (p.draw === "name") return `${p.at} name ${p.label}: ${p.file?.relPath ?? p.state}${p.file && p.state !== "ready" ? ` (${p.state})` : ""}`;
  if (p.draw === "rest") return `end rest ${p.saved}/${p.total}`;
  if (p.draw === "queue") return `${p.at} queue ${p.items.map((item) => item.file.relPath).join(", ")}`;
  const at = p.at === Infinity ? "end" : p.at;
  return p.draw === "report" ? `${at} report ${p.file.relPath}` : `${at} ${p.shape} ${p.files.map((f) => f.relPath).join(", ")}`;
};
const place = (text: string, given: Output[], more: Partial<Parameters<typeof placeFiles>[0]> = {}) => placeFiles({ text, files: given, ...more }).map(line);
const drawn = (text: string, given: Output[], more = {}) => place(text, given, more).filter((l) => !/ name /.test(l));

describe("rule 1: a link or a path to a file of the thread's runs is its name", () => {
  const given = files("lagoon.png", "Plan/S1.md");

  it("in every way a reply writes one", () => {
    const text = [
      `See ${link("lagoon.png", "**Lagoon**")} and [the plan](file://${DIR}/Plan/S1.md).`, `Also \`${DIR}/lagoon.png\`, \`.hub/runs/${RUN}/outputs/Plan/S1.md:12\`.`,
      `By name: \`lagoon.png\` and \`Plan/S1.md\`.`, `![Lagoon](${DIR}/lagoon.png)`
    ].join("\n\n");
    expect(place(text, given).filter((l) => / name /.test(l))).toEqual([
      "0 name Lagoon: lagoon.png", "0 name the plan: Plan/S1.md", "1 name lagoon.png: lagoon.png", "1 name S1.md: Plan/S1.md",
      "2 name lagoon.png: lagoon.png", "2 name Plan/S1.md: Plan/S1.md", "3 name Lagoon: lagoon.png"
    ]);
  });

  it("keeps the same name in two folders apart, and leaves a bare name that fits both alone", () => {
    const two = files("day/home.png", "night/home.png");
    expect(place(`${link("night/home.png")}\n\n${link("day/home.png")}`, two)).toEqual([
      "0 name home.png: night/home.png", "0 one night/home.png", "1 name home.png: day/home.png", "1 one day/home.png"
    ]);
    expect(place("Both are `home.png`.", two)).toEqual(["end row day/home.png, night/home.png"]);
  });

  it("finds one in a list, a table and a quote, and never in a code block or a web address", () => {
    const text = [
      `- Home: ${link("lagoon.png")}\n- Other`, `| File | Use |\n|---|---|\n| ${link("Plan/S1.md")} | Read |`, `> ${link("lagoon.png")}`,
      `\`\`\`\n${link("lagoon.png")}\n\`\`\``, `[Site](https://example.com/.hub/runs/${RUN}/outputs/lagoon.png), \`npm test\`, [\`lagoon.png\`](https://example.com)`
    ].join("\n\n");
    expect(place(text, given)).toEqual([
      "0 name lagoon.png: lagoon.png", "0 one lagoon.png", "1 name S1.md: Plan/S1.md", "2 name lagoon.png: lagoon.png"
    ]);
  });

  it("says when a file is gone or not ready, and draws neither", () => {
    const given = [file("gone.png", { missing: true }), file("soon.png", { id: "p", generating: true, state: "making" }), file("a.zip")];
    expect(place(`${link("gone.png")}, ${link("soon.png")}, ${link("never.png")} and ${link("a.zip")}.`, given)).toEqual([
      "0 name gone.png: gone.png (missing)", "0 name soon.png: soon.png (making)", "0 name never.png: missing", "0 name a.zip: a.zip"
    ]);
  });

  it("names a file of an earlier run without drawing it again", () => {
    const earlier = `[Old](/Users/me/hub/.hub/runs/run-earlier/outputs/old.png)`;
    expect(place(`Compare ${earlier} with ${link("lagoon.png")}.`, files("lagoon.png"))).toEqual([
      "0 name Old: elsewhere", "0 name lagoon.png: lagoon.png", "0 one lagoon.png"
    ]);
  });
});

describe("rule 2: a file is drawn once, under the first paragraph that names it", () => {
  const pictures = files("a.png", "b.png", "c.html", "d.png", "e.png");

  it("one is large, two or three share the row, four or more are a strip", () => {
    const named = (n: number) => pictures.slice(0, n).map((f) => link(f.relPath)).join(", ");
    expect(drawn(named(1), pictures.slice(0, 1))).toEqual(["0 one a.png"]);
    expect(drawn(named(2), pictures.slice(0, 2))).toEqual(["0 row a.png, b.png"]);
    expect(drawn(named(3), pictures.slice(0, 3))).toEqual(["0 row a.png, b.png, c.html"]);
    expect(drawn(named(4), pictures.slice(0, 4))).toEqual(["0 strip a.png, b.png, c.html, d.png"]);
    expect(drawn(named(5), pictures)).toEqual(["0 strip a.png, b.png, c.html, d.png, e.png"]);
  });

  it("does not draw a file again that is named twice", () => {
    expect(drawn(`${link("a.png")} beats ${link("a.png")}.\n\n${link("a.png")} and ${link("b.png")}.`, files("a.png", "b.png"))).toEqual(["0 one a.png", "1 one b.png"]);
  });

  it("goes under the text a heading belongs to, not between the two", () => {
    expect(drawn(`## ${link("a.png")}\n\nThe calm one.\n\n## ${link("b.png")}`, files("a.png", "b.png"))).toEqual(["1 one a.png", "2 one b.png"]);
  });
});

describe("rule 3: a list where every item is a Markdown file of the run is a queue", () => {
  const prompts = files("S1.md", "S2.md", "S3.md");

  it("with the words after each name as its note", () => {
    const text = `Paste these:\n\n1. **${link("S1.md", "Shell")}**: the empty app\n2. ${link("S2.md", "Home")}\n3. ${link("S3.md", "Night")} - dark first`;
    const queue = placeFiles({ text, files: prompts }).find((p) => p.draw === "queue");
    expect(queue).toMatchObject({ at: 1, first: 1, items: [{ label: "Shell", note: "the empty app" }, { label: "Home", note: "" }, { label: "Night", note: "dark first" }] });
    expect(drawn(text, prompts)).toEqual(["1 queue S1.md, S2.md, S3.md"]);
  });

  it("but not when an item is something else, has more than one file, or stands alone", () => {
    for (const text of [
      `- ${link("S1.md")}\n- ${link("S2.md")}\n- Then rest`, `- ${link("S1.md")} and ${link("S2.md")}\n- ${link("S3.md")}`, `- ${link("S1.md")}`,
      `- Read ${link("S1.md")}\n- Read ${link("S2.md")}`, `- ${link("S1.md")}\n- ${link("S2.md")}\n  - with a part`, `- ${link("S1.md")}\n- ${link("gone.md")}`
    ]) expect(drawn(text, prompts).filter((l) => /queue/.test(l)), text).toEqual([]);
    expect(drawn(`- ${link("S1.md")}\n- ${link("log.json")}`, files("S1.md", "log.json"))).toEqual([]);
  });
});

describe("rule 4: a report that is alone shows its first lines, any other document is only its name", () => {
  it("under the words about it, or at the end", () => {
    expect(drawn(`Read ${link("notes.md")}.`, files("notes.md"))).toEqual(["0 report notes.md"]);
    expect(drawn("Done.", files("notes.md"))).toEqual(["end report notes.md"]);
    expect(drawn(`Read ${link("notes.md")}.`, files("notes.md", "a.png"))).toEqual(["end one a.png"]);
    expect(drawn(`Read ${link("data.json")}.`, files("data.json"))).toEqual([]);
    expect(drawn(`Read ${link("notes.md")}.`, [file("notes.md", { missing: true })])).toEqual([]);
  });
});

describe("rule 5: up to three pictures or designs the reply never names are drawn at the end", () => {
  it("in the order of the run's files, and nothing else is", () => {
    expect(drawn("Done.", files("a.png", "b.html", "c.svg", "d.png", "e.md", "f.mp4"))).toEqual(["end row a.png, b.html, c.svg", "end rest 6/6"]);
    expect(drawn(`${link("a.png")} is the one.`, files("a.png", "b.png"))).toEqual(["0 one a.png", "end one b.png"]);
  });
});

describe("rule 6: everything else is in the last line", () => {
  const rest = (text: string, given: Output[], more = {}) => placeFiles({ text, files: given, ...more }).find((p) => p.draw === "rest");

  it("counts all files by kind, and stays away when the reply shows them all", () => {
    const given = files("a.png", "b.html", "c.mp4", "d.md", "e.json", "f.zip");
    expect(rest(link("a.png"), given)).toMatchObject({ total: 6, saved: 6, kinds: { design: 1, picture: 1, clip: 1, document: 2, other: 1 } });
    expect(rest(given.map((f) => link(f.relPath)).join(" "), given)).toBeUndefined();
    expect(rest("Done.", files("a.png"))).toBeUndefined();
    expect(rest("Done.", files("a.zip"))).toMatchObject({ total: 1 });
  });

  it("works for a reply of 106 files that keeps only some of them", () => {
    const kept = files("Start.html", "Plan/S1.md", "a.png", "b.png", "c.png", "strip.png");
    const totals = { runId: RUN, saved: 106, found: 106, direct: [], view: "files" as const, atEnd: ["a.png", "b.png", "c.png"], kinds: { design: 20, picture: 40, document: 46 } };
    const text = `Open ${link("Start.html")}, then ${link("Plan/S1.md")}. ${link("Plan/gone.md")} is gone.`;
    expect(place(text, kept, { totals })).toEqual([
      "0 name Start.html: Start.html", "0 name S1.md: Plan/S1.md", "0 name gone.md: missing", "0 one Start.html", "end row a.png, b.png, c.png", "end rest 106/106"
    ]);
    expect(rest(text, kept, { totals })).toMatchObject({ kinds: totals.kinds });
    // The safety limit: the real number is never hidden.
    expect(place("Done.", [], { totals: { ...totals, atEnd: [], saved: 500, found: 2310 } })).toEqual(["end rest 500/2310"]);
  });

  it("does not call a file gone when an older reply only kept what its card drew", () => {
    const totals = { runId: RUN, saved: 106, found: 106, direct: [], view: "files" as const };
    expect(place(`Read ${link("Plan/S9.md")}.`, files("a.png"), { totals })).toEqual(["0 name S9.md: elsewhere", "end one a.png", "end rest 106/106"]);
    expect(drawn("Done.", files("a.png"), { totals: { ...totals, view: "visual" } })).toEqual(["end rest 106/106"]);
  });
});

describe("rule 7: visual evidence is drawn only when the reply names it", () => {
  const given = files("qa/shots.json", "qa/home-390-dark.png", "qa/home-390-light.png");

  it("and otherwise only counts", () => {
    expect(drawn("Checked.", given)).toEqual(["end rest 3/3"]);
    expect(drawn(`Look at ${link("qa/home-390-dark.png")}.`, given)).toEqual(["0 one qa/home-390-dark.png", "end rest 3/3"]);
  });
});

describe("rule 8: at most four drawn blocks", () => {
  it("then names only, and nothing more at the end", () => {
    const given = files("a.png", "b.png", "c.png", "d.png", "e.png", "f.png");
    const text = given.slice(0, 5).map((f) => link(f.relPath)).join("\n\n");
    expect(place(text, given)).toEqual([
      ...["a", "b", "c", "d"].flatMap((n, i) => [`${i} name ${n}.png: ${n}.png`, `${i} one ${n}.png`]), "4 name e.png: e.png", "end rest 6/6"
    ]);
  });

  it("counts a queue as one", () => {
    const given = files("a.png", "b.png", "c.png", "S1.md", "S2.md", "d.png");
    const text = [link("a.png"), link("b.png"), `- ${link("S1.md")}\n- ${link("S2.md")}`, link("c.png"), link("d.png")].join("\n\n");
    expect(drawn(text, given)).toEqual(["0 one a.png", "1 one b.png", "2 queue S1.md, S2.md", "3 one c.png"]);
  });
});

it("gives the same list for the same reply", () => {
  const given = files("a.png", "b.png", "S1.md");
  const text = `${link("b.png")} and ${link("S1.md")}`;
  expect(place(text, given)).toEqual(place(text, given));
  expect(place("", [])).toEqual([]);
});
