import Foundation
import UserNotifications

/// Reads the provisioning profile's expiry, so the app can say when the 7-day free signing runs out.
// # REASON: no secret here; this parses the public ExpirationDate of the app's own embedded profile.
enum SigningInfo {
  private static let reminderId = "signing-expiry-day6"

  static var expiry: Date? {
    guard let url = Bundle.main.url(forResource: "embedded", withExtension: "mobileprovision"),
          let data = try? Data(contentsOf: url),
          let start = data.range(of: Data("<?xml".utf8)),
          let end = data.range(of: Data("</plist>".utf8), in: start.lowerBound..<data.endIndex),
          let plist = try? PropertyListSerialization.propertyList(
            from: data.subdata(in: start.lowerBound..<end.upperBound), format: nil) as? [String: Any]
    else { return nil }
    return plist["ExpirationDate"] as? Date
  }

  /// Exact whole days left (>= 0 before expiry, < 0 once expired), avoiding Calendar off-by-one.
  static var daysRemaining: Int? {
    guard let expiry else { return nil }
    let seconds = expiry.timeIntervalSinceNow
    if seconds < 0 { return -1 }
    return Int(floor(seconds / 86_400))
  }

  static var expiryBannerText: String? {
    guard let expiry else { return nil }
    let seconds = expiry.timeIntervalSinceNow
    if seconds < 0 {
      return "Signing expired — reinstall from Xcode to keep opening Luka Hub."
    }
    let days = Int(floor(seconds / 86_400))
    if days <= 2 {
      if days == 0 {
        let hours = max(1, Int(ceil(seconds / 3_600)))
        return "Signing expires in \(hours)h — reinstall from Xcode today."
      }
      return "Signing expires in \(days)d — reinstall from Xcode soon."
    }
    return nil
  }

  static var expiryText: String {
    guard let expiry else { return "Not signed (Simulator)" }
    let seconds = expiry.timeIntervalSinceNow
    let date = expiry.formatted(date: .abbreviated, time: .shortened)
    if seconds < 0 { return "Expired \(date)" }
    let days = Int(floor(seconds / 86_400))
    if days == 0 {
      let hours = max(1, Int(ceil(seconds / 3_600)))
      return "\(date) (\(hours) h)"
    }
    return "\(date) (\(days) d)"
  }

  /// Schedules a Day-6 local reminder (~24 hours before expiry) on device builds.
  static func scheduleExpiryReminderIfNeeded() {
    guard let expiry else { return }
    let center = UNUserNotificationCenter.current()
    center.removePendingNotificationRequests(withIdentifiers: [reminderId])

    let triggerDate = expiry.addingTimeInterval(-86_400)
    guard triggerDate.timeIntervalSinceNow > 60 else { return }

    center.getNotificationSettings { settings in
      let schedule = {
        let content = UNMutableNotificationContent()
        content.title = "Luka Hub signing expires tomorrow"
        content.body = "Connect your iPhone to your Mac and reinstall from Xcode to avoid being locked out."
        content.sound = .default

        let comps = Calendar.current.dateComponents([.year, .month, .day, .hour, .minute], from: triggerDate)
        let trigger = UNCalendarNotificationTrigger(dateMatching: comps, repeats: false)
        let req = UNNotificationRequest(identifier: reminderId, content: content, trigger: trigger)
        center.add(req, withCompletionHandler: nil)
      }

      switch settings.authorizationStatus {
      case .authorized, .provisional, .ephemeral:
        schedule()
      case .notDetermined:
        center.requestAuthorization(options: [.alert, .sound, .badge]) { granted, _ in
          if granted { schedule() }
        }
      default:
        break
      }
    }
  }
}
