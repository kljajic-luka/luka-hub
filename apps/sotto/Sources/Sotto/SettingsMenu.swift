import Cocoa
import ServiceManagement
import SottoCore
import SottoModels

/// Two short system sounds, off by default: the text landed, or something needs Luka. There is
/// no sound at the start of a take, because the open microphone would record it.
enum Chime {
  case landed, problem

  func play() {
    guard Settings.sounds, let sound = NSSound(named: self == .landed ? "Pop" : "Basso") else { return }
    sound.volume = 0.35
    sound.play()
  }
}

/// The settings rows of the menu (the plan, "Settings"): the key, the speech model, Sotto's
/// model, sounds, and start at login. Every row works at once and nothing here needs a terminal.
final class SettingsMenu: NSObject {
  /// The key changed: the app hands it to the key tap.
  var onKey: ((TriggerKey) -> Void)?

  func add(to menu: NSMenu) {
    menu.addItem(choice("Key", now: Settings.key.label, TriggerKey.allCases.map { ($0.label, $0.rawValue, $0 == Settings.key) }, #selector(pickKey(_:))))

    // One model has been measured for speed and for the name. Another one joins this list when
    // the bake-off has measured it (ADR 0084 decision 3).
    let speech = NSMenu()
    speech.addItem(row(Speech.displayName, state: true))
    speech.addItem(row("The only model measured so far. Runs on this Mac.", state: false))
    menu.addItem(parent("Speech model: \(Speech.displayName)", speech))

    let model = Settings.engine.model
    var models = EngineModels.choices.map { ($0.name, $0.id, $0.id == model) }
    if !models.contains(where: \.2) { models.append((model, model, true)) }
    let engines = choice("Sotto's model", now: EngineModels.name(of: model), models, #selector(pickModel(_:)))
    if EngineModels.choices.count == 1 { engines.submenu?.addItem(row("The only model that passed Sotto's test so far.", state: false)) }
    menu.addItem(engines)

    // The folders a session may start in. Sotto never adds one by itself.
    let projects = NSMenu()
    for project in AgentSettings.projects {
      let item = toggle(project.name, on: true, #selector(removeProject(_:)))
      item.representedObject = project.path
      item.toolTip = "\(project.path). Click to remove it from this list."
      projects.addItem(item)
    }
    if !AgentSettings.projects.isEmpty { projects.addItem(.separator()) }
    projects.addItem(toggle("Add a project\u{2026}", on: false, #selector(addProject)))
    menu.addItem(parent("Projects for Claude: \(AgentSettings.projects.isEmpty ? "none" : String(AgentSettings.projects.count))", projects))
    // Off as Sotto ships: a session starts after Shift and the key.
    let auto = toggle("Claude sessions start by themselves", on: AgentSettings.startsByItself, #selector(flipSessionStart))
    auto.toolTip = "Off: a session starts when you press Shift and the key. On: it starts three seconds after its card shows, when the card knows the project. Esc drops it."
    menu.addItem(auto)

    // Mail, calendar and files go through the connectors of his Claude account. Off, no take
    // reaches one. The address is what the card shows a mail leaves from.
    let connectors = NSMenu()
    connectors.addItem(toggle("Let Sotto use my Claude connectors", on: ActionSettings.connectors, #selector(flipConnectors)))
    connectors.addItem(.separator())
    let accounts = ActionSettings.accounts
    for server in ActionSettings.mailServers {
      let item = toggle("\(server.label) sends from: \(accounts[server] ?? "not set")\u{2026}", on: false, #selector(setAccount(_:)))
      item.representedObject = server.rawValue
      item.toolTip = "The address the card shows. Sotto sends no mail from a connector with no address here."
      connectors.addItem(item)
    }
    connectors.addItem(.separator())
    connectors.addItem(row("Reading runs by itself. A mail, a draft or an event waits for Shift + \(Settings.key.label).", state: false))
    menu.addItem(parent("Mail and calendar: \(ActionSettings.connectors ? "on" : "off")", connectors))

    menu.addItem(toggle("Sounds", on: Settings.sounds, #selector(flipSounds)))
    switch SMAppService.mainApp.status {
    case .enabled: menu.addItem(toggle("Start at login", on: true, #selector(flipLogin)))
    case .requiresApproval: menu.addItem(toggle("Start at login: allow it in System Settings\u{2026}", on: false, #selector(openLogin)))
    default: menu.addItem(toggle("Start at login", on: false, #selector(flipLogin)))
    }
  }

  private func row(_ title: String, state: Bool) -> NSMenuItem {
    let item = NSMenuItem(title: title, action: nil, keyEquivalent: "")
    item.isEnabled = false
    item.state = state ? .on : .off
    return item
  }

  private func parent(_ title: String, _ submenu: NSMenu) -> NSMenuItem {
    let item = NSMenuItem(title: title, action: nil, keyEquivalent: "")
    item.submenu = submenu
    return item
  }

  private func toggle(_ title: String, on: Bool, _ action: Selector) -> NSMenuItem {
    let item = NSMenuItem(title: title, action: action, keyEquivalent: "")
    item.target = self
    item.state = on ? .on : .off
    return item
  }

  private func choice(_ title: String, now: String, _ options: [(name: String, value: String, on: Bool)], _ action: Selector) -> NSMenuItem {
    let submenu = NSMenu()
    for option in options {
      let item = toggle(option.name, on: option.on, action)
      item.representedObject = option.value
      submenu.addItem(item)
    }
    return parent("\(title): \(now)", submenu)
  }

  @objc private func pickKey(_ sender: NSMenuItem) {
    guard let key = (sender.representedObject as? String).flatMap(TriggerKey.init) else { return }
    Settings.key = key
    onKey?(key)
  }

  @objc private func pickModel(_ sender: NSMenuItem) {
    guard let model = sender.representedObject as? String else { return }
    var settings = Settings.engine
    settings.model = model
    Settings.engine = settings
  }

  /// Luka points at a folder a session may start in. Sotto keeps the path and opens nothing in it.
  @objc private func addProject() {
    let panel = NSOpenPanel()
    panel.canChooseDirectories = true
    panel.canChooseFiles = false
    panel.directoryURL = URL(fileURLWithPath: NSHomeDirectory())
    panel.message = "Choose a project folder that Sotto may start Claude sessions in."
    panel.prompt = "Add this project"
    NSApp.activate(ignoringOtherApps: true)
    guard panel.runModal() == .OK, let folder = panel.url else { return }
    AgentSettings.add(folder.path)
  }

  @objc private func removeProject(_ sender: NSMenuItem) {
    if let path = sender.representedObject as? String { AgentSettings.remove(path) }
  }

  @objc private func flipSessionStart() {
    AgentSettings.startsByItself.toggle()
  }

  @objc private func flipConnectors() { ActionSettings.connectors.toggle() }

  /// Luka types the address a mail connector sends from. Sotto cannot ask the connector.
  @objc private func setAccount(_ sender: NSMenuItem) {
    guard let server = (sender.representedObject as? String).flatMap(ActionServer.init(rawValue:)) else { return }
    let alert = NSAlert()
    alert.messageText = "Which address does \(server.label) send from?"
    alert.informativeText = "The card of a mail shows this address as its sender. It is the address of the account your \(server.label) connector is signed in to. Leave it empty to stop Sotto sending from it."
    let field = NSTextField(frame: NSRect(x: 0, y: 0, width: 280, height: 24))
    field.stringValue = ActionSettings.accounts[server] ?? ""
    field.placeholderString = "name@example.com"
    alert.accessoryView = field
    alert.addButton(withTitle: "Save")
    alert.addButton(withTitle: "Cancel")
    alert.window.initialFirstResponder = field
    NSApp.activate(ignoringOtherApps: true)
    guard alert.runModal() == .alertFirstButtonReturn else { return }
    if !ActionSettings.setAccount(server, field.stringValue) { NSSound.beep() }
  }

  @objc private func flipSounds() {
    Settings.sounds.toggle()
    Chime.landed.play()
  }

  @objc private func flipLogin() {
    let app = SMAppService.mainApp
    do {
      if app.status == .enabled { try app.unregister() } else { try app.register() }
    } catch {
      // macOS wants a yes in System Settings, or refused. That page is where it is decided.
      SMAppService.openSystemSettingsLoginItems()
    }
  }

  @objc private func openLogin() { SMAppService.openSystemSettingsLoginItems() }
}
