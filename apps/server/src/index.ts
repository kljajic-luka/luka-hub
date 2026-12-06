import {
  AntigravityAdapter,
  ClaudeCodeAdapter,
  GrokBotAdapter,
  GrokModelAdapter,
  RepoHubStore
} from "@luka-ai-hub/core";
import { loadConfig } from "./config.js";
import { createAppServer } from "./server.js";

const config = loadConfig();
const contextStore = new RepoHubStore(config.hubDir);

const claudeAdapter = new ClaudeCodeAdapter({
  bin: config.claudeBin,
  personalAnthropicApiKey: config.personalAnthropicApiKey,
  claudeConfigDir: config.claudeConfigDir,
  cwd: config.hubDir
});

const antigravityAdapter = new AntigravityAdapter({
  bin: config.agyBin,
  model: config.agyModel,
  workspace: config.agyWorkspace,
  geminiApiKey: config.geminiApiKey
});

const grokBotAdapter = new GrokBotAdapter({
  hubDir: config.hubDir,
  webhookUrl: config.grokBotWebhookUrl,
  webhookSecret: config.grokBotWebhookSecret
});

const grokModelAdapter = new GrokModelAdapter({
  apiKey: config.xaiApiKey
});

const { server } = createAppServer({
  adapters: [claudeAdapter, antigravityAdapter, grokBotAdapter, grokModelAdapter],
  contextStore,
  grokBotAdapter,
  hubToken: config.hubToken,
  webDistDir: config.webDistDir
});

server.listen(config.port, config.host, () => {
  console.log(
    `[luka-ai-hub] server listening on http://${config.host}:${config.port} (hubDir=${config.hubDir})`
  );
  if (config.host !== "127.0.0.1" && config.host !== "::1" && !config.hubToken) {
    console.warn(
      "[luka-ai-hub] WARNING: binding beyond loopback without HUB_TOKEN set!"
    );
  }
});

for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, () => {
    server.close(() => process.exit(0));
  });
}
