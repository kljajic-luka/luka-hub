import SottoCore
import SwiftUI
import UIKit

/// Sotto's keyboard: one slim row (ADR 0086 decision 3).
///
/// It types what he said, what came back for a direction and what he presses. Return is never
/// pressed for him, and no message is ever sent.
final class KeyboardViewController: UIInputViewController {
  private let model = KeyboardModel()
  private var height: NSLayoutConstraint?

  override func viewDidLoad() {
    super.viewDidLoad()
    // It brings its own dictation, and iOS is asked to leave its own microphone key out. Some
    // versions of iOS show it all the same.
    hasDictationKey = true
    model.owner = self
    model.onHeight = { [weak self] in self?.setHeight($0) }

    let host = UIHostingController(rootView: RowView(model: model))
    host.sizingOptions = []
    addChild(host)
    host.view.translatesAutoresizingMaskIntoConstraints = false
    host.view.backgroundColor = .clear
    view.addSubview(host.view)
    let height = view.heightAnchor.constraint(equalToConstant: RowView.height(line: false))
    height.priority = .init(999)
    self.height = height
    NSLayoutConstraint.activate([
      host.view.leadingAnchor.constraint(equalTo: view.leadingAnchor),
      host.view.trailingAnchor.constraint(equalTo: view.trailingAnchor),
      host.view.topAnchor.constraint(equalTo: view.topAnchor),
      host.view.bottomAnchor.constraint(equalTo: view.bottomAnchor),
      height,
    ])
    host.didMove(toParent: self)
  }

  override func viewWillAppear(_ animated: Bool) {
    super.viewWillAppear(animated)
    model.appear(fullAccess: hasFullAccess, switchKey: needsInputModeSwitchKey)
  }

  override func viewWillDisappear(_ animated: Bool) {
    super.viewWillDisappear(animated)
    model.disappear()
  }

  override func textDidChange(_ textInput: UITextInput?) {
    super.textDidChange(textInput)
    model.fieldChanged()
  }

  /// Undo leaves when the cursor moves.
  override func selectionDidChange(_ textInput: UITextInput?) {
    super.selectionDidChange(textInput)
    model.fieldChanged()
  }

  override func didReceiveMemoryWarning() {
    super.didReceiveMemoryWarning()
    model.memoryIsShort()
  }

  private func setHeight(_ value: CGFloat) {
    guard let height, height.constant != value else { return }
    height.constant = value
  }
}
