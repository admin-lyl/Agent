import {reactive} from 'vue';
import {readProjectText, saveProjectText, type ProjectTextContent} from '../../api/projectFiles';

export type FileDraft = {
    path: string;
    text: string;
    baseText: string;
    revision: string;
    dirty: boolean;
    saving: boolean;
    error: string;
    latest?: string
};
// One store per project keeps edits alive when the active file or canvas changes.
// Local recovery is synchronous, so closing/reloading cannot race a debounce.
const stores = new Map<string, ReturnType<typeof createStore>>();
if (typeof window !== 'undefined') window.addEventListener('beforeunload', event => {
    if ([...stores.values()].some(store => [...store.drafts.values()].some(d => d.dirty || d.saving))) {
        event.preventDefault();
        event.returnValue = '';
    }
});

function createStore(projectId: string) {
    const drafts = reactive(new Map<string, FileDraft>()), status = reactive({recoveryError: ''});
    const key = 'h3-project-file-drafts-v1:' + projectId;
    try {
        const saved = JSON.parse(localStorage.getItem(key) || '[]');
        if (!Array.isArray(saved)) throw Error();
        for (const item of saved.slice(0, 30)) if (typeof item.path === 'string' && typeof item.text === 'string' && typeof item.baseText === 'string' && typeof item.revision === 'string') drafts.set(item.path, {
            ...item,
            dirty: item.text !== item.baseText,
            saving: false,
            error: ''
        });
    } catch {
        status.recoveryError = '无法读取本地草稿；请保存文件后再离开。';
    }

    function persist() {
        try {
            const value = [...drafts.values()].filter(d => d.dirty).map(({path, text, baseText, revision}) => ({
                path,
                text,
                baseText,
                revision
            }));
            if (value.length) localStorage.setItem(key, JSON.stringify(value)); else localStorage.removeItem(key);
            status.recoveryError = '';
        } catch {
            status.recoveryError = '本地草稿备份失败，请保存文件后再关闭页面。';
        }
    }

    function receive(path: string, value: ProjectTextContent) {
        const old = drafts.get(path);
        if (old?.dirty || old?.saving) {
            if (old.revision !== value.revision && old.text !== value.text) old.error = '磁盘文件已变化；草稿已保留，请比较最新内容或另存副本。';
            return old;
        }
        const draft: FileDraft = {
            path,
            text: value.text,
            baseText: value.text,
            revision: value.revision,
            dirty: false,
            saving: false,
            error: ''
        };
        drafts.set(path, draft);
        return drafts.get(path)!;
    }

    function edit(path: string, text: string) {
        const draft = drafts.get(path);
        if (!draft) return;
        // HTML textareas expose LF; preserve a document that consistently used CRLF.
        if (draft.baseText.includes('\r\n') && !/(?<!\r)\n/.test(draft.baseText)) text = text.replace(/\r?\n/g, '\r\n');
        draft.text = text;
        draft.dirty = text !== draft.baseText;
        persist();
    }

    const saves = new Map<string, Promise<boolean>>();

    function save(path: string): Promise<boolean> {
        if (saves.has(path)) return saves.get(path)!;
        const d = drafts.get(path);
        if (!d?.dirty) return Promise.resolve(true);
        const text = d.text;
        d.saving = true;
        d.error = '';
        const work = saveProjectText(projectId, path, text, d.revision).then(result => {
            d.baseText = text;
            d.revision = result.revision;
            d.dirty = d.text !== text;
            d.latest = undefined;
            persist();
            return true;
        }).catch(error => {
            d.error = error.message;
            return false;
        }).finally(() => {
            d.saving = false;
            saves.delete(path);
        });
        saves.set(path, work);
        return work;
    }

    async function compare(path: string) {
        const d = drafts.get(path);
        if (!d) return;
        try {
            d.latest = (await readProjectText(projectId, path)).text;
        } catch (error) {
            d.error = (error as Error).message;
        }
    }

    async function discard(path: string) {
        const value = await readProjectText(projectId, path);
        drafts.delete(path);
        receive(path, value);
        persist();
    }

    function forget(path: string) {
        drafts.delete(path);
        persist();
    }

    function remap(oldPath: string, newPath: string) {
        for (const [path, draft] of [...drafts]) if (path === oldPath || path.startsWith(oldPath + '/')) {
            drafts.delete(path);
            draft.path = newPath + path.slice(oldPath.length);
            drafts.set(draft.path, draft);
        }
        persist();
    }

    async function saveAll(path?: string) {
        for (const d of drafts.values()) if ((!path || d.path === path || d.path.startsWith(path + '/')) && (d.dirty || d.saving)) {
            if (!await save(d.path) || d.dirty) return false;
        }
        return true;
    }

    return {drafts, status, receive, edit, save, compare, discard, forget, remap, saveAll};
}

export function projectFileDrafts(projectId: string) {
    if (!stores.has(projectId)) stores.set(projectId, createStore(projectId));
    return stores.get(projectId)!;
}
