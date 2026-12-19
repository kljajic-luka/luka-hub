import AVFoundation
import PhotosUI
import UIKit
import UniformTypeIdentifiers
import WebKit

/// The rules of a native pick, kept apart from UIKit so they can be tested (iPhone audit F56).
enum AttachmentPickLogic {
  /// ADR 0064 §2: twenty files in one message. The page checks it again before any upload.
  static let maxFiles = 20

  /// How many more the picker may offer, given the tiles the draft already holds. 0: none.
  static func selectionLimit(held: Int, pageLimit: Int?) -> Int {
    let room = max(0, maxFiles - max(0, held))
    guard let pageLimit else { return room }
    return max(0, min(room, pageLimit))
  }

  enum Source: String { case photos, camera, files, paste }

  /// Why nothing came back. Only these fixed words cross the bridge: never an error's own
  /// text, which can carry a path.
  enum Unavailable: String { case cancelled, denied, unavailable, missing_bytes }

  /// A file's name as the page may show it: the last path part, without control characters,
  /// at most 120 characters, never empty. The page cleans it again (`sanitizeAttachmentFilename`).
  static func safeName(_ raw: String?, fallback: String) -> String {
    let last = (raw ?? "").split(whereSeparator: { $0 == "/" || $0 == "\\" }).last.map(String.init) ?? ""
    let cleaned = String(last.unicodeScalars.filter { !CharacterSet.controlCharacters.contains($0) }.map(Character.init))
      .trimmingCharacters(in: .whitespacesAndNewlines)
    let name = cleaned.isEmpty || cleaned == "." || cleaned == ".." ? fallback : cleaned
    guard name.count > 120 else { return name }
    let ext = (name as NSString).pathExtension
    let keep = ext.isEmpty ? 120 : max(1, 119 - ext.count)
    return ext.isEmpty ? String(name.prefix(keep)) : String(name.prefix(keep)) + "." + ext
  }

  /// The camera row (decision D5): no camera says so once; a refused permission says denied.
  static func cameraState(available: Bool, status: AVAuthorizationStatus) -> Unavailable? {
    if !available { return .unavailable }
    switch status {
    case .denied, .restricted: return .denied
    default: return nil
    }
  }
}

/// Picked files wait here, each under an unguessable id, until the page reads them once through
/// `luka-pick://` (decision D1: no base64 through `evaluateJavaScript`). Nothing uploads from
/// here: the page turns the bytes into a `File` and its own checks run before any upload.
@MainActor
final class AttachmentPickStore: NSObject, WKURLSchemeHandler {
  static let scheme = "luka-pick"

  struct Entry { let url: URL; let name: String; let mime: String; let size: Int }
  private var entries: [String: Entry] = [:]
  private let root: URL

  init(root: URL = FileManager.default.temporaryDirectory.appendingPathComponent("luka-picks", isDirectory: true)) {
    self.root = root
    super.init()
    // Picks a page never read (the app was killed) go at the next launch.
    try? FileManager.default.removeItem(at: root)
    try? FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
  }

  /// Copies a picked file in and returns the address the page reads it from.
  func add(copying source: URL, name: String, mime: String) -> [String: Any]? {
    let id = UUID().uuidString.lowercased()
    let target = root.appendingPathComponent(id)
    do {
      try FileManager.default.copyItem(at: source, to: target)
    } catch { return nil }
    return register(id: id, at: target, name: name, mime: mime)
  }

  func add(data: Data, name: String, mime: String) -> [String: Any]? {
    let id = UUID().uuidString.lowercased()
    let target = root.appendingPathComponent(id)
    do { try data.write(to: target, options: .completeFileProtection) } catch { return nil }
    return register(id: id, at: target, name: name, mime: mime)
  }

