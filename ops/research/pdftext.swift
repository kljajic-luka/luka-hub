// Prints a PDF's text, page by page, for `npm run research -- add` (ADR 0030).
// PDFKit ships with macOS, so no PDF tool needs installing.
import Foundation
import PDFKit

let args = CommandLine.arguments
guard args.count == 2, let doc = PDFDocument(url: URL(fileURLWithPath: args[1])) else {
  fputs("cannot open the PDF\n", stderr)
  exit(1)
}
for index in 0..<doc.pageCount {
  print("\n=== page \(index + 1) ===\n\(doc.page(at: index)?.string ?? "")")
}
