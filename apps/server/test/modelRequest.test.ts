import {afterEach, expect, spyOn, test} from "bun:test";
import {createServer, type RequestListener, type Server} from "node:http";
import type {AddressInfo} from "node:net";
import {generateStructuredText, modelRequest} from "../src/modules/models/modelText";
import type {ResolvedModel} from "../src/modules/models/modelStore";

const servers: Server[] = [];

async function modelServer(handler: RequestListener) {
    const server = createServer(handler);
    servers.push(server);
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    return {
        baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
        provider: {timeoutMs: 3_000, authType: "none"}, credential: "", headers: {},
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
            else res.end(JSON.stringify({prompt_id: "duplicate"}));
        });
    });
    await expect(modelRequest(model, "prompt", {prompt: "test"})).rejects.toMatchObject({
        errorCode: "SUBMISSION_UNKNOWN",
        submissionUncertain: true
    });
    expect(accepted).toBe(1);
});

test("still retries a safe GET once after a reset", async () => {
    let received = 0;
    const model = await modelServer((req, res) => {
        received++;
        if (received === 1) req.socket.destroy();
        else res.end(JSON.stringify({available: true}));
    });
    expect(await modelRequest(model, "models")).toEqual({available: true});
    expect(received).toBe(2);
});

test("marks a timed out POST uncertain without resubmitting", async () => {
    let accepted = 0;
    const model = await modelServer(req => {
        req.resume();
        req.on("end", () => {
            accepted++;
        });
    });
    await expect(modelRequest(model, "video/submit", {prompt: "test"}, {timeoutMs: 150})).rejects.toMatchObject({submissionUncertain: true});
    expect(accepted).toBe(1);
});

test("also marks a truncated response body uncertain", async () => {
    let accepted = 0;
    const model = await modelServer((req, res) => {
        req.resume();
        req.on("end", () => {
            accepted++;
            res.writeHead(200, {"Content-Type": "application/json", "Content-Length": "200"});
            res.write('{"prompt_id":');
            setTimeout(() => res.destroy(), 20);
        });
    });
    await expect(modelRequest(model, "prompt", {prompt: "test"})).rejects.toMatchObject({submissionUncertain: true});
    expect(accepted).toBe(1);
});

function textModel(model: ResolvedModel, adapterType = 'openai-chat'): ResolvedModel {
    return {
        ...model,
        model: {modelKey: 'test-text', displayName: '测试文本模型'},
        route: {adapterType, params: {}}
    } as ResolvedModel;
}

test('text timeout during headers or body names the model and never suggests a remote media task', async () => {
    for (const adapter of ['openai-chat', 'anthropic-messages']) for (const bodyStarted of [false, true]) {
        let calls = 0;
        const model = textModel(await modelServer((req, res) => {
            req.resume();
            req.on('end', () => {
                calls++;
                if (bodyStarted) {
                    res.writeHead(200);
                    res.write('{');
                }
            });
        }), adapter);
        const error = await generateStructuredText(model, 'test', {}, {timeoutMs: 80}).catch(error => error);
        expect(error.errorCode).toBe('TEXT_TIMEOUT');
        expect(error.status).toBe(504);
        expect(error.message).toContain('测试文本模型');
        expect(error.message).toContain('未收到完整回复');
        expect(error.message).not.toContain('远端任务');
        expect(error.submissionUncertain).not.toBe(true);
        expect(calls).toBe(1);
    }
});

test('text connection loss is not automatically retried and response errors redact credentials', async () => {
    let calls = 0;
    const model = textModel(await modelServer(req => {
        req.resume();
        req.on('end', () => {
            calls++;
            req.socket.destroy();
        });
    }));
    const error = await generateStructuredText(model, 'test', {}).catch(error => error);
    expect(error.errorCode).toBe('TEXT_CONNECTION_FAILED');
    expect(error.submissionUncertain).not.toBe(true);
    expect(calls).toBe(1);
    model.credential = 'private-test-token';
    model.model.displayName = 'model private-test-token';
    const redacted = await generateStructuredText(model, 'test', {}).catch(error => error);
    expect(redacted.message).not.toContain('private-test-token');
});

