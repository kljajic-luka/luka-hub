import { describe, expect, it, vi } from "vitest";
import {
  buildCommands,
  commandForKey,
  formatShortcut,
  PALETTE_GROUPS,
  pageKeyCommands,
  paletteCommands,
  type CommandActions,
  type CommandState
} from "../src/commands/appCommands.ts";
import { keepsWebKitMenu, macMenus, showNativeMenu, wireCommands, wireMenu, type NativeWindow } from "../src/commands/nativeMenus.ts";
import { CHAIN_PRESETS } from "../src/utils/format.ts";

const state: CommandState = {
  workspaces: [
    { id: "hub", name: "Luka Hub", kind: "repo", path: "/r/hub" },
    { id: "brain", name: "Global Brain", kind: "brain", path: "/b" }
  ],
  personas: [{ id: "grok-critic", handle: "@grok-critic", role: "Critic" }],
  chains: CHAIN_PRESETS,
  theme: "dark",
  calmUi: false,
  soundEnabled: false,
  pendingReviewCount: 2,
  inspectorOpen: false,
  sidebarCollapsed: false,
  inThread: true,
  activeWorkspaceId: "hub",
  touch: false,
  mascotLab: true
};
const recorder = () => {
  const calls: string[] = [];
  const actions = new Proxy({}, { get: (_t, name) => (...args: unknown[]) => void calls.push([String(name), ...args].join(":")) }) as CommandActions;
  return { calls, commands: buildCommands(state, () => actions) };
};
const key = (code: string, mods: Partial<Record<"altKey" | "metaKey" | "ctrlKey" | "shiftKey", boolean>> = {}) => ({
  code, altKey: false, metaKey: false, ctrlKey: false, shiftKey: false, ...mods
});

