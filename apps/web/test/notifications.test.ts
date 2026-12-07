import { describe, expect, it } from "vitest";
import { shouldFireDesktopNotification } from "../src/utils/notifications.ts";

describe("shouldFireDesktopNotification", () => {
  it("fires only when permission is granted, user enabled it, and page is hidden", () => {
    expect(
      shouldFireDesktopNotification({
        permission: "granted",
        enabled: true,
        documentHidden: true,
        moment: "done"
      })
    ).toBe(true);

    expect(
      shouldFireDesktopNotification({
        permission: "granted",
        enabled: true,
        documentHidden: false,
        moment: "done"
      })
    ).toBe(false);

    expect(
      shouldFireDesktopNotification({
        permission: "default",
        enabled: true,
        documentHidden: true,
        moment: "error"
      })
    ).toBe(false);

    expect(
      shouldFireDesktopNotification({
        permission: "granted",
        enabled: false,
        documentHidden: true,
        moment: "needs_you"
      })
    ).toBe(false);
  });
});
