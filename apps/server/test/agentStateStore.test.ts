import { expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defaultAgentSettings, type AgentState } from '@h3-video/shared/agentProject';
import * as storage from '../src/modules/agent/stateStore';
import { assertProjectStorage } from '../src/infrastructure/projectStorage';

test('state commit rejects stale snapshots and repairs a committed mirror without repeating the mutation', () => {
  expect(typeof storage.createAgentStateStore).toBe('function');
  const directory = mkdtempSync(join(tmpdir(), 'h3-state-')), db = new Database(':memory:');
  let failAt = '';
  try {
    const store = storage.createAgentStateStore({ db, project: () => ({ id: 'p', directory }), touch: () => {},
      normalizeSettings: value => ({ ...defaultAgentSettings(), ...value }), fault: stage => { if (stage === failAt) throw Error(stage); } });
    const state = { version: 1, assistantVersion: 1, projectId: 'p', canvasId: 'c', revision: 0, settings: defaultAgentSettings(),
      artifacts: { title: '', script: '', characters: '', setting: '', style: '', assets: [], shots: [], output: { width: 1280, height: 720, fps: 24 } },
      references: [], messages: [], tasks: [], selections: {}, conversations: [{ id: 'default', title: '默认', createdAt: 0, updatedAt: 0 }], updatedAt: 0 } as AgentState;
    store.commit(state);
    const old = store.read('p'), next = store.read('p'); next.messages.push({ id: 'm', role: 'user', text: 'new', createdAt: 1 });
    store.commit(next);
    const wrongIdentity = store.read('p'); wrongIdentity.storage!.commitId = 'other-commit';
    expect(() => store.commit(wrongIdentity)).toThrow('身份');
    old.settings.maxTasks = 4;
    expect(() => store.commit(old)).toThrow('状态已变化');
    failAt = 'prepare';
    const failed = store.read('p'); failed.messages.push({ id: 'not-committed', role: 'user', text: '', createdAt: 2 });
    expect(() => store.commit(failed)).toThrow('prepare');
    expect(store.read('p').messages).toHaveLength(1);
    failAt = 'transaction';
    const transaction = store.read('p'); transaction.messages.push({ id: 'rolled-back', role: 'user', text: '', createdAt: 2 });
    expect(() => store.commit(transaction)).toThrow('transaction');
    expect(store.read('p').messages).toHaveLength(1);
    failAt = 'mirror';
    const committed = store.read('p'); committed.messages.push({ id: 'committed', role: 'user', text: 'once', createdAt: 3 });
    expect(() => store.commit(committed)).toThrow('副本待同步');
    expect(store.read('p').messages).toHaveLength(2);
    expect(() => store.assertReady('p')).toThrow('副本待同步');
    expect(store.hasPendingMirrors()).toBe(true);
    failAt = ''; store.repair('p');
    expect(store.hasPendingMirrors()).toBe(false);
    store.assertReady('p');
    expect(JSON.parse(readFileSync(join(directory, '.agent/state.json'), 'utf8')).messages).toHaveLength(2);
    expect(store.read('p').messages).toHaveLength(2);
    failAt = 'mirrorCommitted';
    const interrupted = store.read('p'); interrupted.messages.push({ id: 'mirror-replaced', role: 'user', text: '', createdAt: 4 });
    expect(() => store.commit(interrupted)).toThrow('副本待同步');
    failAt = ''; store.repair('p');
    expect(store.read('p').messages).toHaveLength(3);
    const mirror = join(directory, '.agent/state.json'), bytes = readFileSync(mirror, 'utf8');
    const foreign = JSON.parse(bytes); foreign.storage.storageId = 'other-storage'; writeFileSync(mirror, JSON.stringify(foreign));
    expect(() => store.read('p')).toThrow('其他存储');
    writeFileSync(mirror, bytes);
    const stripped = JSON.parse(bytes); delete stripped.storage; writeFileSync(mirror, JSON.stringify(stripped));
    expect(() => assertProjectStorage(db, directory, 'p')).toThrow('身份');
    writeFileSync(mirror, bytes);
    rmSync(mirror);
    expect(() => assertProjectStorage(db, directory, 'p')).toThrow('副本缺失');
    writeFileSync(mirror, bytes);
    const row = db.query('SELECT data FROM agent_projects WHERE projectId=?').get('p') as { data: string };
    const invalid = JSON.parse(row.data); invalid.storage.commitId = 'unregistered-commit';
    db.query('UPDATE agent_projects SET data=? WHERE projectId=?').run(JSON.stringify(invalid), 'p');
    expect(() => store.read('p')).toThrow('身份');
    db.query('UPDATE agent_projects SET data=? WHERE projectId=?').run(row.data, 'p');
  } finally { db.close(); rmSync(directory, { recursive: true, force: true }); }
});
