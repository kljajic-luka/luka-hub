/// A single front window snapshot. Never truncate a selection and then replace the whole thing.
public struct ScreenContext: Equatable, Sendable {
  public static let limit = 6000
  public let appName: String?
  public let windowTitle: String?
  public let selectedText: String?
  public let visibleText: String?
  /// Local checks for a changed selection. Never part of the prompt.
  public let process: Int32?
  public let location: Int?
  public let elementID: UInt?

  public init(appName: String? = nil, windowTitle: String? = nil, selectedText: String? = nil, visibleText: String? = nil,
    process: Int32? = nil, location: Int? = nil, elementID: UInt? = nil
  ) {
    self.process = process
    self.location = location
    self.elementID = elementID
    func bounded(_ value: String?, _ limit: Int) -> String? {
      guard let value, !value.isEmpty, value.utf16.count <= limit else { return nil }
      return value
    }
    self.appName = bounded(appName, 128)
    self.windowTitle = bounded(windowTitle, 512)
    self.selectedText = bounded(selectedText, Self.limit)
    self.visibleText = selectedText?.isEmpty == false ? nil : bounded(visibleText, Self.limit)
  }
}
