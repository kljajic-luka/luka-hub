import SwiftUI
import UIKit
import WebKit

// Session 10. The page owns filtering, authorization and dispatch; UIKit owns the search
// field, list and dismissal. A new document, session or edit invalidates an old selection.
@MainActor
final class DiscoveryPresenter {
  weak var page: WKWebView?
  weak var sheets: SheetModel?
  private var current: DiscoveryList?
  private(set) var controller: UINavigationController?
  private var key: String?
  private var finalReply: (kind: String, revision: Int, value: String?)?

  func reset() {
    key = nil
    finalReply = nil
    sheets?.hideDiscovery()
    if sheets?.discoveryOnScreen != true { current = nil; controller = nil }
  }

  // Only SwiftUI's shared sheet host delivers dismissal. Do not present another UIKit modal.
  func didDismiss() {
    let old = key
    let answer = finalReply
    key = nil
    finalReply = nil
    current = nil
    controller = nil
    if let old { reply(old, answer?.kind ?? "cancel", revision: answer?.revision ?? 0, value: answer?.value) }
  }

  private func reply(_ key: String, _ kind: String, revision: Int, value: String? = nil) {
    var body: [String: Any] = ["session": key, "kind": kind, "revision": revision]
    if kind == "query" { body["query"] = value }
    if kind == "choose" { body["id"] = value }
    guard let data = try? JSONSerialization.data(withJSONObject: body),
          let json = String(data: data, encoding: .utf8) else { return }
    page?.evaluateJavaScript("window.__lukaDiscoveryReply?.(\(json))", completionHandler: nil)
  }

  func receive(_ body: [String: Any]) {
    guard let session = body["session"] as? String, !session.isEmpty, session.count <= 64,
          let op = body["op"] as? String else { return }
    if op == "open" {
      guard key == nil, controller == nil, page?.window != nil, let sheets, sheets.canShowDiscovery else {
        reply(session, "fallback", revision: 0)
        return
      }
      let list = DiscoveryList(style: .insetGrouped)
      current = list
      key = session
      list.initial = body["query"] as? String ?? ""
      list.answer = { [weak self, weak list] kind, revision, value in
        guard let self, self.key == session, let list, self.current === list else { return }
        if kind == "query" {
          self.reply(session, kind, revision: revision, value: value)
        } else {
          self.finalReply = (kind, revision, value)
          self.sheets?.hideDiscovery()
        }
      }
      controller = UINavigationController(rootViewController: list)
      sheets.showDiscovery()
    } else if key == session, op == "close" { reset() }
    else if key == session, op == "rows",
            let revision = body["revision"] as? Int,
            let rows = body["rows"] as? [[String: Any]] { current?.update(rows, revision: revision, status: body["status"] as? String ?? "") }
  }
}

// Embedded by NativeSheets, which owns the one sheet for web content, Settings and Search.
struct DiscoverySurface: UIViewControllerRepresentable {
  let navigation: UINavigationController
  func makeUIViewController(context: Context) -> UINavigationController { navigation }
  func updateUIViewController(_ controller: UINavigationController, context: Context) {}
}

@MainActor
private final class DiscoveryList: UITableViewController, UISearchBarDelegate {
  struct Row: Equatable {
    let id: String
    let title: String
    let detail: String
    let group: String
    let marked: [NSRange]
  }
  var initial = ""
  var answer: ((String, Int, String?) -> Void)?
  private var revision = 0
  private var currentRows: [String: Row] = [:]
  private var pending: [[String: Any]] = []
  private var pendingStatus = ""
  private let search = UISearchBar()
  private var source: UITableViewDiffableDataSource<Int, String>!
  private var selected: String?
  private var lostSelection = false
  private var pressed: String?
  private var settled = false
  private let empty = UILabel()

