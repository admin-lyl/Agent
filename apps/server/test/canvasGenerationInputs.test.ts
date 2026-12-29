import {expect, test} from 'bun:test';
import {Database} from 'bun:sqlite';
import {mkdtempSync, rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {defaultAgentSettings, type AgentState} from '@h3-video/shared/agentProject';
import {createAgentStateStore} from '../src/modules/agent/stateStore';
import {createModelStore} from '../src/modules/models/modelStore';

test('canvas input service reads the requested workspace without creating or activating an Agent manager', async () => {
    const {createCanvasGenerationInputs} = await import('../src/modules/canvas/generationInputs');
    const directory = mkdtempSync(join(tmpdir(), 'h3-canvas-inputs-')), db = new Database(':memory:');
    db.exec('CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT NOT NULL)');
    try {
        const states = createAgentStateStore({db, project: id => ({id, directory}), touch() {},
            normalizeSettings: value => ({...defaultAgentSettings(), ...value})});
        const jobs = createModelStore(db, directory);
        const document = {nodes: [{id: 'image', type: 'imageGeneration', data: {assetIds: ['prop']}}], edges: []};
        const service = createCanvasGenerationInputs({assets: states, jobs, readCanvas: () => document});
        const input = {clientRequestId: 'preview', projectId: 'p', canvasId: 'b', nodeId: 'image', taskType: 'image' as const, prompt: '拍摄', params: {}};
        expect(() => service.resolveCanvasMedia(input, document)).toThrow('建立本画布的资产');
        expect(db.query('SELECT COUNT(*) AS n FROM agent_projects').get()).toEqual({n: 0});
        const artifacts = (url: string) => ({title: '', script: '', characters: '', setting: '', style: '',
            assets: [{id: 'prop', kind: 'prop' as const, title: url, prompt: '', adoptedReferenceId: url, referenceIds: [], locked: false}],
            shots: [], output: {width: 1280, height: 720, fps: 24}});
        states.commit({version: 1, assistantVersion: 1, projectId: 'p', canvasId: 'a', revision: 0,
            settings: defaultAgentSettings(), artifacts: artifacts('a'), tasks: [], selections: {},
            references: [{id: 'a', name: 'a', kind: 'image', url: '/a.png'}, {id: 'b', name: 'b', kind: 'image', url: '/b.png'}],
            messages: [], conversations: [{id: 'default', title: '', createdAt: 0, updatedAt: 0}],
            workspaces: {b: {canvasId: 'b', artifacts: artifacts('b'), tasks: [], selections: {}, canvasPublished: false}}, updatedAt: 0} as AgentState);
        const before = db.query('SELECT data FROM agent_projects').get();
        const result = service.resolveCanvasMedia(input, document);
        expect(result.images).toEqual([{url: '/b.png', name: 'b'}]);
        expect(result.assetBindingSnapshot?.assets[0]).toMatchObject({id: 'prop', versionId: 'adopted:b', url: '/b.png'});
        expect(result.freezeReferences).toBe(true);
        expect(db.query('SELECT data FROM agent_projects').get()).toEqual(before);
        const updated = states.read('p'); updated.references.find(ref => ref.id === 'b')!.sourceMissing = true; states.commit(updated);
        expect(() => service.resolveCanvasMedia(input, document)).toThrow('没有可用的采用图片');
        expect(() => service.resolveCanvasMedia({...input, canvasId: 'c'}, document)).toThrow('不存在');
    } finally {db.close(); rmSync(directory, {recursive: true, force: true});}
});
