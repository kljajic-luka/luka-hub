import Foundation

/// Reads the provisioning profile's expiry, so the app can say when the 7-day free signing runs out.
// # REASON: no secret here; this parses the public ExpirationDate of the app's own embedded profile.
enum SigningInfo {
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

  static var expiryText: String {
    guard let expiry else { return "Not signed (Simulator)" }
    let days = Calendar.current.dateComponents([.day], from: Date(), to: expiry).day ?? 0
    let date = expiry.formatted(date: .abbreviated, time: .shortened)
    return days >= 0 ? "\(date) (\(days) d)" : "Expired \(date)"
  }
}