test('text calls support an independent timeout and abort an in-flight response promptly', async () => {
    let received = 0, disconnected = false;
    const model = textModel(await modelServer((req, res) => {
        req.resume();
        req.on('end', () => {
            received++;
            if (received === 1) setTimeout(() => res.end(JSON.stringify({choices: [{message: {content: '{"reply":"ok"}'}}]})), 100);
            else {
                res.writeHead(200);
                res.write('{');
                res.on('close', () => {
                    disconnected = true;
                });
            }
        });
    }));
    model.provider.timeoutMs = 30;
    expect(await generateStructuredText(model, 'test', {}, {timeoutMs: 1000})).toEqual({reply: 'ok'});
    expect(model.provider.timeoutMs).toBe(30);
    const controller = new AbortController();
    const pending = generateStructuredText(model, 'test', {}, {
        timeoutMs: 3000,
        signal: controller.signal
    }).catch(error => error);
    for (let i = 0; i < 50 && received < 2; i++) await Bun.sleep(10);
    expect(received).toBe(2);
    controller.abort();
    const result = await Promise.race([pending, Bun.sleep(500).then(() => ({errorCode: 'STILL_RUNNING'}))]);
    expect(result.errorCode).toBe('TEXT_CANCELLED');
    for (let i = 0; i < 50 && !disconnected; i++) await Bun.sleep(10);
    expect(disconnected).toBe(true);
});

function dnsError(code = 'EAI_AGAIN') {
    return new TypeError('fetch failed', {cause: Object.assign(new Error(`getaddrinfo ${code} api.siliconflow.cn`), {code})});
}

test('text retries a transient DNS failure before submitting exactly once', async () => {
    let submissions = 0;
    const model = textModel(await modelServer((req, res) => {
        req.resume();
        req.on('end', () => {
            submissions++;
            res.end(JSON.stringify({choices: [{message: {content: '{"reply":"ok"}'}}]}));
        });
    }));
    const originalFetch = globalThis.fetch;
    let attempts = 0;
    const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
        if (++attempts === 1) return Promise.reject(dnsError());
        return originalFetch(input, init);
    });
    try {
        expect(await generateStructuredText(model, 'test', {})).toEqual({reply: 'ok'});
        expect(attempts).toBe(2);
        expect(submissions).toBe(1);
    } finally {
        fetchSpy.mockRestore();
    }
});

test('persistent DNS failures stop after one retry with actionable, redacted diagnostics', async () => {
    const model = textModel(await modelServer(() => {
    }));
    model.credential = 'private-test-token';
    model.model.displayName = 'model private-test-token';
    const fetchSpy = spyOn(globalThis, 'fetch').mockRejectedValue(dnsError('ENOTFOUND'));
    try {
        const error = await generateStructuredText(model, 'test', {}, {timeoutMs: 300_000}).catch(error => error);
        expect(error.errorCode).toBe('TEXT_DNS_FAILED');
        expect(error.status).toBe(502);
        expect(error.message).toContain('域名解析失败');
        expect(error.message).toContain('api.siliconflow.cn');
        expect(error.message).toContain('管理模型连接');
        expect(error.message).not.toContain('private-test-token');
        expect(error.message).not.toContain('或调整等待时长');
        expect(error.submissionUncertain).not.toBe(true);
        expect(fetchSpy).toHaveBeenCalledTimes(2);
    } finally {
        fetchSpy.mockRestore();
    }
});

test('cancellation and the overall deadline interrupt the DNS retry delay without another submission', async () => {
    const model = textModel(await modelServer(() => {
    }));
    const fetchSpy = spyOn(globalThis, 'fetch').mockRejectedValue(dnsError());
    try {
        const controller = new AbortController();
        const pending = generateStructuredText(model, 'test', {}, {signal: controller.signal}).catch(error => error);
        await Bun.sleep(10);
        controller.abort();
        expect((await pending).errorCode).toBe('TEXT_CANCELLED');
        expect(fetchSpy).toHaveBeenCalledTimes(1);
        fetchSpy.mockClear();
        const expired = await generateStructuredText(model, 'test', {}, {timeoutMs: 30}).catch(error => error);
        expect(expired.errorCode).toBe('TEXT_TIMEOUT');
        expect(fetchSpy).toHaveBeenCalledTimes(1);
    } finally {
        fetchSpy.mockRestore();
    }
});

