import {expect, spyOn, test} from 'bun:test';
import * as agent from '../src/api/agent';

test('Agent client preserves encoded targets, read queries, update methods and reference refresh requests', async () => {
    const received: { method: string; path: string; body: unknown }[] = [];
    const server = Bun.serve({
        hostname: '127.0.0.1', port: 0, async fetch(request) {
            const url = new URL(request.url);
            const text = await request.text();
            received.push({
                method: request.method,
                path: url.pathname + url.search,
                body: text ? JSON.parse(text) : null
            });
            return Response.json({code: 200, data: {id: 'ref', canvasId: 'canvas', revision: 7}, message: '成功'});
        }
    });
    const nativeFetch = globalThis.fetch;
    const transport = spyOn(globalThis, 'fetch').mockImplementation((url, options) => nativeFetch(new URL(String(url), server.url), options));
    try {
        expect(typeof agent.readAgent).toBe('function');
        expect((await agent.readAgent('project/1', {canvasId: '画布 1', conversationId: 'default'})).revision).toBe(7);
        await agent.sendAgentCommand('project/1', 'update', {revision: 7});
        await agent.refreshAgentReference('project/1', 'ref/1');
        expect(received).toEqual([
            {
                method: 'GET',
                path: '/api/projects/project%2F1/agent?canvasId=%E7%94%BB%E5%B8%83+1&conversationId=default',
                body: null
            },
            {method: 'PUT', path: '/api/projects/project%2F1/agent', body: {revision: 7}},
            {method: 'POST', path: '/api/projects/project%2F1/agent/references/ref%2F1/refresh', body: null},
        ]);
    } finally {
        transport.mockRestore();
        server.stop(true);
    }
});

test('Agent reference clients keep the refresh POST and operation-specific error fallback', async () => {
    const received: string[] = [];
    const server = Bun.serve({
        hostname: '127.0.0.1', port: 0, fetch(request) {
            received.push(request.method + ' ' + new URL(request.url).pathname);
            return Response.json({errorCode: 'STALE'}, {status: 409});
        }
    });
    const nativeFetch = globalThis.fetch;
    const transport = spyOn(globalThis, 'fetch').mockImplementation((url, options) => nativeFetch(new URL(String(url), server.url), options));
    try {
        expect(typeof agent.previewAgentBatch).toBe('function');
        await expect(agent.previewAgentBatch('p', {revision: 1, canvasId: 'c', kind: 'image', targetIds: ['s']}))
            .rejects.toMatchObject({message: '批量预览失败', status: 409, errorCode: 'STALE'});
        await expect(agent.refreshAgentReference('p', 'r')).rejects.toMatchObject({message: '刷新失败'});
        expect(received).toEqual(['POST /api/projects/p/agent/batch/preview', 'POST /api/projects/p/agent/references/r/refresh']);
    } finally {
        transport.mockRestore();
        server.stop(true);
    }
});