  private func register(id: String, at url: URL, name: String, mime: String) -> [String: Any] {
    let size = (try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
    entries[id] = Entry(url: url, name: name, mime: mime, size: size)
    return ["filename": name, "mimeType": mime, "sizeBytes": size, "url": "\(Self.scheme)://file/\(id)"]
  }

  /// Ids of files still waiting, for tests.
  var waiting: Int { entries.count }

  func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
    let id = task.request.url?.lastPathComponent ?? ""
    guard task.request.url?.host == "file", let entry = entries.removeValue(forKey: id),
          let data = try? Data(contentsOf: entry.url, options: .mappedIfSafe) else {
      task.didFailWithError(URLError(.fileDoesNotExist))
      return
    }
    try? FileManager.default.removeItem(at: entry.url)
    // The page is http(s) on the hub, so this is a cross-origin read: allow it, and only it.
    let origin = webView.url.flatMap { url -> String? in
      guard let scheme = url.scheme, let host = url.host else { return nil }
      return "\(scheme)://\(host)" + (url.port.map { ":\($0)" } ?? "")
    } ?? "null"
    let response = HTTPURLResponse(url: task.request.url!, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: [
      "Content-Type": entry.mime,
      "Content-Length": String(data.count),
      "Access-Control-Allow-Origin": origin,
      "Cache-Control": "no-store"
    ])!
    task.didReceive(response)
    task.didReceive(data)
    task.didFinish()
  }

  func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}
}

/// Opens Photos, Files or the camera straight from the bar's ＋ menu (iPhone audit F56 A): one
/// tap, no second menu. Each pick answers the page once: `attachFiles` or `attachUnavailable`.
@MainActor
final class AttachmentPicker: NSObject {
  typealias Reply = (_ message: [String: Any]) -> Void

  let store: AttachmentPickStore
  private var reply: Reply?
  private var pendingSource: AttachmentPickLogic.Source?
  private var pendingKey = ""
  private var pendingLimit = AttachmentPickLogic.maxFiles
  /// The bar's keyboard state when the picker opened, to give it back after.
  var onFinish: (() -> Void)?

  init(store: AttachmentPickStore) {
    self.store = store
  }

  var isPicking: Bool { pendingSource != nil }

  func open(_ raw: String, key: String, limit: Int, from presenter: UIViewController?, reply: @escaping Reply) {
    // A second tap while one is open does nothing: one pick, one answer.
    guard !isPicking, let source = AttachmentPickLogic.Source(rawValue: raw), source != .paste else { return }
    pendingSource = source
    pendingKey = key
    pendingLimit = limit
    self.reply = reply
    guard limit > 0 else { return finish(.unavailable) }
    #if DEBUG
    if let fixture = UserDefaults.standard.string(forKey: "attachFixture"), !fixture.isEmpty {
      return runFixture(fixture, source: source, limit: limit)
    }
    #endif
    guard let presenter else { return finish(.unavailable) }
    switch source {
    case .photos: presentPhotos(from: presenter, limit: limit)
    case .files: presentFiles(from: presenter)
    case .camera: presentCamera(from: presenter)
    case .paste: break
    }
  }

  /// A picker that could not be shown answers at once: otherwise no delegate ever fires and
  /// every later tap would be ignored as "already picking".
  private func show(_ controller: UIViewController, from presenter: UIViewController) {
    presenter.present(controller, animated: true)
    DispatchQueue.main.async { [weak self, weak controller] in
      guard let self, self.isPicking else { return }
      if controller?.presentingViewController == nil { self.finish(.unavailable) }
    }
  }

  // MARK: Photos

  private func presentPhotos(from presenter: UIViewController, limit: Int) {
    var config = PHPickerConfiguration()
    config.filter = .images
    config.selectionLimit = limit
    config.selection = .ordered
    // HEIC becomes JPEG where it can, which every engine reads.
    config.preferredAssetRepresentationMode = .compatible
    let picker = PHPickerViewController(configuration: config)
    picker.delegate = self
    show(picker, from: presenter)
  }