test('nested connection timeouts are classified without retrying a text POST', async () => {
    const model = textModel(await modelServer(() => {
    }));
    const fetchSpy = spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('fetch failed', {
        cause: Object.assign(new Error('connection timed out'), {code: 'UND_ERR_CONNECT_TIMEOUT'}),
    }));
    try {
        const error = await generateStructuredText(model, 'test', {}).catch(error => error);
        expect(error.errorCode).toBe('TEXT_TIMEOUT');
        expect(error.status).toBe(504);
        expect(fetchSpy).toHaveBeenCalledTimes(1);
    } finally {
        fetchSpy.mockRestore();
    }
});

test('a failed response body is never replayed even if its error mentions DNS', async () => {
    const model = textModel(await modelServer(() => {
    }));
    const fetchSpy = spyOn(globalThis, 'fetch').mockResolvedValue(new Response(new ReadableStream({
        start(controller) {
            controller.error(dnsError());
        },
    })));
    try {
        await expect(generateStructuredText(model, 'test', {})).rejects.toMatchObject({errorCode: 'TEXT_DNS_FAILED'});
        expect(fetchSpy).toHaveBeenCalledTimes(1);
    } finally {
        fetchSpy.mockRestore();
    }
});

test('SiliconFlow hybrid Qwen defaults to no thinking and explicit thinking settings are respected', async () => {
    const requests: Record<string, unknown>[] = [];
    const model = textModel(await modelServer((req, res) => {
        let body = '';
        req.setEncoding('utf8');
        req.on('data', chunk => {
            body += chunk;
        });
        req.on('end', () => {
            requests.push(JSON.parse(body));
            res.end(JSON.stringify({
                choices: [{message: {content: '{"reply":"ok"}'}}],
                content: [{type: 'text', text: '{"reply":"ok"}'}]
            }));
        });
    }));
    model.provider.providerType = 'siliconflow';
    model.model.modelKey = 'Qwen/Qwen3.8-27B';
    expect(await generateStructuredText(model, 'test', {})).toEqual({reply: 'ok'});
    expect(requests.at(-1)?.enable_thinking).toBe(false);
    expect(model.route.params).toEqual({});
    model.route.params = {enableThinking: true, thinkingBudget: 1024, maxTokens: 8192, jsonMode: true};
    await generateStructuredText(model, 'test', {});
    expect(requests.at(-1)).toMatchObject({
        enable_thinking: true,
        thinking_budget: 1024,
        max_tokens: 8192,
        response_format: {type: 'json_object'}
    });
    model.route.params = {enable_thinking: false, thinking_budget: 1024};
    await generateStructuredText(model, 'test', {});
    expect(requests.at(-1)?.enable_thinking).toBe(false);
    expect(requests.at(-1)).not.toHaveProperty('thinking_budget');
    model.route.params = {};
    model.model.modelKey = 'Qwen/Qwen3-235B-A22B-Thinking-2507';
    await generateStructuredText(model, 'test', {});
    expect(requests.at(-1)).not.toHaveProperty('enable_thinking');
    model.model.modelKey = 'Qwen/Qwen3.8-27B';
    model.provider.providerType = 'custom';
    model.route.params = {enableThinking: true, thinkingBudget: 1024};
    await generateStructuredText(model, 'test', {});
    expect(requests.at(-1)).not.toHaveProperty('enable_thinking');
    expect(requests.at(-1)).not.toHaveProperty('thinking_budget');
    model.provider.providerType = 'siliconflow';
    model.route.adapterType = 'anthropic-messages';
    await generateStructuredText(model, 'test', {});
    expect(requests.at(-1)).not.toHaveProperty('enable_thinking');
});
