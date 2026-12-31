import express, {type Express} from 'express';
import type {Database} from 'bun:sqlite';
import {createHash, randomUUID} from 'node:crypto';
import {existsSync, mkdirSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync} from 'node:fs';
import {extname, join, resolve} from 'node:path';
import {z} from 'zod';
import {attachmentFileError, isTextAttachment, type CreationAttachment} from '@h3-video/shared/creationAttachments';
import {modelError} from '../models/modelStore';
import {isWithin} from './assets';

export const attachmentIdSchema = z.string().regex(/^[a-f0-9]{64}$/);
export const attachmentIdsSchema = z.array(attachmentIdSchema).refine(ids => new Set(ids).size === ids.length, '请勿重复引用同一附件');
export const attachmentSchema = z.object({
    id: attachmentIdSchema,
    name: z.string().min(1).max(255),
    kind: z.enum(['image', 'text']),
    mimeType: z.string().max(80),
    size: z.number().int().positive()
}).strict();
export const attachmentsSchema = z.array(attachmentSchema);
export type TextImage = { mimeType: string; data: string };
type LoadedAttachment = CreationAttachment & { content: Buffer; text?: string };

function decodeText(content: Buffer) {
    const encoding = content[0] === 0xff && content[1] === 0xfe ? 'utf-16le' : content[0] === 0xfe && content[1] === 0xff ? 'utf-16be' : 'utf-8';
    try {
        const text = new TextDecoder(encoding, {fatal: true}).decode(content);
        if (text.includes('\0') || !text.trim()) throw Error();
        return text;
    } catch {
        throw modelError('ATTACHMENT_ENCODING', '文本附件需为非空的 UTF-8 或带 BOM 的 UTF-16 文本，请转换编码后重试');
    }
}

function imageMime(content: Buffer) {
    if (content.length >= 24 && content.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) && content.readUInt32BE(16) && content.readUInt32BE(20)) return 'image/png';
    if (content.length > 3 && content[0] === 0xff && content[1] === 0xd8 && content[2] === 0xff) return 'image/jpeg';
    if (content.length > 16 && content.toString('ascii', 0, 4) === 'RIFF' && content.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
    throw modelError('ATTACHMENT_FORMAT', '图片内容无法识别，请使用有效的 JPG、PNG 或 WebP 文件');
}

