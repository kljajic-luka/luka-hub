import SottoCore

/// Code the Mac app and the iPhone app share that needs Apple's frameworks (ADR 0086).
///
/// The rules do not belong here. Whatever decides something about a take is in `SottoCore`,
/// which imports only Foundation and is table-tested.
public enum SottoModels {}
