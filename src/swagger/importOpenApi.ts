import { isRecord } from "../core/guards";
import { parseTestCase } from "../schema";
import { HTTP_METHODS, type HttpMethod, type TestCase } from "../types";

export function importOpenApi(doc: unknown): { cases: TestCase[]; warnings: string[] } {
  if (!isRecord(doc)) throw new Error("Expected an OpenAPI 3 or Swagger 2 document");
  const isV3 = typeof doc.openapi === "string" && doc.openapi.startsWith("3");
  const isV2 = doc.swagger === "2.0" || doc.swagger === 2;
  if (!isV3 && !isV2) throw new Error("Expected an OpenAPI 3 or Swagger 2 document");
  if (!isRecord(doc.paths)) throw new Error("OpenAPI document has no paths");

  const cases: TestCase[] = [];
  const warnings: string[] = [];
  for (const [rawPath, pathItem] of Object.entries(doc.paths)) {
    if (!isRecord(pathItem)) {
      warnings.push(`Skipped ${rawPath} because it is not an object`);
      continue;
    }
    for (const method of HTTP_METHODS) {
      const operation = pathItem[method.toLowerCase()];
      if (!isRecord(operation)) continue;
      const responses = isRecord(operation.responses) ? operation.responses : null;
      const chosen = responses ? pickResponse(responses) : null;
      if (!chosen) {
        warnings.push(`Skipped ${method} ${rawPath} because it has no response`);
        continue;
      }
      const urlPath = applyPathParams(rawPath, collectParams(pathItem, operation));
      const leaf = firstLeaf(chosen.example);
      const bodyExample = exampleFromRequest(operation);
      const candidate = {
        test_id: `TC${String(cases.length + 1).padStart(3, "0")}`,
        name: operationName(operation, method, urlPath, chosen.status),
        method,
        url_path: urlPath,
        headers_json: JSON.stringify({ Accept: "application/json" }),
        body_json: bodyExample === undefined ? "" : JSON.stringify(bodyExample),
        expected_status: chosen.status,
        expected_field: leaf?.path ?? "",
        expected_value: leaf?.value ?? "",
        priority: priorityFor(method, chosen.status, operation.deprecated === true),
        enabled: true,
      };
      try {
        cases.push(parseTestCase(candidate));
      } catch (error) {
        warnings.push(`Skipped ${method} ${rawPath}: ${error instanceof Error ? error.message : "invalid case"}`);
      }
    }
  }
  return { cases, warnings };
}

function priorityFor(method: HttpMethod, status: number, deprecated: boolean): string {
  if (deprecated) return "Low";
  if (method === "GET" && status >= 200 && status < 300) return "High";
  return "Medium";
}

function operationName(operation: Record<string, unknown>, method: string, urlPath: string, status: number): string {
  if (typeof operation.summary === "string" && operation.summary.trim()) return operation.summary.trim();
  if (typeof operation.operationId === "string" && operation.operationId.trim()) return operation.operationId.trim();
  return `${method} ${urlPath} returns ${status}`;
}

function pickResponse(responses: Record<string, unknown>): { status: number; example: unknown } | null {
  const codes = Object.keys(responses)
    .filter((key) => /^\d{3}$/.test(key))
    .sort();
  const chosen = codes.find((code) => code.startsWith("2")) ?? codes[0];
  if (!chosen) return null;
  return { status: Number(chosen), example: exampleFromResponse(responses[chosen]) };
}

function exampleFromResponse(response: unknown): unknown {
  if (!isRecord(response)) return undefined;
  if (isRecord(response.content)) {
    const media = response.content["application/json"] ?? Object.values(response.content)[0];
    return exampleFromMedia(media);
  }
  if (isRecord(response.examples)) return Object.values(response.examples)[0];
  return schemaExample(response.schema);
}

function exampleFromMedia(media: unknown): unknown {
  if (!isRecord(media)) return undefined;
  if ("example" in media) return media.example;
  if (isRecord(media.examples)) {
    const first = Object.values(media.examples)[0];
    if (isRecord(first) && "value" in first) return first.value;
    return first;
  }
  return schemaExample(media.schema);
}

function schemaExample(schema: unknown): unknown {
  if (!isRecord(schema) || !("example" in schema)) return undefined;
  return schema.example;
}

function exampleFromRequest(operation: Record<string, unknown>): unknown {
  if (isRecord(operation.requestBody) && isRecord(operation.requestBody.content)) {
    const media = operation.requestBody.content["application/json"] ?? Object.values(operation.requestBody.content)[0];
    return exampleFromMedia(media);
  }
  if (!Array.isArray(operation.parameters)) return undefined;
  for (const param of operation.parameters) {
    if (!isRecord(param) || param.in !== "body") continue;
    if ("example" in param) return param.example;
    return schemaExample(param.schema);
  }
  return undefined;
}

function collectParams(pathItem: Record<string, unknown>, operation: Record<string, unknown>): Map<string, unknown> {
  const params = new Map<string, unknown>();
  for (const list of [pathItem.parameters, operation.parameters]) {
    if (!Array.isArray(list)) continue;
    for (const param of list) {
      if (!isRecord(param) || typeof param.name !== "string") continue;
      const location = typeof param.in === "string" ? param.in : "path";
      params.set(`${location}:${param.name}`, param);
    }
  }
  return params;
}

function applyPathParams(rawPath: string, params: Map<string, unknown>): string {
  return rawPath.replace(/\{([^}]+)\}/g, (_match, name: string) => {
    const param = params.get(`path:${name}`);
    const example = paramExample(param);
    return encodeURIComponent(example ?? "1");
  });
}

function paramExample(param: unknown): string | undefined {
  if (!isRecord(param)) return undefined;
  if (param.example !== undefined && param.example !== null) return String(param.example);
  if (isRecord(param.schema) && param.schema.example !== undefined && param.schema.example !== null) {
    return String(param.schema.example);
  }
  return undefined;
}

function firstLeaf(value: unknown, prefix = ""): { path: string; value: string } | null {
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    if (!prefix) return null;
    return { path: prefix, value: String(value) };
  }
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) {
      const found = firstLeaf(value[index], prefix ? `${prefix}.${index}` : String(index));
      if (found) return found;
    }
    return null;
  }
  if (isRecord(value)) {
    for (const [key, nested] of Object.entries(value)) {
      const found = firstLeaf(nested, prefix ? `${prefix}.${key}` : key);
      if (found) return found;
    }
  }
  return null;
}
