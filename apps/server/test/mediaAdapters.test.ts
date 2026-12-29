import {expect, test} from 'bun:test';
import type {ResolvedModel} from '../src/modules/models/modelStore';

test('prepared image adapters wait for host dispatch authority and preserve edit transport', async () => {
    const {prepareMediaSubmission} = await import('../src/modules/models/adapters');
    const calls: Array<{path: string; body: unknown}> = [];
    const remote = Bun.serve({port: 0, async fetch(request) {
        calls.push({path: new URL(request.url).pathname, body: await request.formData()});
        return Response.json({data: [{b64_json: 'output'}]});
    }});
    try {
        const model = {baseUrl: String(remote.url).replace(/\/$/, ''), credential: '', headers: {},
            provider: {timeoutMs: 1000}, model: {modelKey: 'gpt-image-1'},
            route: {adapterType: 'openai-images', params: {}}} as ResolvedModel;
        const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a6X8AAAAASUVORK5CYII=', 'base64');
        const input = {clientRequestId: 'adapter-test', taskType: 'image' as const, projectId: 'p', canvasId: 'c', nodeId: 'n',
            prompt: '花园', params: {size: '1024x1024', count: 1, background: 'auto'}, images: [{url: '/first.png'}, {url: '/second.png'}]};
        const context = {model, input, effectiveInput: input, jobId: 'job', readReference: async (reference: {url: string}) => ({content: png, name: reference.url.slice(1)})};
        const prepared = await prepareMediaSubmission(context);
        expect(prepared.kind).toBe('image');
        if (prepared.kind !== 'image') throw Error('Expected an image submission');
        expect(prepared.imageRequest.endpoint).toBe('images/edits');
        expect(calls).toHaveLength(0);
        await expect(prepared.execute(() => {throw Error('stopped');})).rejects.toThrow('stopped');
        expect(calls).toHaveLength(0);
        const result = await prepared.execute(() => {});
        expect(result).toEqual({data: [{b64_json: 'output'}]});
        expect(calls).toHaveLength(1);
        const form = calls[0]!.body as FormData;
        expect(form.get('prompt')).toBe('花园');
        expect(form.getAll('image[]').map(file => (file as File).name)).toEqual(['first.png', 'second.png']);
        expect(prepared.imageRequest.parameters).not.toHaveProperty('prompt');
        expect(prepared.imageRequest.parameters).not.toHaveProperty('images');
    } finally {remote.stop(true);}
});

test('all registered media adapters require a fresh guard before their generation request', async () => {
    const {prepareMediaSubmission} = await import('../src/modules/models/adapters');
    const {prepareSiliconImage} = await import('../src/modules/models/adapters/siliconflow');
    let submitted = 0;
    const remote = Bun.serve({port: 0, fetch(request) {
        if (request.method === 'POST') submitted++;
        return Response.json({});
    }});
    try {
        for (const adapterType of ['openai-images', 'siliconflow-image', 'custom-image-json', 'siliconflow-video', 'h3-public-video', 'comfyui-h3-video', 'comfyui-checkpoint-image']) {
            const model = {baseUrl: String(remote.url).replace(/\/$/, ''), credential: '', headers: {},
                provider: {timeoutMs: 1000}, model: {modelKey: 'test'}, route: {adapterType, params: {}}} as ResolvedModel;
            const input = {clientRequestId: 'guard-test', taskType: adapterType.includes('video') ? 'video' as const : 'image' as const,
                projectId: 'p', canvasId: 'c', nodeId: 'n', prompt: '测试', params: {size: '1024x1024', count: 1}};
            const prepared = await prepareMediaSubmission({model, input, effectiveInput: input, jobId: 'job', readReference: async () => {throw Error('unused');}});
            await expect(prepared.execute(() => {throw Error('host stopped ' + adapterType);})).rejects.toThrow('host stopped');
            expect(submitted).toBe(0);
            if (adapterType === 'siliconflow-image') {
                const single = await prepareSiliconImage({model, input, effectiveInput: input, jobId: 'job', readReference: async () => {throw Error('unused');}}, 17, 2);
                expect(single.imageRequest.parameters.seed).toBe(19);
                await expect(single.execute(() => {throw Error('batch stopped');})).rejects.toThrow('batch stopped');
                expect(submitted).toBe(0);
            }
        }
    } finally {remote.stop(true);}
});
