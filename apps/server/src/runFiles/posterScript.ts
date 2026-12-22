import { PIXEL_SCRIPT } from "../attachments/imageScript.js";

/**
 * Draws an HTML file as a picture with the Mac's own WebKit (ADR 0082 slice 03). It uses the older
 * `WebView` on purpose: that one draws inside this process, so the sandbox around the process
 * holds for the page too. `WKWebView` hands the page to helper processes of the system, and a
 * hostile page then reached the network (measured 2026-12-22).
 *
 * The page comes in on stdin and its scripts run, since many designs draw themselves. The sandbox
 * refuses the network and every file; the delegate below also refuses to go anywhere else, and
 * answers dialogs, so none ever shows on the Mac.
 */
export const POSTER_SCRIPT = PIXEL_SCRIPT + String.raw`
ObjC.import("Cocoa"); ObjC.import("CoreGraphics"); ObjC.import("ImageIO"); ObjC.import("WebKit");

let loaded = false;
let started = false;
const method = (returns, args, implementation) => ({ types: [returns, args], implementation });
ObjC.registerSubclass({ name: "StillGuard", methods: {
  "webView:didFinishLoadForFrame:": method("void", ["id", "id"], (view, frame) => { if (frame.isEqual(view.mainFrame)) loaded = true; }),
  "webView:decidePolicyForNavigationAction:request:frame:decisionListener:": method("void", ["id", "id", "id", "id", "id"], (view, action, request, frame, answer) => {
    const inside = /^about:(blank|srcdoc)$/.test(ObjC.unwrap(request.URL.absoluteString) || "") && !frame.isEqual(view.mainFrame);
    if (!started || inside) { started = true; answer.use; } else answer.ignore;
  }),
  "webView:decidePolicyForNewWindowAction:request:newFrameName:decisionListener:": method("void", ["id", "id", "id", "id", "id"], (view, action, request, name, answer) => { answer.ignore; }),
  "webView:createWebViewWithRequest:": method("id", ["id", "id"], () => $()),
  "webView:runJavaScriptAlertPanelWithMessage:initiatedByFrame:": method("void", ["id", "id", "id"], () => {}),
  "webView:runJavaScriptConfirmPanelWithMessage:initiatedByFrame:": method("bool", ["id", "id", "id"], () => false),
  "webView:runJavaScriptTextInputPanelWithPrompt:defaultText:initiatedByFrame:": method("id", ["id", "id", "id", "id"], () => $()),
  "webView:runBeforeUnloadConfirmPanelWithMessage:initiatedByFrame:": method("bool", ["id", "id", "id"], () => true),
  "webView:runOpenPanelForFileButtonWithResultListener:": method("void", ["id", "id"], (view, answer) => { answer.cancel; }),
  "webView:printFrameView:": method("void", ["id", "id"], () => {})
} });
/** Never on screen, but the page must believe it is: a hidden one runs no animation. */
ObjC.registerSubclass({ name: "StillWindow", superclass: "NSWindow", methods: {
  isVisible: method("bool", [], () => true),
  occlusionState: method("unsigned long", [], () => 8194)
} });

function wait(ms, until) {
  const end = Date.now() + ms;
  while (Date.now() < end && !until()) $.NSRunLoop.currentRunLoop.runUntilDate($.NSDate.dateWithTimeIntervalSinceNow(0.02));
}

function poster(o) {
  const page = $.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile;
  const app = $.NSApplication.sharedApplication;
  app.setActivationPolicy(2);
  // The same picture whether the Mac is light or dark now.
  app.setAppearance($.NSAppearance.appearanceNamed("NSAppearanceNameAqua"));
  const all = $.NSMakeRect(0, 0, o.width, o.height);
  const settings = $.WebPreferences.alloc.initWithIdentifier("still");
  settings.setPrivateBrowsingEnabled(true);
  settings.setUsesPageCache(false);
  settings.setJavaScriptCanOpenWindowsAutomatically(false);
  const view = $.WebView.alloc.initWithFrameFrameNameGroupName(all, $(), $());
  view.setPreferences(settings);
  const guard = $.StillGuard.alloc.init;
  view.setFrameLoadDelegate(guard); view.setPolicyDelegate(guard); view.setUIDelegate(guard);
  view.mainFrame.frameView.setAllowsScrolling(false);
  const window = $.StillWindow.alloc.initWithContentRectStyleMaskBackingDefer(all, 0, 2, false);
  window.setContentView(view);
  view.mainFrame.loadDataMIMETypeTextEncodingNameBaseURL(page, "text/html", "utf-8", $.NSURL.URLWithString("about:blank"));
  wait(o.loadMs, () => loaded);
  wait(o.settleMs, () => false);
  // What still fades in jumps to its end. One that never ends throws, and stays where it is.
  view.stringByEvaluatingJavaScriptFromString("document.getAnimations().forEach((a) => { try { a.finish(); } catch {} })");
  wait(100, () => false);
  const drawn = view.bitmapImageRepForCachingDisplayInRect(all);
  view.cacheDisplayInRectToBitmapImageRep(all, drawn);
  const image = drawn.CGImage;
  // One colour from edge to edge is a page that needed something it did not get.
  if (/^(.{16})\1*$/.test(pixelsOf(image, 96, 64, false).replace(/=+$/, ""))) refuse("malformed");
  return { ok: true, width: o.width, height: o.height, ...still(image, o) };
}

function run(argv) {
  try {
    return JSON.stringify(poster(JSON.parse(argv[0])));
  } catch (error) {
    return JSON.stringify({ ok: false, reason: error.reason || "unavailable" });
  }
}
`;
