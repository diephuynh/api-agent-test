import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import path from "node:path";
import { pathToFileURL } from "node:url";

interface ApiResponse {
  status: number;
  body: unknown;
}

const user = {
  data: {
    id: 1,
    name: "Ada Lovelace",
    email: "ada@example.com",
    phone: "+15551234567",
    token: "super-secret-token",
  },
};

export function sampleResponse(method: string, requestPath: string): ApiResponse {
  if (method === "GET" && requestPath === "/health") return { status: 200, body: { status: "ok" } };
  if (method === "GET" && requestPath === "/users/1") return { status: 200, body: user };
  if (method === "GET" && requestPath === "/users") {
    return {
      status: 200,
      body: {
        data: [
          { id: 1, name: "Ada Lovelace" },
          { id: 2, name: "Grace Hopper" },
        ],
      },
    };
  }
  if (method === "POST" && requestPath === "/users") return { status: 201, body: { data: { id: 3, name: "Grace" } } };
  if (method === "GET" && requestPath === "/users/0") return { status: 404, body: { error: "not found" } };
  if (method === "GET" && requestPath === "/orders/10") return { status: 200, body: { data: { id: 10, status: "paid" } } };
  if (method === "GET" && requestPath === "/orders") {
    return {
      status: 200,
      body: {
        data: [
          { id: 10, status: "paid" },
          { id: 11, status: "open" },
        ],
      },
    };
  }
  if (method === "POST" && requestPath === "/orders") return { status: 201, body: { data: { id: 12, status: "open" } } };
  return { status: 404, body: { error: "not found" } };
}

function send(response: ServerResponse, result: ApiResponse): void {
  const payload = JSON.stringify(result.body);
  response.writeHead(result.status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(payload),
  });
  response.end(payload);
}

async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > 1_000_000) throw new Error("body too large");
    chunks.push(buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
  const method = request.method ?? "GET";
  const requestPath = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
  try {
    if (method === "POST") {
      const raw = await readBody(request);
      if (raw.trim()) JSON.parse(raw);
    }
    const result = sampleResponse(method, requestPath);
    console.log(`${method} ${requestPath} -> ${result.status}`);
    send(response, result);
  } catch {
    send(response, { status: 400, body: { error: "bad request" } });
  }
}

export async function startSampleServer(port = 4010): Promise<{ url: string; close: () => Promise<void> }> {
  const server = createServer((request, response) => {
    void handle(request, response);
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Sample server did not bind to a TCP port");
  return {
    url: `http://127.0.0.1:${address.port}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}

function isDirectRun(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  if (import.meta.url === pathToFileURL(path.resolve(entry)).href) return true;
  return entry.replaceAll("\\", "/").endsWith("src/sample/server.ts");
}

if (isDirectRun()) {
  const port = Number(process.env.PORT ?? 4010);
  if (!Number.isInteger(port) || port <= 0) {
    console.error("PORT must be a positive integer");
    process.exitCode = 1;
  } else {
    const running = await startSampleServer(port);
    console.log(`Sample API listening on ${running.url}`);
  }
}