describe("app commands (ADR 0048 F1)", () => {
  it("routes ⌘1 through one Inbox command only on Calm Mac and retains the Inspector menu", () => {
    const combo = key("Digit1", { metaKey: true });
    const calls: string[] = [];
    const actions = {goHome:()=>calls.push("Inbox")} as unknown as CommandActions;
    const commands = buildCommands({...state,calmUi:true,macInbox:true,draftMovable:true},()=>actions);
    const chosen = commandForKey(commands, combo);
    chosen?.run("keyboard");
    expect(calls).toEqual(["Inbox"]);
    expect(wireCommands(commands).find(c=>c.id==="home")).toMatchObject({title:"Inbox",shortcuts:[{cmd:true,key:"1"}]});
    expect(wireCommands(commands).find(c=>c.id==="toggle-inspector")).toMatchObject({hideToolbarButton:true});
    expect(commandForKey(recorder().commands,combo)).toBeNull();
  });

  it("puts every palette command in the Mac menus, and nothing else but Search", () => {
    const { commands } = recorder();
    const menu = wireCommands(commands).map((c) => c.id).sort();
    const palette = paletteCommands(commands).map((c) => c.id).sort();
    expect(menu).toEqual([...palette, "search"].sort());
    expect(new Set(menu).size).toBe(menu.length);
    expect(palette).toContain("ws-brain");
    expect(palette).toContain("persona-grok-critic");
    expect(palette).toContain(`chain-${CHAIN_PRESETS[0]!.id}`);
  });

  it("gives each menu item its command's shortcut, and no two commands the same one", () => {
    const { commands } = recorder();
    const wire = new Map(wireCommands(commands).map((c) => [c.id, c.shortcuts]));
    const shown = (id: string) => formatShortcut(commands.find((c) => c.id === id)!.shortcut!);
    expect(wire.get("new-thread")).toEqual([{ key: "n", cmd: true, alt: false, shift: false, ctrl: false }]);
    expect(wire.get("toggle-sidebar")!.map((s) => s.key)).toEqual(["s", "b"]);
    expect([shown("search"), shown("toggle-sidebar"), shown("toggle-inspector"), shown("diff-drawer"), shown("transcript-detail"), shown("next-needs-you")]).toEqual(["⌘K", "⌃⌘S", "⌥⌘I", "⇧⌘D", "⌃O", "⌥⌘A"]);
    const all = commands.flatMap((c) => [c.shortcut, ...(c.aliases ?? [])]).filter((s) => s !== undefined).map(formatShortcut);
    expect(new Set(all).size).toBe(all.length);
    // The Mac menu bar's own keys (Quit, Hide, Close, Minimize, Edit, Find, Reload, Zoom) stay free.
    for (const taken of ["⌘Q", "⌘H", "⌘W", "⌘M", "⌘Z", "⌘X", "⌘C", "⌘V", "⌘A", "⌘F", "⌘R", "⌘0", "⌃⌘F"]) expect(all).not.toContain(taken);
  });

  it("leaves ⌘ shortcuts to the Mac menu bar and keeps the ones text editing would take", () => {
    const { commands } = recorder();
    expect(pageKeyCommands(commands, false)).toBe(commands);
    const kept = pageKeyCommands(commands, true);
    expect(kept.map((c) => c.id)).toEqual(["transcript-detail"]);
    // ⌃K is "delete to the end of the line" in a Mac field, not search.
    expect(commandForKey(kept, key("KeyK", { ctrlKey: true }))).toBeNull();
  });

  it("finds the command for a key press, exactly", () => {
    const { commands } = recorder();
    const at = (k: ReturnType<typeof key>) => commandForKey(commands, k)?.id ?? null;
    expect(at(key("KeyK", { metaKey: true }))).toBe("search");
    expect(at(key("KeyK", { ctrlKey: true }))).toBe("search");
    expect(at(key("KeyB", { metaKey: true }))).toBe("toggle-sidebar");
    expect(at(key("KeyS", { metaKey: true, ctrlKey: true }))).toBe("toggle-sidebar");
    expect(at(key("KeyS", { metaKey: true }))).toBeNull();
    expect(at(key("KeyI", { altKey: true, metaKey: true }))).toBe("toggle-inspector");
    expect(at(key("KeyI", { altKey: true, metaKey: true, shiftKey: true }))).toBeNull();
    expect(at(key("Digit1", { altKey: true, metaKey: true }))).toBe("diff-drawer");
    expect(at(key("KeyD", { shiftKey: true, metaKey: true }))).toBe("diff-drawer");
    expect(at(key("Digit4", { altKey: true, metaKey: true }))).toBe("open-health");
    expect(at(key("KeyO", { ctrlKey: true }))).toBe("transcript-detail");
    expect(at(key("KeyO", { metaKey: true }))).toBeNull();
    expect(at(key("KeyN"))).toBeNull();
  });

  it("runs the latest action and lists palette groups in order", () => {
    const { calls, commands } = recorder();
    for (const id of ["ws-brain", "persona-grok-critic", "diff-drawer", `chain-${CHAIN_PRESETS[1]!.id}`]) commands.find((c) => c.id === id)!.run();
    expect(calls).toEqual(["selectWorkspace:brain", "selectAgent:persona:grok-critic", "openInspector:changes", `openChain:${CHAIN_PRESETS[1]!.id}`]);
    const order = paletteCommands(commands).map((c) => PALETTE_GROUPS.indexOf(c.group));
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it("leaves out what does not apply: no sidebar command on touch, no transcript detail on Home", () => {
    const ids = buildCommands({ ...state, touch: true, inThread: false, mascotLab: false }, () => ({}) as CommandActions).map((c) => c.id);
    expect(ids).not.toContain("toggle-sidebar");
    expect(ids).not.toContain("transcript-detail");
    expect(ids).not.toContain("mascot-lab");
  });
});

describe("native menus bridge (ADR 0048 F1)", () => {
  const shell = () => {
    const postMessage = vi.fn();
    return { postMessage, win: { __lukaMacMenus: true, webkit: { messageHandlers: { lukaMac: { postMessage } } } } as unknown as NativeWindow };
  };

  it("is on only when the shell says it builds menus", () => {
    const { win } = shell();
    expect(macMenus(win)).not.toBeNull();
    expect(macMenus({ ...win, __lukaMacMenus: undefined } as NativeWindow)).toBeNull();
    expect(macMenus({ __lukaMacMenus: true } as NativeWindow)).toBeNull();
    expect(showNativeMenu({ x: 1, y: 1 }, [{ label: "A" }], {} as NativeWindow)).toBe(false);
  });

  it("runs the chosen item once, and nothing when the menu is dismissed", () => {
    const { postMessage, win } = shell();
    const move = vi.fn();
    const gone = vi.fn();
    const entries = [false as const, { label: "Move", items: [{ label: "A" }, { label: "B", run: move }] }, "separator" as const, { label: "Off", disabled: true, run: gone }];
    expect(showNativeMenu({ x: 10, y: 20 }, entries, win)).toBe(true);
    const sent = postMessage.mock.calls[0]![0];
    expect(sent).toMatchObject({ cmd: "contextMenu", x: 10, y: 20 });
    expect(sent.items.map((i: { id: string }) => i.id)).toEqual(["1", "2", "3"]);
    const answer = win.__lukaContextMenu!;
    answer(sent.id + 1, "1.1");
    expect(move).not.toHaveBeenCalled();
    answer(sent.id, "1.1");
    expect(move).toHaveBeenCalledTimes(1);
    expect(win.__lukaContextMenu).toBeUndefined();
    expect(wireMenu(entries).runs.has("3")).toBe(false);
    showNativeMenu({ x: 0, y: 0 }, entries, win);
    win.__lukaContextMenu!(postMessage.mock.calls[1]![0].id, null);
    expect(move).toHaveBeenCalledTimes(1);
  });

  it("keeps WebKit's own menu for text, links and fields only", () => {
    const el = (hit: boolean) => ({ closest: () => (hit ? {} : null) }) as unknown as EventTarget;
    expect(keepsWebKitMenu(el(true), "")).toBe(true);
    expect(keepsWebKitMenu(el(false), "")).toBe(false);
    expect(keepsWebKitMenu(el(false), "word")).toBe(true);
    expect(keepsWebKitMenu(null, "")).toBe(false);
  });
});
