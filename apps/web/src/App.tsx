import { useEffect, useState, type FormEvent } from "react";
import {
  addAdr,
  appendIdea,
  fetchAgents,
  fetchContext,
  getSavedToken,
  runHandoff,
  setSavedToken,
  streamChat,
  submitGrokReply,
  updateState,
  type AgentSummary,
  type ContextPayload
} from "./api.ts";

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  agent: string;
  text: string;
  routeReason?: string;
  pendingId?: string;
  resultPath?: string;
}

function splitLines(text: string): string[] {
  return text
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);
}

export function App() {
  const [agents, setAgents] = useState<AgentSummary[]>([]);
  const [selectedAgent, setSelectedAgent] = useState<string>("auto");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [showBase, setShowBase] = useState(false);
  const [baseTab, setBaseTab] = useState<"state" | "ideas" | "adr" | "settings">("state");
  const [contextData, setContextData] = useState<ContextPayload | null>(null);

  const [handoffTarget, setHandoffTarget] = useState<Record<string, string>>({});
  const [grokReplies, setGrokReplies] = useState<Record<string, string>>({});

  // Forms for Shared Base
  const [doneInput, setDoneInput] = useState("");
  const [inFlightInput, setInFlightInput] = useState("");
  const [nextInput, setNextInput] = useState("");
  const [questionsInput, setQuestionsInput] = useState("");
  const [ideaTitle, setIdeaTitle] = useState("");
  const [ideaBody, setIdeaBody] = useState("");
  const [adrTitle, setAdrTitle] = useState("");
  const [adrContext, setAdrContext] = useState("");
  const [adrDecision, setAdrDecision] = useState("");
  const [adrConsequences, setAdrConsequences] = useState("");
  const [tokenInput, setTokenInput] = useState(() => getSavedToken());

  async function refreshAll() {
    try {
      const [agentList, ctx] = await Promise.all([fetchAgents(), fetchContext()]);
      setAgents(agentList);
      setContextData(ctx);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load hub data");
    }
  }

  useEffect(() => {
    void refreshAll();
  }, []);

  async function handleSend(e: FormEvent) {
    e.preventDefault();
    const trimmed = prompt.trim();
    if (!trimmed || busy) return;

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: "user",
      agent: "luka",
      text: trimmed
    };
    const assistantId = `a-${Date.now()}`;
    const placeholder: ChatMessage = {
      id: assistantId,
      role: "assistant",
      agent: selectedAgent,
      text: ""
    };

    setMessages((prev) => [...prev, userMsg, placeholder]);
    setPrompt("");
    setBusy(true);
    setError(null);

    try {
      for await (const ev of streamChat({ agent: selectedAgent, prompt: trimmed })) {
        if (ev.type === "route") {
          const agentId = String(ev.data.agentId ?? selectedAgent);
          const reason = String(ev.data.reason ?? "");
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantId ? { ...m, agent: agentId, routeReason: reason } : m
            )
          );
        } else if (ev.type === "delta") {
          const chunk = String(ev.data.text ?? "");
          setMessages((prev) =>
            prev.map((m) => (m.id === assistantId ? { ...m, text: m.text + chunk } : m))
          );
        } else if (ev.type === "message" || ev.type === "done") {
          const text = typeof ev.data.text === "string" ? ev.data.text : "";
          const convId =
            typeof ev.data.conversationId === "string" ? ev.data.conversationId : undefined;
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantId
                ? {
                    ...m,
                    text: m.text || text,
                    pendingId: m.pendingId ?? convId
                  }
                : m
            )
          );
        } else if (ev.type === "pending") {
          const text = String(ev.data.text ?? "");
          const convId =
            typeof ev.data.conversationId === "string" ? ev.data.conversationId : undefined;
          const resultPath =
            typeof ev.data.resultPath === "string" ? ev.data.resultPath : undefined;
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantId
                ? { ...m, text, pendingId: convId, resultPath }
                : m
            )
          );
        } else if (ev.type === "error") {
          const errText = String(ev.data.error ?? "Agent error");
          setError(errText);
        }
      }
      await refreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Streaming failed");
    } finally {
      setBusy(false);
    }
  }

  async function handleHandoff(msg: ChatMessage) {
    const to = handoffTarget[msg.id] || "claude";
    if (!msg.text.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await runHandoff({
        from: msg.agent,
        to,
        output: msg.text,
        instruction: "Continue from previous agent output."
      });
      const resolved = res.results[0]?.resolvedAgent ?? to;
      setMessages((prev) => [
        ...prev,
        {
          id: `h-${Date.now()}`,
          role: "assistant",
          agent: resolved,
          routeReason: `Handoff from ${msg.agent}`,
          text: res.finalOutput || res.error || ""
        }
      ]);
      if (res.error) setError(res.error);
      await refreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Handoff failed");
    } finally {
      setBusy(false);
    }
  }

  async function handleGrokReply(msg: ChatMessage) {
    if (!msg.pendingId) return;
    const reply = grokReplies[msg.id]?.trim();
    if (!reply) return;
    setBusy(true);
    try {
      const res = await submitGrokReply(msg.pendingId, reply);
      setMessages((prev) =>
        prev.map((m) =>
          m.id === msg.id ? { ...m, text: res.text, pendingId: undefined } : m
        )
      );
      await refreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to submit Grok reply");
    } finally {
      setBusy(false);
    }
  }

  async function handleEndSession(e: FormEvent) {
    e.preventDefault();
    try {
      await updateState({
        done: splitLines(doneInput),
        inFlight: splitLines(inFlightInput),
        next: splitLines(nextInput),
        openQuestions: splitLines(questionsInput)
      });
      setDoneInput("");
      setInFlightInput("");
      setNextInput("");
      setQuestionsInput("");
      await refreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update STATE.md");
    }
  }

  async function handleAddIdea(e: FormEvent) {
    e.preventDefault();
    if (!ideaTitle.trim() || !ideaBody.trim()) return;
    try {
      await appendIdea({
        agent: selectedAgent === "auto" ? "luka" : selectedAgent,
        title: ideaTitle.trim(),
        body: ideaBody.trim()
      });
      setIdeaTitle("");
      setIdeaBody("");
      await refreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save idea");
    }
  }

  async function handleAddAdr(e: FormEvent) {
    e.preventDefault();
    if (!adrTitle.trim() || !adrContext.trim() || !adrDecision.trim()) return;
    try {
      await addAdr({
        title: adrTitle.trim(),
        context: adrContext.trim(),
        decision: adrDecision.trim(),
        consequences: adrConsequences.trim() || "None noted."
      });
      setAdrTitle("");
      setAdrContext("");
      setAdrDecision("");
      setAdrConsequences("");
      await refreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create ADR");
    }
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">Luka AI Hub</div>
        <div className="controls">
          <select
            aria-label="Agent picker"
            value={selectedAgent}
            onChange={(e) => setSelectedAgent(e.target.value)}
          >
            <option value="auto">Auto (Router)</option>
            {agents.map((a) => (
              <option key={a.id} value={a.id}>
                {a.displayName} {a.stub ? "[stub]" : ""} {!a.available ? "(offline)" : ""}
              </option>
            ))}
          </select>
          <button type="button" onClick={() => setShowBase((v) => !v)}>
            {showBase ? "Close Base" : "Shared Base"}
          </button>
        </div>
      </header>

      {error && <div className="error-banner">{error}</div>}

      <div className="workspace">
        <main className="chat-pane">
          <div className="agent-strip">
            <button
              type="button"
              className={`agent-pill ${selectedAgent === "auto" ? "active" : ""}`}
              onClick={() => setSelectedAgent("auto")}
            >
              <span className="dot" />
              Auto
            </button>
            {agents.map((a) => (
              <button
                key={a.id}
                type="button"
                className={`agent-pill ${selectedAgent === a.id ? "active" : ""}`}
                onClick={() => setSelectedAgent(a.id)}
              >
                <span className={`dot ${a.available ? "" : "off"}`} />
                {a.displayName}
                <span className={`badge ${a.stub ? "stub" : ""}`}>
                  {a.stub ? a.mode : "real"}
                </span>
              </button>
            ))}
          </div>

          <div className="messages">
            {messages.length === 0 && (
              <div className="msg">
                <div className="msg-body">
                  Pick an agent or leave on <strong>Auto</strong> (use <code>@claude</code>,{" "}
                  <code>@antigravity</code>, or <code>@grok</code> to override). All agents share{" "}
                  <code>AGENTS.md</code>, <code>STATE.md</code>, and <code>docs/ideas</code>.
                </div>
              </div>
            )}
            {messages.map((m) => (
              <article key={m.id} className={`msg ${m.role}`}>
                <div className="msg-meta">
                  <strong>{m.role === "user" ? "Luka" : m.agent}</strong>
                  {m.routeReason && <span>{m.routeReason}</span>}
                </div>
                <div className="msg-body">{m.text || (busy ? "..." : "")}</div>

                {m.role === "assistant" && m.pendingId && (
                  <div className="pending-box">
                    <small>
                      Pending async Grok reply (id: <code>{m.pendingId}</code>
                      {m.resultPath ? `, path: ${m.resultPath}` : ""})
                    </small>
                    <textarea
                      rows={2}
                      placeholder="Paste Grok Bot reply here..."
                      value={grokReplies[m.id] ?? ""}
                      onChange={(e) =>
                        setGrokReplies((prev) => ({ ...prev, [m.id]: e.target.value }))
                      }
                    />
                    <button
                      type="button"
                      className="small primary"
                      onClick={() => handleGrokReply(m)}
                    >
                      Save Grok Reply
                    </button>
                  </div>
                )}

                {m.role === "assistant" && m.text && !m.pendingId && (
                  <div className="msg-actions">
                    <select
                      aria-label="Handoff target"
                      value={handoffTarget[m.id] ?? "claude"}
                      onChange={(e) =>
                        setHandoffTarget((prev) => ({ ...prev, [m.id]: e.target.value }))
                      }
                    >
                      {agents.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.displayName}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className="small"
                      disabled={busy}
                      onClick={() => handleHandoff(m)}
                    >
                      Handoff
                    </button>
                  </div>
                )}
              </article>
            ))}
          </div>

          <form className="composer" onSubmit={handleSend}>
            <textarea
              placeholder="Ask anything or @mention an agent..."
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
            />
            <button className="primary" type="submit" disabled={busy || !prompt.trim()}>
              {busy ? "..." : "Send"}
            </button>
          </form>
        </main>

        {showBase && (
          <aside className="base-panel">
            <div className="tabs">
              {(["state", "ideas", "adr", "settings"] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  className={`small ${baseTab === tab ? "active" : ""}`}
                  onClick={() => setBaseTab(tab)}
                >
                  {tab.toUpperCase()}
                </button>
              ))}
            </div>

            {baseTab === "state" && (
              <div className="section-card">
                <strong>STATE.md</strong>
                <div className="pre-box">{contextData?.state || "No STATE.md yet."}</div>
                <form className="section-card" onSubmit={handleEndSession}>
                  <strong>End Session Update</strong>
                  <textarea
                    rows={2}
                    placeholder="Done (one per line)"
                    value={doneInput}
                    onChange={(e) => setDoneInput(e.target.value)}
                  />
                  <textarea
                    rows={2}
                    placeholder="In flight (one per line)"
                    value={inFlightInput}
                    onChange={(e) => setInFlightInput(e.target.value)}
                  />
                  <textarea
                    rows={2}
                    placeholder="Next (one per line)"
                    value={nextInput}
                    onChange={(e) => setNextInput(e.target.value)}
                  />
                  <textarea
                    rows={2}
                    placeholder="Open questions (one per line)"
                    value={questionsInput}
                    onChange={(e) => setQuestionsInput(e.target.value)}
                  />
                  <button type="submit" className="primary small">
                    Rewrite STATE.md
                  </button>
                </form>
              </div>
            )}

            {baseTab === "ideas" && (
              <div className="section-card">
                <strong>Ideas ({contextData?.ideas.length ?? 0})</strong>
                <form className="section-card" onSubmit={handleAddIdea}>
                  <input
                    placeholder="Idea title"
                    value={ideaTitle}
                    onChange={(e) => setIdeaTitle(e.target.value)}
                  />
                  <textarea
                    rows={3}
                    placeholder="Idea details..."
                    value={ideaBody}
                    onChange={(e) => setIdeaBody(e.target.value)}
                  />
                  <button type="submit" className="primary small">
                    Save Idea
                  </button>
                </form>
                <div className="pre-box">
                  {contextData?.ideas.length
                    ? contextData.ideas
                        .map((i) => `[${i.date}] (${i.agent}) ${i.title}`)
                        .join("\n")
                    : "No ideas recorded yet."}
                </div>
              </div>
            )}

            {baseTab === "adr" && (
              <form className="section-card" onSubmit={handleAddAdr}>
                <strong>New ADR</strong>
                <input
                  placeholder="Title"
                  value={adrTitle}
                  onChange={(e) => setAdrTitle(e.target.value)}
                />
                <textarea
                  rows={2}
                  placeholder="Context"
                  value={adrContext}
                  onChange={(e) => setAdrContext(e.target.value)}
                />
                <textarea
                  rows={2}
                  placeholder="Decision"
                  value={adrDecision}
                  onChange={(e) => setAdrDecision(e.target.value)}
                />
                <textarea
                  rows={2}
                  placeholder="Consequences"
                  value={adrConsequences}
                  onChange={(e) => setAdrConsequences(e.target.value)}
                />
                <button type="submit" className="primary small">
                  Create ADR
                </button>
              </form>
            )}

            {baseTab === "settings" && (
              <div className="section-card">
                <strong>HUB_TOKEN (optional)</strong>
                <input
                  type="password"
                  placeholder="Paste HUB_TOKEN if server requires it"
                  value={tokenInput}
                  onChange={(e) => setTokenInput(e.target.value)}
                />
                <button
                  type="button"
                  className="small primary"
                  onClick={() => {
                    setSavedToken(tokenInput.trim());
                    void refreshAll();
                  }}
                >
                  Save Token & Refresh
                </button>
              </div>
            )}
          </aside>
        )}
      </div>
    </div>
  );
}
