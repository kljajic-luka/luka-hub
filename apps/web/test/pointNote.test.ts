import { describe, expect, it } from "vitest";
import { componentName, heldStill, nativeSnapshot, twoFingers } from "../src/craft/pointNote.ts";

type Fake = {
  tagName: string;
  attrs: Record<string, string>;
  parent?: Fake;
  getAttribute(name: string): string | null;
  closest(selector: string): Fake | null;
};

function el(tagName: string, attrs: Record<string, string> = {}, parent?: Fake): Fake {
  const node: Fake = {
    tagName: tagName.toUpperCase(),
    attrs,
    parent,
    getAttribute: (name) => attrs[name] ?? null,
    closest(selector) {
      const want = /^\[([\w-]+)\]$/.exec(selector)?.[1];
      for (let n: Fake | undefined = node; n; n = n.parent) if (want && want in n.attrs) return n;
      return null;
    }
  };
  return node;
}

describe("point-and-note names (ADR 0048 A7)", () => {
  it("uses the nearest data-craft surface and what was clicked inside it", () => {
    const composer = el("form", { "data-craft": "composer" });
    const button = el("button", { "aria-label": "Send" }, composer);
    expect(componentName(button as unknown as Element)).toBe('composer > button "Send"');
    expect(componentName(composer as unknown as Element)).toBe("composer");
  });

  it("falls back to role, then tag and plain classes", () => {
    expect(componentName(el("div", { role: "tab" }) as unknown as Element)).toBe("div[role=tab]");
    expect(componentName(el("span", { class: "truncate hover:bg-x text-[13px] text-fg" }) as unknown as Element)).toBe("span.truncate.text-fg");
  });
});

describe("native snapshot bridge", () => {
  it("asks the Mac shell and resolves with the PNG it sends back", async () => {
    const sent: unknown[] = [];
    const win = {
      setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
      webkit: {
        messageHandlers: {
          lukaMac: {
            postMessage(body: { id: number }) {
              sent.push(body);
              setTimeout(() => (win as { __lukaCraftSnapshot?: (id: number, d: string) => void }).__lukaCraftSnapshot?.(body.id, "data:image/png;base64,AAAA"), 1);
            }
          }
        }
      }
    };
    const png = await nativeSnapshot({ x: 1, y: 2, width: 30, height: 40 }, win as unknown as Window);
    expect(png).toBe("data:image/png;base64,AAAA");
    expect(sent[0]).toMatchObject({ cmd: "craftSnapshot", x: 1, y: 2, w: 30, h: 40 });
  });

  it("gives null without a shell, and on an empty answer", async () => {
    expect(await nativeSnapshot({ x: 0, y: 0, width: 1, height: 1 }, {} as Window)).toBeNull();
    const win = {
      setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
      webkit: { messageHandlers: { lukaApp: { postMessage: (b: { id: number }) => setTimeout(() => (win as { __lukaCraftSnapshot?: (id: number, d: string) => void }).__lukaCraftSnapshot?.(b.id, ""), 1) } } }
    };
    expect(await nativeSnapshot({ x: 0, y: 0, width: 1, height: 1 }, win as unknown as Window)).toBeNull();
  });
});

describe("a two-finger hold (iPhone)", () => {
  const at = (x1: number, y1: number, x2: number, y2: number) => twoFingers({ clientX: x1, clientY: y1 }, { clientX: x2, clientY: y2 });
  const down = at(100, 300, 200, 300);

  it("allows the small movements of a resting hand", () => {
    expect(heldStill(down, at(104, 303, 205, 297))).toBe(true);
  });

  it("is not a scroll, and not a pinch, which keeps its middle where it is", () => {
    expect(heldStill(down, at(100, 330, 200, 330))).toBe(false);
    expect(heldStill(down, at(80, 300, 220, 300))).toBe(false);
    expect(heldStill(down, at(120, 300, 180, 300))).toBe(false);
  });
});
