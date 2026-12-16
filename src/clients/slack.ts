import type { SlackClient } from "../types";
import { logDryRun } from "../core/log";
import { maskText } from "../core/mask";
import { isTimeoutError, withTimeoutRetry } from "./http";

export function createSlackClient(options: {
  webhookUrl: string;
  dryRun: boolean;
  fetchImpl?: typeof fetch;
}): SlackClient {
  const fetchImpl = options.fetchImpl ?? fetch;
  return {
    async send(text: string): Promise<void> {
      const safe = maskText(text);
      if (options.dryRun) {
        logDryRun("slack", "send", { text: safe });
        return;
      }
      if (!options.webhookUrl) throw new Error("SLACK_WEBHOOK_URL is not set");
      let url: URL;
      try {
        url = new URL(options.webhookUrl);
      } catch {
        throw new Error("SLACK_WEBHOOK_URL is not a valid URL");
      }
      if (url.protocol !== "https:") throw new Error("SLACK_WEBHOOK_URL must use https");
      await withTimeoutRetry("Slack request", async () => {
        let response: Response;
        try {
          response = await fetchImpl(options.webhookUrl, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ text: safe }),
            signal: AbortSignal.timeout(30_000),
          });
        } catch (error) {
          if (isTimeoutError(error)) throw new Error("Slack request timed out");
          throw error;
        }
        if (!response.ok) throw new Error(`Slack request failed with status ${response.status}`);
      });
    },
  };
}
