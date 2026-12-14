const INPUT_FORM = ".glance-add";
const INPUT = `${INPUT_FORM} textarea[aria-label="What should be fixed?"]`;
const PICK_CHIP = `${INPUT_FORM} .glance-chip`;
const PICK_MENU = '[role="menu"][aria-label="Agent for this job"]';
const DICTATE_BTN = `${INPUT_FORM} button[aria-label="Dictate"]`;
const STOP_BTN = `${INPUT_FORM} button[aria-label="Stop dictation"]`;
const RECENT_BTN = `${INPUT_FORM} button[aria-label*="Recent recordings"]`;
const POCKET_BTN = `${INPUT_FORM} button[aria-label="Pocket mode"]`;

const MOCK_SCRIPT = `(() => {
  if (window.__qaAutoRunVoiceMock) return;
  window.__qaAutoRunVoiceMock = true;

  function makeWavBlob() {
    const sampleRate = 16000;
    const samples = sampleRate / 2;
    const bytes = samples * 2;
    const buf = new ArrayBuffer(44 + bytes);
    const view = new DataView(buf);
    const ascii = (off, s) => {
      for (let i = 0; i < s.length; i += 1) view.setUint8(off + i, s.charCodeAt(i));
    };
    ascii(0, "RIFF");
    view.setUint32(4, 36 + bytes, true);
    ascii(8, "WAVE");
    ascii(12, "fmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    ascii(36, "data");
    view.setUint32(40, bytes, true);
    for (let i = 0; i < samples; i += 1) {
      view.setInt16(44 + i * 2, Math.round(Math.sin(i * 0.1) * 8000), true);
    }
    return new Blob([buf], { type: "audio/wav" });
  }

  const fakeTrack = {
    readyState: "live",
    onended: null,
    addEventListener() {},
    removeEventListener() {},
    stop() { this.readyState = "ended"; }
  };
  const fakeStream = {
    getTracks: () => [fakeTrack],
    getAudioTracks: () => [fakeTrack]
  };
  if (navigator.mediaDevices) {
    navigator.mediaDevices.getUserMedia = async () => fakeStream;
  } else {
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia: async () => fakeStream }
    });
  }

  class FakeMediaRecorder {
    static isTypeSupported() { return true; }
    constructor(_stream, opts) {
      this.mimeType = opts?.mimeType || "audio/wav";
      this.state = "inactive";
      this.ondataavailable = null;
      this.onstop = null;
    }
    start() {
      this.state = "recording";
      const blob = makeWavBlob();
      setTimeout(() => {
        if (this.state === "recording" && this.ondataavailable) {
          this.ondataavailable({ data: blob });
        }
      }, 20);
    }
    stop() {
      if (this.state === "inactive") return;
      this.state = "inactive";
      setTimeout(() => this.onstop?.(), 10);
    }
  }
  window.MediaRecorder = FakeMediaRecorder;

  const origFetch = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof Request ? input.url : String(input);
    const method = (init?.method || (input instanceof Request ? input.method : "GET")).toUpperCase();
    const json = (data, status = 200) =>
      new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
    if (url.includes("/api/transcribe/status")) {
      return json({ available: true, running: true, model: "ggml-medium.en", language: "en" });
    }
    if (url.includes("/api/transcribe/warm")) {
      return json({ ok: true });
    }
    if (url.endsWith("/api/voice/recordings") && method === "POST") {
      return json({
        recording: {
          id: "rec-qa-1",
          createdAt: new Date().toISOString(),
          mimeType: "audio/wav",
          audioFile: "rec-qa-1.wav",
          sizeBytes: 16044,
          status: "uploaded"
        }
      }, 201);
    }
    if (url.includes("/api/voice/recordings/rec-qa-1") && method === "PATCH") {
      return json({ recording: { id: "rec-qa-1", status: "transcribed" } });
    }
    if (url.endsWith("/api/transcribe") && method === "POST") {
      return json({ text: "Fix the header alignment", ms: 42 });
    }
    return origFetch(input, init);
  };
})()`;

export default async function ({ page, assert, control }) {
  await page.waitFor(INPUT_FORM);
  await page.waitFor(INPUT);

  await control("Auto pick menu still opens from the input chip", async () => {
    await page.click(PICK_CHIP);
    await page.waitFor(PICK_MENU);
    const menuVisible = await page.evaluate(`Boolean(document.querySelector(${JSON.stringify(PICK_MENU)}))`);
    assert.equal(menuVisible, true, "expected agent pick menu to open");
    await page.click(`${PICK_MENU} [role="menuitemradio"]`);
    await page.waitFor(INPUT_FORM);
  });

  // Wait briefly for initial /api/transcribe/status check to settle if needed.
  await page.sleep(150);

  const micState = await page.evaluate(`(() => {
    const form = document.querySelector(${JSON.stringify(INPUT_FORM)});
    const mic = form?.querySelector('button[aria-label="Dictate"], button[aria-label="Transcribing"], button[aria-label="Stop dictation"]');
    const recent = form?.querySelector(${JSON.stringify(RECENT_BTN)});
    const chip = form?.querySelector(".glance-chip");
    const fr = form?.getBoundingClientRect();
    const mr = mic?.getBoundingClientRect();
    const cr = chip?.getBoundingClientRect();
    return {
      hasMic: Boolean(mic),
      hasRecent: Boolean(recent),
      overflowX: form ? form.scrollWidth > form.clientWidth + 1 : false,
      insideForm: Boolean(fr && mr && mr.right <= fr.right + 1 && mr.left >= fr.left && mr.bottom <= fr.bottom + 1 && mr.top >= fr.top - 1),
      afterChip: Boolean(cr && mr && mr.left >= cr.right - 1)
    };
  })()`);

  assert.ok(micState.hasMic, "expected Auto-runs input to have a microphone button");
  assert.equal(micState.hasRecent, false, "expected Auto-runs microphone button to be plain without Recent recordings");
  assert.equal(micState.overflowX, false, "expected Auto-runs input row not to overflow horizontally");
  assert.equal(micState.insideForm, true, "expected microphone button to fit cleanly inside Auto-runs input");
  assert.equal(micState.afterChip, true, "expected microphone button to sit beside the Auto chip");

  // Reopen with mocked audio + transcription to verify tap-to-talk inserts text cleanly.
  await page.press("Escape");
  await page.sleep(150);
  await page.evaluate(MOCK_SCRIPT);
  await page.evaluate(`window.__lukaDeepLink("luka://auto-runs")`);
  await page.waitFor(`${DICTATE_BTN}:not(:disabled)`);

  await page.click(DICTATE_BTN);
  await page.waitFor(STOP_BTN);
  const pocketCount = await page.evaluate(`document.querySelectorAll(${JSON.stringify(POCKET_BTN)}).length`);
  assert.equal(pocketCount, 0, "expected plain Auto-runs mic not to show Pocket mode");

  await page.click(STOP_BTN);
  await page.waitFor(DICTATE_BTN);
  const deadline = Date.now() + 5000;
  let value = "";
  while (Date.now() < deadline) {
    value = await page.evaluate(`document.querySelector(${JSON.stringify(INPUT)})?.value ?? ""`);
    if (value === "Fix the header alignment") break;
    await page.sleep(50);
  }
  assert.equal(value, "Fix the header alignment", "expected transcribed text to fill the Auto-runs input");
}
