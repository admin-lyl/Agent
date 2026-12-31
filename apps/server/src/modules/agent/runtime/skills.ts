import {YAML} from 'bun';
import {createHash} from 'node:crypto';
import {posix} from 'node:path';
import {z} from 'zod';
import {modelError} from '../../models/modelStore';

const metadataSchema = z.object({
    name: z.string().regex(/^[a-z][a-zA-Z0-9-]{0,63}$/),
    description: z.string().trim().min(1).max(2000),
    metadata: z.object({version: z.string().min(1).max(64)}).optional(),
});
const maxDocumentBytes = 96 * 1024;
export type AgentSkillSource = { files: Record<string, string> };
export type AgentSkillInfo = { name: string; description: string; version: string; files: string[] };
export type AgentSkillDocument = { name: string; version: string; path: string; content: string; sha256: string };

function relativePath(value: string) {
    if (!value || value.length > 512 || /[\\\x00-\x1f:%?]/.test(value) || posix.isAbsolute(value)) {
        throw modelError('AGENT_SKILL_PATH_INVALID', '技能资料必须使用技能目录内的相对 Markdown 路径');
    }
    const normalized = posix.normalize(value);
    if (normalized === '..' || normalized.startsWith('../') || !normalized.endsWith('.md')) {
        throw modelError('AGENT_SKILL_PATH_INVALID', '技能资料路径不能越出技能目录，且必须是 Markdown 文件');
    }
    return normalized;
}

/** Resolve links relative to the current document, without exposing the host filesystem. */
export function resolveSkillPath(path = 'SKILL.md', from = 'SKILL.md') {
    const current = relativePath(from);
    const target = path.split('#')[0]!;
    if (!target) return current;
    // Validate before joining: posix.join would otherwise hide an absolute path.
    if (posix.isAbsolute(target) || /[\\\x00-\x1f:%?]/.test(target)) {
        throw modelError('AGENT_SKILL_PATH_INVALID', '技能资料路径无效');
    }
    return relativePath(posix.join(posix.dirname(current), target));
}

export function createAgentSkillCatalog(sources: AgentSkillSource[]) {
    const skills = new Map<string, { info: AgentSkillInfo; files: Map<string, string> }>();
    for (const source of sources) {
        const files = new Map<string, string>();
        for (const [path, content] of Object.entries(source.files)) {
            const canonical = relativePath(path);
            if (canonical !== path || files.has(path) || Buffer.byteLength(content) > maxDocumentBytes) {
                throw modelError('AGENT_SKILL_INVALID', '技能文件名必须规范且正文不能超过 96 KiB');
            }
            files.set(path, content);
        }
        const main = files.get('SKILL.md')?.replace(/^\uFEFF/, '');
        const frontmatter = main?.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
        if (!frontmatter || !main!.slice(frontmatter[0].length).trim()) {
            throw modelError('AGENT_SKILL_INVALID', 'SKILL.md 必须包含元信息和正文');
        }
        let parsed: z.infer<typeof metadataSchema>;
        try {
            parsed = metadataSchema.parse(YAML.parse(frontmatter[1]!));
        } catch {
            throw modelError('AGENT_SKILL_INVALID', 'SKILL.md 的 name、description 或版本元信息无效');
        }
        if (skills.has(parsed.name)) throw modelError('AGENT_SKILL_DUPLICATE', '技能名称重复：' + parsed.name);
        skills.set(parsed.name, {
            files, info: {
                name: parsed.name, description: parsed.description,
                version: parsed.metadata?.version || 'unversioned', files: [...files.keys()].sort()
            }
        });
    }
    return {
        list: (): AgentSkillInfo[] => [...skills.values()].map(({info}) => ({...info, files: [...info.files]})),
        read(name: string, path = 'SKILL.md', from = 'SKILL.md'): AgentSkillDocument {
            const skill = skills.get(name);
            if (!skill) throw modelError('AGENT_SKILL_NOT_FOUND', '技能不存在：' + name, 404);
            const current = relativePath(from);
            if (!skill.files.has(current)) throw modelError('AGENT_SKILL_FILE_NOT_FOUND', '引用来源文档不存在', 404);
            const resolved = resolveSkillPath(path, current), content = skill.files.get(resolved);
            if (content === undefined) throw modelError('AGENT_SKILL_FILE_NOT_FOUND', '技能资料不存在：' + resolved, 404);
            return {
                name, version: skill.info.version, path: resolved, content,
                sha256: createHash('sha256').update(content).digest('hex')
            };
        },
    };
}
