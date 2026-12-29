import type { Database } from 'bun:sqlite';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

/** Reject foreign canvas lineage before opening/importing can mutate project metadata. */
export function assertCanvasStorage(db: Database, directory: string) {
  const hasTable = (name: string) => !!db.query("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(name);
  const identity = hasTable('canvas_storage_identity') ? (db.query('SELECT storageId FROM canvas_storage_identity WHERE id=1').get() as {storageId: string} | null)?.storageId : undefined;
  const files = readdirSync(directory, {withFileTypes: true}).filter(entry => entry.isFile() && entry.name.endsWith('.json') && entry.name !== 'project.json').map(entry => join(directory, entry.name));
  const folder = join(directory, 'canvases');
  if (existsSync(folder)) files.push(...readdirSync(folder, {withFileTypes: true}).filter(entry => entry.isFile() && entry.name.endsWith('.json')).map(entry => join(folder, entry.name)));
  for (const file of files) {
    let marker: any;
    try { marker = JSON.parse(readFileSync(file, 'utf8'))?.meta?.writeCommit; } catch { continue; }
    if (!marker) continue;
    const registered = hasTable('canvases') && (db.query('PRAGMA table_info(canvases)').all() as {name: string}[]).some(column => column.name === 'file')
      ? db.query('SELECT file,projectId FROM canvases WHERE id=?').get(marker.canvasId) as {file: string; projectId: string} | null : null;
    if (marker.storageId !== identity || !registered || resolve(registered.file).toLowerCase() !== resolve(file).toLowerCase() || registered.projectId !== marker.projectId)
      throw Object.assign(Error('画布来自其他存储或未登记提交，请先受控导入核对'), {status: 409, errorCode: 'CANVAS_STORAGE_CONFLICT'});
  }
}

type Identity = { storageId: string; commitId: string; stateRevision: number };
type Meta = Identity & { mirroredRevision: number; mirroredCommitId: string; candidatePath: string };
const conflict = (message: string, errorCode = 'AGENT_STORAGE_CONFLICT') => Object.assign(Error(message), { status: 409, errorCode });
const same = (storage: Identity | undefined, info: Identity) => storage?.storageId === info.storageId && storage?.commitId === info.commitId && storage?.stateRevision === info.stateRevision;

/** Check lineage before any component can recover or project database state. */
export function assertProjectStorage(db: Database, directory: string, expectedProjectId?: string) {
  const file = join(directory, '.agent', 'state.json');
  let mirror: { projectId: string; storage?: Identity } | undefined;
  try { if (existsSync(file)) mirror = JSON.parse(readFileSync(file, 'utf8')); }
  catch { throw conflict('项目状态副本无法解析，请先恢复核对', 'AGENT_STATE_UNKNOWN'); }
  if (!expectedProjectId && existsSync(join(directory, 'project.json'))) {
    try { expectedProjectId = JSON.parse(readFileSync(join(directory, 'project.json'), 'utf8')).id; }
    catch { throw conflict('项目元信息无法解析，请先恢复核对', 'AGENT_STATE_UNKNOWN'); }
  }
  if (mirror && expectedProjectId && mirror.projectId !== expectedProjectId) throw conflict('项目副本身份与登记项目不一致');
  const projectId = expectedProjectId || mirror?.projectId;
  const hasTable = (name: string) => !!db.query("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(name);
  const info = projectId && hasTable('agent_runtime_meta') ? db.query('SELECT * FROM agent_runtime_meta WHERE projectId=?').get(projectId) as Meta | null : null;
  const storageId = hasTable('agent_storage_identity') ? (db.query('SELECT storageId FROM agent_storage_identity WHERE id=1').get() as { storageId: string } | null)?.storageId : undefined;
  if (info) {
    const row = hasTable('agent_projects') ? db.query('SELECT data FROM agent_projects WHERE projectId=?').get(projectId!) as { data: string } | null : null;
    let committed: { projectId: string; storage?: Identity } | undefined;
    try { if (row) committed = JSON.parse(row.data); }
    catch { throw conflict('项目提交记录无法解析', 'AGENT_STATE_UNKNOWN'); }
    if (info.storageId !== storageId || !committed || committed.projectId !== projectId || !same(committed.storage, info)) throw conflict('项目数据库提交身份无法核对，请先恢复存储');
    if (!mirror) {
      const candidate = join(directory, '.agent', `state-${info.commitId}.candidate`);
      if (info.mirroredRevision < info.stateRevision && info.candidatePath === candidate && existsSync(candidate) && readFileSync(candidate, 'utf8') === row!.data) return;
      throw conflict('项目已提交副本缺失，请先恢复核对', 'AGENT_STATE_UNKNOWN');
    }
    if (!mirror.storage) {
      // The first commit may be replacing a pre-migration legacy mirror.
      if (info.mirroredRevision === 0 && info.stateRevision === 1) return;
      throw conflict('项目副本提交身份缺失，请先恢复核对');
    }
  } else if (!mirror?.storage) return;
  if (mirror?.storage?.storageId !== storageId) throw conflict('项目副本来自其他存储，请先显式导入核对');
  const latest = info && same(mirror?.storage, info);
  const previous = info && info.mirroredRevision < info.stateRevision && same(mirror?.storage, { storageId: info.storageId, commitId: info.mirroredCommitId, stateRevision: info.mirroredRevision });
  if (!latest && !previous) throw conflict('项目提交身份无法与数据库核对，请先恢复存储');
}
