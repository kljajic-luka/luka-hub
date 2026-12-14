const COMPOSER = 'textarea[aria-label="Message"]';
const AUTO_RUN_INPUT = '.glance-add textarea[aria-label="What should be fixed?"]';
const AUTO_RUN_CARD = ".glance-card, .glance-sheet";
const TRANSCRIBED_TEXT = "Fix the sidebar scroll jump";

const TRANSCRIBE_STUB = `(() => {
  if (window.__autoRunMicStub) return;
  window.__autoRunMicStub = true;
  window.__transcribeCalls = 0;
  window.__tidyCalls = 0;
  window.__voiceVaultCalls = 0;
  const realFetch = window.fetch.bind(window);
  window.fetch = (input, init) => {
    const raw = typeof input === "string" ? input : input instanceof Request ? input.url : String(input);
    const pathname = new URL(raw, window.location.href).pathname;
    if (pathname === "/api/transcribe/status" || pathname === "/api/transcribe/warm") {
      return Promise.resolve(
        new Response(JSON.stringify({ available: true, running: true, model: "ggml-medium.en.bin", language: "en" }), {
          status: 200,
          headers: { "content-type": "application/json" }
        })
      );
    }
    if (pathname === "/api/transcribe") {
      window.__transcribeCalls += 1;
      return Promise.resolve(
        new Response(JSON.stringify({ text: ${JSON.stringify(TRANSCRIBED_TEXT)}, ms: 42 }), {
          status: 200,
          headers: { "content-type": "application/json" }
        })
      );
    }
    if (pathname === "/api/prompt/tidy/stream") {
      window.__tidyCalls += 1;
    }
    if (pathname.startsWith("/api/voice/recordings")) {
      window.__voiceVaultCalls += 1;
    }
    return realFetch(input, init);
  };
})();`;

async function openAutoRunCard(page) {
  const mode = await page.evaluate(`(() => {
    if (document.querySelector('button[data-auto-run-door]')) return "door";
    if (document.querySelector('button.glance-pill')) return "pill";
    if (document.querySelector('[data-craft="title-menu"]')) return "menu";
    return "none";
  })()`);
  if (mode === "door") {
    await page.click('button[data-auto-run-door]');
  } else if (mode === "pill") {
    await page.click("button.glance-pill");
  } else if (mode === "menu") {
    await page.click('[data-craft="title-menu"]');
    await page.click('[data-menu-item="friction"]');
  } else {
    throw new Error("Could not find Auto-runs trigger on /thread");
  }
  await page.waitFor(AUTO_RUN_INPUT);
}

export default async function ({ page, base, assert, control }) {
  // Reload with the transcriber stub installed before any VoiceButton mounts.
  await page.addInitScript(TRANSCRIBE_STUB);
  await page.goto(`${base}/`);
  await page.waitFor("#root > *", 15_000);
  await page.clickText("Metronome click sound");
  await page.waitFor(COMPOSER, 10_000);

  await control("Thread composer has an enabled microphone button and Auto-runs card opens with its input", async () => {
    const threadMicReady = await page.evaluate(
      `Boolean(document.querySelector('button[aria-label="Dictate"]:not([disabled])'))`
    );
    assert.ok(threadMicReady, "expected thread composer Dictate button to be enabled when transcriber is available");
    await openAutoRunCard(page);
    const hasInputAndChip = await page.evaluate(
      `Boolean(document.querySelector(${JSON.stringify(AUTO_RUN_INPUT)}) && document.querySelector('.glance-add button.glance-chip'))`
    );
    assert.ok(hasInputAndChip, "expected Auto-runs card to open with its input and agent chip");
  });

  const hasAutoRunMic = await page.evaluate(
    `Boolean(document.querySelector('.glance-add button[aria-label="Dictate"]:not([disabled])'))`
  );
  assert.ok(hasAutoRunMic, "Auto-runs input should include an enabled Dictate microphone button");

  const extras = await page.evaluate(`(() => {
    const card = document.querySelector(${JSON.stringify(AUTO_RUN_CARD)});
    if (!card) return { missingCard: true };
    const hasTidyButton = Boolean(
      card.querySelector("button[data-tidy-button]") ||
      [...card.querySelectorAll("button")].some((b) => /tidy\\s*up/i.test(b.textContent || b.getAttribute("aria-label") || ""))
    );
    return {
      recent: Boolean(card.querySelector('button[aria-label^="Recent recordings"]')),
      pocket: Boolean(card.querySelector('button[aria-label="Pocket mode"]')),
      tidy: hasTidyButton
    };
  })()`);
  assert.deepEqual(
    extras,
    { recent: false, pocket: false, tidy: false },
    "Auto-runs microphone should be plain with no Recent recordings, Pocket mode, or Tidy up button"
  );

  await page.evaluate(`(() => {
    window.__transcribeCalls = 0;
    window.__tidyCalls = 0;
    window.__voiceVaultCalls = 0;
  })()`);

  await page.click('.glance-add button[aria-label="Dictate"]');
  await page.waitFor('.glance-add button[aria-label="Stop dictation"]', 5_000);
  await page.sleep(600);
  await page.click('.glance-add button[aria-label="Stop dictation"]');
  await page.waitFor('.glance-add button[aria-label="Dictate"]:not([disabled])', 15_000);

  const result = await page.evaluate(`(() => {
    const card = document.querySelector(${JSON.stringify(AUTO_RUN_CARD)});
    const input = document.querySelector(${JSON.stringify(AUTO_RUN_INPUT)});
    const hasTidyButton = Boolean(
      card && (
        card.querySelector("button[data-tidy-button]") ||
        [...card.querySelectorAll("button")].some((b) => /tidy\\s*up/i.test(b.textContent || b.getAttribute("aria-label") || ""))
      )
    );
    return {
      value: input ? input.value : "",
      transcribeCalls: window.__transcribeCalls,
      tidyCalls: window.__tidyCalls,
      voiceVaultCalls: window.__voiceVaultCalls,
      hasTidyButton
    };
  })()`);

  assert.equal(
    result.value,
    TRANSCRIBED_TEXT,
    "Auto-runs input should receive the plain Whisper transcript after stopping dictation"
  );
  assert.equal(result.transcribeCalls, 1, "expected one /api/transcribe call");
  assert.equal(result.tidyCalls, 0, "expected no automatic Tidy up call");
  assert.equal(result.voiceVaultCalls, 0, "expected no voice vault save calls for the plain Auto-runs mic");
  assert.equal(result.hasTidyButton, false, "expected no Tidy up button after dictation");
}