export function createAttachmentStore(db: Database, dataDirectory: string) {
    const directory = resolve(dataDirectory, 'creation-attachments');
    mkdirSync(directory, {recursive: true});
    db.exec('CREATE TABLE IF NOT EXISTS creation_attachments (id TEXT PRIMARY KEY, metadata TEXT NOT NULL)');

    function metadata(id: string): CreationAttachment {
        attachmentIdSchema.parse(id);
        const row = db.query('SELECT metadata FROM creation_attachments WHERE id=?').get(id) as {
            metadata: string
        } | null;
        if (!row || !existsSync(join(directory, id))) throw modelError('ATTACHMENT_MISSING', '附件已不可用，请移除后重新添加', 404);
        return attachmentSchema.parse(JSON.parse(row.metadata));
    }

    function load(ids: string[] = []): LoadedAttachment[] {
        return attachmentIdsSchema.parse(ids).map(id => {
            const meta = metadata(id);
            const path = realpathSync(join(directory, id));
            if (!isWithin(realpathSync(directory), path)) throw modelError('ATTACHMENT_PATH', '附件路径无效', 403);
            const content = readFileSync(path);
            const digest = createHash('sha256').update(meta.name).update('\0').update(content).digest('hex');
            if (content.length !== meta.size || digest !== id) throw modelError('ATTACHMENT_CHANGED', '附件内容已变化，请重新添加');
            return {...meta, content, ...(meta.kind === 'text' ? {text: decodeText(content)} : {})};
        });
    }

    function save(rawName: string, content: Buffer): CreationAttachment {
        const name = rawName.split(/[\\/]/).at(-1)?.replace(/[\u0000-\u001f]/g, '').trim() || '';
        if (!name || name.length > 255) throw modelError('ATTACHMENT_NAME', '附件名称无效或过长');
        const error = attachmentFileError(name, content.length);
        if (error) throw modelError('ATTACHMENT_INVALID', error);
        const kind = isTextAttachment(name) ? 'text' : 'image';
        const mimeType = kind === 'text' ? (/\.json$/i.test(name) ? 'application/json' : 'text/plain') : imageMime(content);
        if (kind === 'text') decodeText(content);
        const id = createHash('sha256').update(name).update('\0').update(content).digest('hex');
        const meta: CreationAttachment = {id, name, kind, mimeType, size: content.length};
        // Content-addressed files make a retry after a lost upload response idempotent.
        const path = join(directory, id);
        if (existsSync(path) && !isWithin(realpathSync(directory), realpathSync(path))) throw modelError('ATTACHMENT_PATH', '附件路径无效', 403);
        if (!existsSync(path) || !readFileSync(path).equals(content)) {
            const temporary = join(directory, randomUUID() + '.upload');
            try {
                writeFileSync(temporary, content, {flag: 'wx'});
                renameSync(temporary, path);
            } finally {
                if (existsSync(temporary)) unlinkSync(temporary);
            }
        }
        db.query('INSERT OR IGNORE INTO creation_attachments VALUES(?,?)').run(id, JSON.stringify(meta));
        return meta;
    }

    function prepare(ids: string[] | undefined, prompt: string, maxLength = Number.POSITIVE_INFINITY, useImages = true) {
        const files = load(ids);
        const combined = [prompt, ...files.filter(file => file.kind === 'text').map(file => `参考文本「${file.name}」：\n${file.text}`)].join('\n\n');
        if (combined.length > maxLength) throw modelError('ATTACHMENT_CONTEXT_TOO_LONG', `描述与文本附件合计不能超过 ${maxLength} 字符，请精简附件或描述`);
        let images: TextImage[] | undefined;
        return {
            prompt: combined, files, get images() {
                return images ??= useImages ? files.filter(file => file.kind === 'image').map(file => ({
                    mimeType: file.mimeType,
                    data: file.content.toString('base64')
                })) : [];
            }
        };
    }

    function materialize(files: LoadedAttachment[], project: { id: string; directory: string }, canvasId: string) {
        if (!/^[a-zA-Z0-9_-]{1,64}$/.test(canvasId)) throw modelError('ATTACHMENT_PATH', '画布标识无效');
        const root = realpathSync(project.directory);
        const target = join(root, 'assets', canvasId, 'attachments');
        mkdirSync(target, {recursive: true});
        if (!isWithin(root, realpathSync(target))) throw modelError('ATTACHMENT_PATH', '项目附件目录无效', 403);
        return files.map((file, index) => {
            const extension = file.kind === 'text' ? extname(file.name).toLowerCase() : ({
                'image/png': '.png',
                'image/jpeg': '.jpg',
                'image/webp': '.webp'
            }[file.mimeType] || '.png');
            const filename = file.id + extension;
            const path = `assets/${canvasId}/attachments/${filename}`;
            if (!existsSync(join(target, filename))) writeFileSync(join(target, filename), file.content, {flag: 'wx'});
            const url = `/api/projects/${encodeURIComponent(project.id)}/assets?path=${encodeURIComponent(path)}`;
            const nodeId = 'attachment-' + file.id.slice(0, 32);
            return {
                id: file.id, kind: file.kind, url, name: file.name, nodeId, node: {
                    id: nodeId, type: file.kind, position: {x: -360, y: 100 + index * 280}, data: {
                        label: file.name,
                        mediaName: file.name,
                        attachmentId: file.id,
                        status: 'done', ...(file.kind === 'image' ? {url} : {text: file.text, attachmentUrl: url}),
                    }
                }
            };
        });
    }

    return {metadata, load, save, prepare, materialize};
}

export type CreationAttachmentStore = ReturnType<typeof createAttachmentStore>;

export function installCreationAttachments(app: Express, store: CreationAttachmentStore) {
    app.post('/api/creation-attachments', express.raw({type: 'application/octet-stream', limit: '1gb'}), (req, res) => {
        if (!Buffer.isBuffer(req.body)) throw modelError('ATTACHMENT_BODY', '请上传文件内容');
        res.status(201).json({
            code: 201,
            data: store.save(String(req.query.name || ''), req.body),
            message: '附件已添加'
        });
    });
    app.get('/api/creation-attachments/:id', (req, res) => res.json({
        code: 200,
        data: store.metadata(req.params.id),
        message: '成功'
    }));
    app.get('/api/creation-attachments/:id/content', (req, res) => {
        const file = store.load([req.params.id])[0]!;
        res.set({
            'Content-Type': file.kind === 'text' ? `${file.mimeType}; charset=utf-8` : file.mimeType,
            'X-Content-Type-Options': 'nosniff',
            'Cache-Control': 'private, max-age=31536000, immutable'
        });
        res.send(file.kind === 'text' ? file.text : file.content);
    });
}
