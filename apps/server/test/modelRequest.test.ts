import { afterEach, expect, test } from "bun:test";
import { createServer, type RequestListener, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { modelRequest } from "../src/modelText";
import type { ResolvedModel } from "../src/modelStore";

const servers: Server[] = [];
async function modelServer(handler: RequestListener) {
  const server = createServer(handler);
  servers.push(server);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  return {
    baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    provider: { timeoutMs: 3_000, authType: "none" }, credential: "", headers: {},
  } as ResolvedModel;
}
afterEach(async () => {
  for (const server of servers.splice(0)) await new Promise<void>(resolve => {
    server.close(() => resolve());
    server.closeAllConnections();
  });
});

test("does not replay a generation POST when the remote accepted it but lost the response", async () => {
  let accepted = 0;
  const model = await modelServer((req, res) => {
    req.resume();
    req.on("end", () => {
      accepted++;
      if (accepted === 1) req.socket.destroy();
      else res.end(JSON.stringify({ prompt_id: "duplicate" }));
    });
  });
  await expect(modelRequest(model, "prompt", { prompt: "test" })).rejects.toMatchObject({ errorCode: "SUBMISSION_UNKNOWN", submissionUncertain: true });
  expect(accepted).toBe(1);
});

test("still retries a safe GET once after a reset", async () => {
  let received = 0;
  const model = await modelServer((req, res) => {
    received++;
    if (received === 1) req.socket.destroy();
    else res.end(JSON.stringify({ available: true }));
  });
  expect(await modelRequest(model, "models")).toEqual({ available: true });
  expect(received).toBe(2);
});

test("marks a timed out POST uncertain without resubmitting", async () => {
  let accepted = 0;
  const model = await modelServer(req => { req.resume(); req.on("end", () => { accepted++; }); });
  await expect(modelRequest(model, "video/submit", { prompt: "test" }, { timeoutMs: 150 })).rejects.toMatchObject({ submissionUncertain: true });
  expect(accepted).toBe(1);
});

test("also marks a truncated response body uncertain", async () => {
  let accepted = 0;
  const model = await modelServer((req, res) => {
    req.resume();
    req.on("end", () => {
      accepted++;
      res.writeHead(200, { "Content-Type": "application/json", "Content-Length": "200" });
      res.write('{"prompt_id":');
      setTimeout(() => res.destroy(), 20);
    });
  });
  await expect(modelRequest(model, "prompt", { prompt: "test" })).rejects.toMatchObject({ submissionUncertain: true });
  expect(accepted).toBe(1);
});
