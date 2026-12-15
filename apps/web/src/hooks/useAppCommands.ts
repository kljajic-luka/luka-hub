import { useEffect, useMemo, useRef } from "react";
import { buildCommands, commandForKey, pageKeyCommands, type AppCommand, type CommandActions, type CommandSource, type CommandState } from "../commands/appCommands.ts";
import { keepsWebKitMenu, macMenus, wireCommands, type NativeWindow } from "../commands/nativeMenus.ts";
import { markKeyboardAction } from "../motion/governor.ts";

const OLD_SHELL_CALLS = {
  __lukaNewThread: "new-thread",
  __lukaToggleInspector: "toggle-inspector",
  __lukaToggleSidebar: "toggle-sidebar"
} as const;

type ShellWindow = NativeWindow & { -readonly [K in keyof typeof OLD_SHELL_CALLS]?: () => void } & {
  __lukaRunCommand?: (id: string, via?: CommandSource) => boolean;
  /** Set only by the QA probe, to count how often each command runs. */
  __lukaCommandLog?: string[];
};

/**
 * One list of commands for the palette, the keyboard and the Mac menu bar (ADR 0048 F1).
 * In the Mac app the menu bar owns the ⌘ shortcuts: the page sees the key first, leaves it
 * alone, WebKit hands it to the menu and the menu calls `__lukaRunCommand`.
 */
export function useAppCommands(state: CommandState, actions: CommandActions): AppCommand[] {
  const actionsRef = useRef(actions);
  actionsRef.current = actions;
  const key = Object.values(state);
  // Each field is a value or a stable list, so the list is rebuilt only when one changes.
  const commands = useMemo(() => buildCommands(state, () => actionsRef.current), key);
  const commandsRef = useRef(commands);
  commandsRef.current = commands;

  useEffect(() => {
    const win = window as ShellWindow;
    const run = (command: AppCommand | null | undefined, via: CommandSource = "keyboard"): boolean => {
      if (!command) return false;
      // Keep draft/project editors isolated from app-wide navigation, including native menu keys.
      const focused = document.activeElement;
      if (focused?.closest("[data-mac-inbox]") && focused.matches("input,textarea,select,[contenteditable=true]")) return false;
      if (command.id === "home" && command.label === "Inbox" && document.querySelector('[role="dialog"]:not([data-mac-inbox])')) return false;
      win.__lukaCommandLog?.push(command.id);
      command.run(via);
      return true;
    };
    win.__lukaRunCommand = (id, via) => {
      // A menu command never reaches the page as a key press; its result is instant all the
      // same (ADR 0048 E1, principle P7). Only a click on a native title bar button animates.
      if (via !== "pointer") markKeyboardAction();
      return run(commandsRef.current.find((c) => c.id === id), via);
    };
    // A Mac app built before F1 calls these by name from its fixed menu.
    for (const [name, id] of Object.entries(OLD_SHELL_CALLS)) win[name as keyof typeof OLD_SHELL_CALLS] = () => void win.__lukaRunCommand?.(id);
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      const command = commandForKey(pageKeyCommands(commandsRef.current, Boolean(macMenus(win))), e);
      if (!command) return;
      e.preventDefault();
      run(command);
    };
    const onContextMenu = (e: MouseEvent) => {
      if (e.defaultPrevented || !macMenus(win)) return;
      if (!keepsWebKitMenu(e.target, String(win.getSelection() ?? ""))) e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("contextmenu", onContextMenu);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("contextmenu", onContextMenu);
      delete win.__lukaRunCommand;
      for (const name of Object.keys(OLD_SHELL_CALLS)) delete win[name as keyof typeof OLD_SHELL_CALLS];
    };
  }, []);

  const sent = useRef("");
  useEffect(() => {
    const shell = macMenus(window as ShellWindow);
    if (!shell) return;
    const list = wireCommands(commands);
    const json = JSON.stringify(list);
    if (json === sent.current) return;
    sent.current = json;
    shell.postMessage({ cmd: "commands", commands: list });
  }, [commands]);

  return commands;
}
