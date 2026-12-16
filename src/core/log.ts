import { maskSecrets } from "./mask";

export function logDryRun(target: string, action: string, payload: unknown): void {
  console.log(`[dry-run] ${target} ${action} ${JSON.stringify(maskSecrets(payload))}`);
}