  override func viewDidLoad() {
    super.viewDidLoad()
    title = "Search"
    navigationItem.leftBarButtonItem = UIBarButtonItem(barButtonSystemItem: .cancel, target: self, action: #selector(cancel))
    search.searchBarStyle = .minimal
    search.placeholder = "Threads, messages and actions"
    search.searchTextField.accessibilityLabel = "Search threads, messages and actions"
    search.searchTextField.autocapitalizationType = .none
    search.searchTextField.autocorrectionType = .no
    search.searchTextField.inputAssistantItem.leadingBarButtonGroups = []
    search.searchTextField.inputAssistantItem.trailingBarButtonGroups = []
    search.text = initial
    search.delegate = self
    navigationItem.titleView = search
    empty.text = "No results"
    empty.textAlignment = .center
    empty.font = .preferredFont(forTextStyle: .body)
    tableView.rowHeight = UITableView.automaticDimension
    tableView.estimatedRowHeight = 58
    tableView.keyboardDismissMode = .interactive
    let hint = UILabel()
    hint.numberOfLines = 0
    hint.text = "> Actions · @ Projects and threads · / Quick actions"
    hint.textAlignment = .center
    hint.font = .preferredFont(forTextStyle: .footnote)
    hint.adjustsFontForContentSizeCategory = true
    hint.frame.size.height = 52
    tableView.tableFooterView = hint
    source = UITableViewDiffableDataSource<Int, String>(tableView: tableView) { [weak self] table, _, id in
      guard let row = self?.currentRows[id] else { return nil }
      let cell = table.dequeueReusableCell(withIdentifier: "discovery") ?? UITableViewCell(style: .subtitle, reuseIdentifier: "discovery")
      var content = cell.defaultContentConfiguration()
      let title = NSMutableAttributedString(string: row.title)
      for range in row.marked {
        title.addAttribute(.font, value: UIFont.preferredFont(forTextStyle: .headline), range: range)
      }
      content.attributedText = title
      content.secondaryText = row.detail.isEmpty ? row.group : "\(row.group) · \(row.detail)"
      content.secondaryTextProperties.numberOfLines = 2
      cell.contentConfiguration = content
      cell.accessibilityTraits.insert(.button)
      return cell
    }
    update(pending, revision: revision, status: pendingStatus)
  }

  override func viewDidAppear(_ animated: Bool) {
    super.viewDidAppear(animated)
    search.searchTextField.becomeFirstResponder()
  }

  func update(_ raw: [[String: Any]], revision: Int, status: String = "") {
    guard revision == self.revision, !settled else { return }
    guard isViewLoaded, source != nil else { pending = raw; pendingStatus = status; return }
    var ids: [String] = [], rows: [String: Row] = [:]
    for item in raw {
      guard let id = item["id"] as? String, let title = item["title"] as? String, rows[id] == nil else { continue }
      let detail = [item["detail"] as? String, item["shortcut"] as? String].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")
      let length = (title as NSString).length
      let marked = (item["ranges"] as? [[Int]] ?? []).compactMap { pair -> NSRange? in
        guard pair.count == 2, pair[0] >= 0, pair[1] > pair[0], pair[1] <= length else { return nil }
        return NSRange(location: pair[0], length: pair[1] - pair[0])
      }
      rows[id] = Row(id: id, title: title, detail: detail, group: item["group"] as? String ?? "", marked: marked)
      ids.append(id)
    }
    let old = currentRows
    currentRows = rows
    var snapshot = NSDiffableDataSourceSnapshot<Int, String>()
    snapshot.appendSections([0])
    snapshot.appendItems(ids)
    snapshot.reconfigureItems(ids.filter { old[$0] != nil && old[$0] != rows[$0] })
    source.apply(snapshot, animatingDifferences: false)
    if let id = selected, !ids.contains(id) { selected = nil; lostSelection = true }
    empty.text = status.isEmpty ? "No results" : status
    tableView.backgroundView = ids.isEmpty ? empty : nil
  }

  func searchBar(_ searchBar: UISearchBar, textDidChange text: String) {
    revision += 1
    selected = nil
    lostSelection = false
    pressed = nil
    update([], revision: revision)
    answer?("query", revision, text)
  }
  func searchBarSearchButtonClicked(_ searchBar: UISearchBar) {
    guard searchBar.searchTextField.markedTextRange == nil else { return }
    if !lostSelection, let id = selected ?? source.snapshot().itemIdentifiers.first { choose(id) }
    else { searchBar.resignFirstResponder() }
  }
  override func tableView(_ tableView: UITableView, didHighlightRowAt indexPath: IndexPath) {
    pressed = source.itemIdentifier(for: indexPath)
  }
  override func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
    guard let id = source.itemIdentifier(for: indexPath), pressed == nil || pressed == id else { return }
    choose(id)
  }
  private func choose(_ id: String) {
    guard !settled, currentRows[id] != nil else { return }
    settled = true
    answer?("choose", revision, id)
  }
  @objc private func cancel() {
    guard !settled else { return }
    settled = true
    answer?("cancel", revision, nil)
  }
  override func accessibilityPerformEscape() -> Bool { cancel(); return true }
  override var keyCommands: [UIKeyCommand]? {
    [(UIKeyCommand.inputEscape, #selector(cancel)), (UIKeyCommand.inputUpArrow, #selector(moveSelection(_:))), (UIKeyCommand.inputDownArrow, #selector(moveSelection(_:)))].map { input, action in
      UIKeyCommand(input: input, modifierFlags: [], action: action)
    }
  }
  @objc private func moveSelection(_ command: UIKeyCommand) {
    guard search.searchTextField.markedTextRange == nil else { return }
    let ids = source.snapshot().itemIdentifiers
    guard !ids.isEmpty else { return }
    let delta = command.input == UIKeyCommand.inputDownArrow ? 1 : -1
    let prior = selected.flatMap { ids.firstIndex(of: $0) } ?? (delta > 0 ? -1 : ids.count)
    let next = min(ids.count - 1, max(0, prior + delta))
    selected = ids[next]
    lostSelection = false
    tableView.selectRow(at: source.indexPath(for: ids[next]), animated: false, scrollPosition: .middle)
  }
}
