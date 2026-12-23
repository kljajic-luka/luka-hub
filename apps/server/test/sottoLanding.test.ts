import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const sources = path.resolve(__dirname, "../../../apps/sotto/Sources");
const read = (file: string) =>
  fs
    .readFileSync(path.join(sources, `${file}.swift`), "utf8")
    .replace(/(?<!:)\/\/.*$/gm, "")
    .replace(/\/\*[\s\S]*?\*\//g, "");
const count = (text: string, what: RegExp) => (text.match(what) ?? []).length;
const between = (text: string, from: string, to: string) => text.slice(text.indexOf(from), text.indexOf(to, text.indexOf(from)));

interface Sources {
  app: string;
  cards: string;
  landing: string;
  inserter: string;
  desk: string;
  runs: string;
  panel: string;
}
const now = (): Sources => ({
  app: read("Sotto/App"),
  cards: read("SottoCore/Cards"),
  landing: read("SottoCore/Landing"),
  inserter: read("Sotto/Inserter"),
  desk: read("Sotto/ActionDesk"),
  runs: read("SottoCore/ActionRuns"),
  panel: read("Sotto/CardPanel"),
});

// Swift tests do not run in CI. These lines keep a result from landing anywhere but where the
// take ended, and each is held against the change that breaks it (ADR 0086 decision 6).
const landingRules = ({ app, cards, landing, inserter, desk, runs, panel }: Sources): string[] => {
  const broken: string[] = [];
  const hold = (name: string, ok: boolean) => {
    if (!ok) broken.push(name);
  };
  hold("only a clean result asks", cards.includes("if canLandByItself(card) { return [.settled(card), .landIfStill(card: id)] }") && count(cards, /\.landIfStill\(/g) === 1);
  hold(
    "clean means ready, whole, from a direction and not a confirm card",
    cards.includes("state == .ready && confirmation == nil && !directions.isEmpty && failure == nil && !needsAttention && linksRemoved == 0 && !useOriginal && canLand"),
  );
  hold("he can see the card, and no other landing is on its way", cards.includes("card.isClean && visible.contains { $0.id == card.id } && !cards.contains(where: \\.moving)"));
  hold("the deck decides with the rule", cards.includes("guard mayLandByItself(card, on: spot, hands: hands) else { return [.announce(readyLine)] }\n    change(id) { $0.moving = true }"));
  hold("the rule asks whether the cursor stayed", cards.includes("canLandByItself(card) && Landing.cursorStayed(from: card.ended, releasedAt: card.releasedAt, to: spot, hands: hands)"));
  hold("a picture in the selection is never replaced", cards.includes('guard card.screen?.selectedText?.contains("\\u{FFFC}") != true else { return false }'));
  hold("a selection the card does not hold is never replaced", cards.includes("guard (spot?.target.length == 0) == (card.screen?.selectedText == nil) else { return false }"));
  const stayed = between(landing, "static func cursorStayed(", "static func took(");
  hold("the same field, cursor and length", stayed.includes("guard let ended, let releasedAt, let spot, ended.samePlace(as: spot) else { return false }"));
  hold("a missing fact is a no", landing.includes("knowsTheCursor && other.knowsTheCursor && target == other.target && count == other.count") && landing.includes("guard target.field != nil, let location = target.location, let length = target.length, let count else { return false }"));
  hold("the same text around it", stayed.includes("guard let before = ended.around, let around = spot.around, before.utf16.elementsEqual(around.utf16) else { return false }"));
  hold("no key since the take", stayed.includes("guard hands.key < releasedAt else { return false }"));
  hold("no click since the take", stayed.includes("return hands.click < releasedAt\n") && landing.includes("hands.key < releasedAt, hands.click < releasedAt else { return nil }"));
  hold("Undo can work there", stayed.includes("guard spot.canSelect else { return false }"));
  hold("another element is no known field", inserter.includes("if let like, !CFEqual(like, element) {\n      target = InsertionTarget(process: target.process, field: nil,"));
  hold("keys come from the hardware", inserter.includes("in state: CGEventSourceStateID = .hidSystemState) -> TimeInterval") && inserter.includes("HandTimes(key: last(.keyDown), "));
  hold("every click counts, whatever sent it", inserter.includes("[.leftMouseDown, .rightMouseDown, .otherMouseDown]") && inserter.includes("[last($0), last($0, in: .combinedSessionState)]"));
  hold("the app answers with what is in front", app.includes("run(deck.stayed(card: id, on: spot, hands: Inserter.hands(at: now)))") && count(app, /deck\.stayed\(/g) === 1);
  hold("a changed selection counts as moved", app.includes("card.screen.map { ScreenReader.matches($0, focus: focus) } ?? true\n    let spot = same && cardFields[id] != nil ?"));
  hold("every take's end is noted when the key comes up", between(app, "private func finishTake(", "private func write(").includes("if outcome == nil { noteTheEnd(released) }"));
  const note = between(app, "private func noteTheEnd(", "private func markPlace(");
  hold("a plain take reads no text there", note.includes("Inserter.spot(of: focus)") && !/around:|ScreenReader|kAX/.test(note));
  // Undo.
  hold("Undo leaves the key after 15 seconds", cards.includes("public static let undoFor: TimeInterval = 15\n") && cards.includes("closeLanded { !$0.moving && now >= ($0.landedAt ?? now) + Self.undoFor }"));
  hold("Undo checks what stands there", landing.includes("guard spot.count == landed.count, let standing, standing.utf16.elementsEqual(landed.text.utf16) else { return .changed }"));
  const putBack = between(inserter, "static func putBack(", "private static func erase(");
  hold("Undo asks the check before it touches the field", putBack.indexOf("guard verdict == .putBack else { return done(verdict) }") > 0 && putBack.indexOf("guard verdict == .putBack") < putBack.indexOf("select("));
  hold("Undo writes only over what it selected", putBack.includes("spot.target.location == landed.start, spot.target.length == landed.length") && putBack.indexOf("Landing.sameLetters(selected, landed.text)") < putBack.indexOf("insert(landed.original"));
  hold("a press while Sotto writes is about nothing", cards.includes("guard !visible.contains(where: \\.moving) else { return nil }"));
  // Actions keep their press.
  hold("an action card has the key first", app.includes("if !actions.pressKey() { run(deck.landKey()) }"));
  hold("no card says the key is its own while an action card has it", desk.includes("var hasKey: Bool { runs.hasKey || deck.hasKey }") && between(desk, "private func sync()", "private func save()").includes("keyChanged(hasKey)") && app.includes("self.deck.keyTaken = taken") && cards.includes("public var keyCard: Int? { keyTaken ? nil : Self.keyCard(of: visible) }") && app.includes("cards.show(shown, keyCard: deck.keyCard,") && panel.includes("keyed: card.id == model.keyCard"));
  hold("no action lands by itself", !/landIfStill|\.stayed\(|landedByItself|cursorStayed/.test(desk + runs));
  const press = between(runs, "public mutating func press(card id: Int", "mutating func alterCall(");
  hold("an answer or a call leaves in the press only", count(runs, /\[\.land\(/g) === 1 && press.includes(".land(card: id, text: text)") && count(runs, /\.allow\(/g) === 1 && press.includes(".allow("));
  return broken;
};

describe("Sotto lands by itself only where the take ended (ADR 0086 decision 6)", () => {
  it("holds each line of the rule against its planted change", () => {
    expect(landingRules(now())).toEqual([]);
    const plant = (file: keyof Sources, from: string, to: string) => {
      const all = now();
      expect(all[file], from).toContain(from);
      return landingRules({ ...all, [file]: all[file].replace(from, to) });
    };
    const plants: [string, string[]][] = [
      // The planted case of the slice: the cursor moved, and the text lands anyway.
      ["moved", plant("landing", "ended.samePlace(as: spot) else", "ended.target.process == spot.target.process else")],
      ["moved2", plant("cards", " && Landing.cursorStayed(from: card.ended, releasedAt: card.releasedAt, to: spot, hands: hands)", "")],
      ["unread selection", plant("cards", "guard (spot?.target.length == 0) == (card.screen?.selectedText == nil) else { return false }", "")],
      ["unknown", plant("landing", "knowsTheCursor && other.knowsTheCursor && target", "target")],
      ["typed over", plant("landing", "guard let before = ended.around, let around = spot.around, before.utf16.elementsEqual(around.utf16) else { return false }", "")],
      ["another conversation", plant("landing", "return hands.click < releasedAt\n", "return true\n")],
      ["a click before the card", plant("landing", "hands.key < releasedAt, hands.click < releasedAt else", "hands.key < releasedAt else")],
      ["a cut link", plant("cards", " && linksRemoved == 0", "")],
      ["a picture", plant("cards", 'guard card.screen?.selectedText?.contains("\\u{FFFC}") != true else { return false }', "")],
      ["a press while it writes", plant("cards", "guard !visible.contains(where: \\.moving) else { return nil }", "")],
      ["two cards say the key is theirs", plant("cards", "keyTaken ? nil : ", "")],
      ["the desk does not tell", plant("desk", "keyChanged(hasKey)", "")],
      ["typed", plant("landing", "guard hands.key < releasedAt else { return false }", "")],
      ["loss", plant("cards", "failure == nil && !needsAttention", "failure == nil")],
      ["confirm card", plant("cards", "state == .ready && confirmation == nil && ", "state == .ready && ")],
      ["two at once", plant("cards", " && !cards.contains(where: \\.moving)", "")],
      ["own typing", plant("inserter", ".hidSystemState", ".combinedSessionState")],
      ["a click from mouse software", plant("inserter", "[last($0), last($0, in: .combinedSessionState)]", "[last($0)]")],
      ["another element", plant("inserter", "!CFEqual(like, element)", "false")],
      ["a plain take reads the screen", plant("app", "spot: Inserter.spot(of: focus), field: focus.element", "spot: Inserter.spot(of: focus, around: true), field: focus.element")],
      ["for ever", plant("cards", "undoFor: TimeInterval = 15", "undoFor: TimeInterval = 1500")],
      ["undo over his words", plant("landing", "guard spot.count == landed.count, let standing, standing.utf16.elementsEqual(landed.text.utf16) else { return .changed }", "")],
      ["undo first", plant("inserter", "guard verdict == .putBack else { return done(verdict) }", "")],
      ["key order", plant("app", "if !actions.pressKey() { run(deck.landKey()) }", "if deck.landKey().isEmpty { _ = actions.pressKey() }")],
      // An action card lands or runs with no press.
      ["action lands", plant("desk", "case .land(_, let text):", "case .landIfStill: break\n      case .land(_, let text):")],
      ["answer lands", plant("runs", "public mutating func ended(card id: Int", "mutating func early(_ id: Int, _ text: String) -> [ConnectorEffect] { [.land(card: id, text: text)] }\n  public mutating func ended(card id: Int")],
    ];
    for (const [name, broken] of plants) expect(broken, name).not.toEqual([]);
  });
});
