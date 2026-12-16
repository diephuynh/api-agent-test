import { buildReport, renderReport } from "../core/reportModel";
import type { PagePublisher, ReportRow } from "../types";

export async function publishRunReport(input: {
  runId: string;
  environment: string;
  generatedAt: string;
  rows: ReportRow[];
  publisher: PagePublisher;
}): Promise<void> {
  const model = buildReport(input);
  await input.publisher.publish(model.title, renderReport(model));
}