  private func load(_ results: [PHPickerResult]) {
    guard !results.isEmpty else { return finish(.cancelled) }
    let picked = PickedBox(count: results.count)
    let group = DispatchGroup()
    for (index, result) in results.enumerated() {
      let provider = result.itemProvider
      let type = [UTType.jpeg, .png, .heic, .image].first { provider.hasItemConformingToTypeIdentifier($0.identifier) }
      guard let type else { continue }
      group.enter()
      let suggested = provider.suggestedName
      provider.loadFileRepresentation(forTypeIdentifier: type.identifier) { url, _ in
        // The url lives only inside this callback: copy it before returning.
        let fileType = url.flatMap { UTType(filenameExtension: $0.pathExtension) } ?? type
        let ext = fileType.preferredFilenameExtension ?? "jpg"
        let base = AttachmentPickLogic.safeName(suggested, fallback: "Photo \(index + 1)")
        let name = (base as NSString).pathExtension.isEmpty ? "\(base).\(ext)" : base
        let mime = fileType.preferredMIMEType ?? "image/jpeg"
        let copy = url.flatMap { source -> URL? in
          let tmp = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
          return (try? FileManager.default.copyItem(at: source, to: tmp)) != nil ? tmp : nil
        }
        Task { @MainActor in
          if let copy {
            picked.files[index] = self.store.add(copying: copy, name: name, mime: mime)
            try? FileManager.default.removeItem(at: copy)
          }
          group.leave()
        }
      }
    }
    group.notify(queue: .main) { [weak self] in
      Task { @MainActor in self?.deliver(picked.files.compactMap { $0 }, dropped: picked.files.filter { $0 == nil }.count) }
    }
  }

  // MARK: Files

  private func presentFiles(from presenter: UIViewController) {
    let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.item], asCopy: true)
    picker.allowsMultipleSelection = true
    picker.delegate = self
    show(picker, from: presenter)
  }

  private func take(_ urls: [URL]) {
    guard !urls.isEmpty else { return finish(.cancelled) }
    // The document picker has no limit of its own: the rest past the room left is counted, not lost silently.
    let kept = Array(urls.prefix(pendingLimit))
    var dropped = urls.count - kept.count
    let files: [[String: Any]] = kept.compactMap { url in
      let type = UTType(filenameExtension: url.pathExtension)
      let name = AttachmentPickLogic.safeName(url.lastPathComponent, fallback: "File")
      // A copy that went away (an expired selection) is counted too.
      guard let entry = store.add(copying: url, name: name, mime: type?.preferredMIMEType ?? "application/octet-stream") else {
        dropped += 1
        return nil
      }
      try? FileManager.default.removeItem(at: url)
      return entry
    }
    for url in urls.dropFirst(kept.count) { try? FileManager.default.removeItem(at: url) }
    deliver(files, dropped: dropped)
  }

  // MARK: Camera

  private func presentCamera(from presenter: UIViewController) {
    let available = UIImagePickerController.isSourceTypeAvailable(.camera)
    let status = AVCaptureDevice.authorizationStatus(for: .video)
    if let reason = AttachmentPickLogic.cameraState(available: available, status: status) { return finish(reason) }
    let show = { [weak self] in
      guard let self else { return }
      let picker = UIImagePickerController()
      picker.sourceType = .camera
      picker.mediaTypes = [UTType.image.identifier]
      picker.delegate = self
      self.show(picker, from: presenter)
    }
    if status == .notDetermined {
      AVCaptureDevice.requestAccess(for: .video) { granted in
        Task { @MainActor [weak self] in granted ? show() : self?.finish(.denied) }
      }
    } else { show() }
  }

  // MARK: answers

  /// `dropped`: picked but not delivered (past the room left, or unreadable). The page says it once.
  private func deliver(_ files: [[String: Any]], dropped: Int) {
    guard let source = pendingSource else { return }
    if files.isEmpty { return finish(dropped > 0 ? .missing_bytes : .cancelled) }
    var message: [String: Any] = ["type": "attachFiles", "key": pendingKey, "source": source.rawValue,
                                  "pickId": UUID().uuidString.lowercased(), "files": files]
    if dropped > 0 { message["dropped"] = dropped }
    end(with: message)
  }

  private func finish(_ reason: AttachmentPickLogic.Unavailable) {
    guard let source = pendingSource else { return }
    end(with: ["type": "attachUnavailable", "key": pendingKey, "source": source.rawValue, "reason": reason.rawValue])
  }

  private func end(with message: [String: Any]) {
    let send = reply
    pendingSource = nil
    reply = nil
    send?(message)
    onFinish?()
  }

  /// A picture or file put in with the field's own Paste (F61 A). Only called from that action.
  func paste(images: [UIImage], key: String, reply: Reply) {
    let files = images.enumerated().compactMap { index, image -> [String: Any]? in
      guard let data = image.pngData() else { return nil }
      return store.add(data: data, name: images.count == 1 ? "Pasted picture.png" : "Pasted picture \(index + 1).png", mime: "image/png")
    }
    guard !files.isEmpty else { return }
    reply(["type": "attachFiles", "key": key, "source": "paste", "pickId": UUID().uuidString.lowercased(), "files": files])
  }

  #if DEBUG
  /// UI tests only (`-attachFixture <mode>`): the system pickers run in another process that
  /// XCUITest cannot drive. `cancel`, `denied`, `unavailable`, `missing`, or a number of synthetic
  /// files (pictures and one text file), made here; never a real photo or file.
  private func runFixture(_ mode: String, source: AttachmentPickLogic.Source, limit: Int) {
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { [weak self] in
      guard let self else { return }
      switch mode {
      case "cancel": self.finish(.cancelled)
      case "denied": self.finish(.denied)
      case "unavailable": self.finish(.unavailable)
      case "missing": self.finish(.missing_bytes)
      default:
        let count = min(limit, max(1, Int(mode) ?? 2))
        let files = (0..<count).compactMap { n -> [String: Any]? in
          if source == .files && n == count - 1 {
            return self.store.add(data: Data("Synthetic notes \(n + 1)\n".utf8), name: "fixture-notes-\(n + 1).txt", mime: "text/plain")
          }
          return self.store.add(data: Self.fixturePicture(n), name: "fixture-\(n + 1).png", mime: "image/png")
        }
        self.deliver(files, dropped: 0)
      }
    }
  }

  static func fixturePicture(_ n: Int) -> Data {
    let hues: [UIColor] = [.systemTeal, .systemOrange, .systemIndigo, .systemPink, .systemGreen]
    let renderer = UIGraphicsImageRenderer(size: CGSize(width: 64, height: 48), format: {
      let f = UIGraphicsImageRendererFormat(); f.scale = 1; return f
    }())
    return renderer.pngData { ctx in
      hues[n % hues.count].setFill()
      ctx.fill(CGRect(x: 0, y: 0, width: 64, height: 48))
      UIColor.white.setFill()
      ctx.fill(CGRect(x: 8 + n * 6, y: 16, width: 12, height: 12))
    }
  }
  #endif
}

