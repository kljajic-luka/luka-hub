#if targetEnvironment(simulator)
import Foundation
import SottoCore

/// For the pictures of every state: a name in a shared file, written by the app in a simulator.
/// This is not in a keyboard for a phone.
struct Shown {
  var face: PhoneFace
  var line: PhoneLine?
  var levels = [Double](repeating: 0, count: KeyboardModel.bars)
  var canUndo = false
  var askKey: PhoneRow.AskKey = .hidden

  static var now: Shown? {
    guard let name = Place.settings.string(forKey: "show") else { return nil }
    let voice = [0.2, 0.5, 0.35, 0.75, 0.55, 0.9, 0.6, 0.8, 0.4, 0.65, 0.3, 0.45, 0.7]
    switch name {
    case "no-full-access": return Shown(face: .noFullAccess, line: .fullAccess)
    case "setup": return Shown(face: .setupNotFinished)
    case "needs-app": return Shown(face: .needsApp)
    case "needs-app-after-a-call": return Shown(face: .needsApp, line: .taken)
    case "ready": return Shown(face: .ready)
    case "listening": return Shown(face: .listening(handsFree: false), levels: voice)
    case "hands-free": return Shown(face: .listening(handsFree: true), levels: voice)
    case "let-go": return Shown(face: .letGo)
    case "writing": return Shown(face: .writing)
    case "getting-ready": return Shown(face: .gettingReady, line: .firstLoad)
    case "no-sound": return Shown(face: .ready, line: .noSound)
    case "kept": return Shown(face: .ready, line: .keptInApp)
    case "replace": return Shown(face: .replace, line: .selected)
    case "ask-heard": return Shown(face: .keep, line: .heard)
    case "ask-working": return Shown(face: .working, line: .step("Reading 2 pages"))
    case "ask-ready": return Shown(face: .putIn, line: .moved)
    case "ask-undo": return Shown(face: .ready, canUndo: true)
    case "ask-silent": return Shown(face: .ready, line: .fault(.silent, kept: true))
    case "ask-later": return Shown(face: .ready, line: .fault(.laterMail, kept: false))
    case "ask-button-ready": return Shown(face: .ready, askKey: .ready)
    case "ask-button-talking": return Shown(face: .listening(handsFree: false), levels: voice, askKey: .waiting)
    case "ask-button-listening": return Shown(face: .asking(handsFree: false), levels: voice, askKey: .down)
    case "ask-button-hands-free": return Shown(face: .asking(handsFree: true), levels: voice, askKey: .down)
    case "ask-button-let-go": return Shown(face: .letGo, askKey: .down)
    case "ask-button-heard": return Shown(face: .asked, line: .asks("make this shorter and a little friendlier"))
    case "ask-button-not-one": return Shown(face: .ready, line: .fault(.notOne, kept: true), askKey: .ready)
    case "ask-button-undo": return Shown(face: .ready, canUndo: true, askKey: .ready)
    default: return nil
    }
  }
}
#endif