/// The picked photos in their picked order, filled in as each one finishes copying.
@MainActor
private final class PickedBox: @unchecked Sendable {
  var files: [[String: Any]?]
  init(count: Int) { files = Array(repeating: nil, count: count) }
}

extension AttachmentPicker: PHPickerViewControllerDelegate {
  nonisolated func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
    Task { @MainActor in
      picker.dismiss(animated: true)
      self.load(results)
    }
  }
}

extension AttachmentPicker: UIDocumentPickerDelegate {
  nonisolated func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
    Task { @MainActor in self.take(urls) }
  }

  nonisolated func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
    Task { @MainActor in self.finish(.cancelled) }
  }
}

extension AttachmentPicker: UIImagePickerControllerDelegate, UINavigationControllerDelegate {
  nonisolated func imagePickerController(_ picker: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
    let data = (info[.originalImage] as? UIImage)?.jpegData(compressionQuality: 0.9)
    Task { @MainActor in
      picker.dismiss(animated: true)
      guard let data, let entry = self.store.add(data: data, name: "Camera photo.jpg", mime: "image/jpeg") else {
        return self.finish(.missing_bytes)
      }
      self.deliver([entry], dropped: 0)
    }
  }

  nonisolated func imagePickerControllerDidCancel(_ picker: UIImagePickerController) {
    Task { @MainActor in
      picker.dismiss(animated: true)
      self.finish(.cancelled)
    }
  }
}
