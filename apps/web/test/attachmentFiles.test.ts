import {expect, test} from 'bun:test';
import {collectAttachmentFiles, collectDroppedAttachments} from '../src/pages/home/attachmentFiles';

const text = (name: string, body = '资料') => new File([body], name, {lastModified: 123});

function fileEntry(file: File, fail = false): any {
    return {
        name: file.name,
        isFile: true,
        isDirectory: false,
        file: (ok: (file: File) => void, bad: (error: Error) => void) => fail ? bad(Error('denied')) : ok(file)
    };
}

function directory(name: string, batches: any[][], fail = false): any {
    return {
        name, isFile: false, isDirectory: true, createReader: () => {
            let index = 0;
            return {readEntries: (ok: (entries: any[]) => void, bad: (error: Error) => void) => fail ? bad(Error('denied')) : ok(batches[index++] || [])};
        }
    };
}

const transfer = (entries: any[], fallback: File[] = []) => ({
    items: entries.map(entry => ({
        kind: 'file',
        webkitGetAsEntry: () => entry,
        getAsFile: () => null
    })), files: fallback
}) as unknown as DataTransfer;

test('folder picker filters supported formats and empty files while retaining relative paths', () => {
    const nested = text('设定.JSON');
    Object.defineProperty(nested, 'webkitRelativePath', {value: '素材/人物/设定.JSON'});
    const result = collectAttachmentFiles([nested, text('说明.pdf'), text('空.txt', '')]);
    expect(result.files.map(item => item.path)).toEqual(['素材/人物/设定.JSON']);
    expect(result.files[0]!.file).toBe(nested);
    expect(result.skipped.map(item => item.path)).toEqual(['说明.pdf', '空.txt']);
    expect(result.hasDirectory).toBe(true);
});

test('drop recursively reads every directory batch and keeps same-name files from different folders', async () => {
    const one = text('设定.txt', '红衣'), two = text('设定.txt', '蓝衣');
    const entries = [directory('素材', [[directory('甲', [[fileEntry(one)]])], [directory('乙', [[fileEntry(two)]])]]), fileEntry(text('补充.md'))];
    const result = await collectDroppedAttachments(transfer(entries));
    expect(result.files.map(item => item.path)).toEqual(['素材/甲/设定.txt', '素材/乙/设定.txt', '补充.md']);
    expect(await result.files[1]!.file.text()).toBe('蓝衣');
    expect(result.hasDirectory).toBe(true);
});

test('unreadable children are reported without discarding readable siblings', async () => {
    const result = await collectDroppedAttachments(transfer([directory('素材', [[fileEntry(text('正常.txt')), fileEntry(text('拒绝.txt'), true), directory('禁读目录', [], true), fileEntry(text('忽略.exe'))]])]));
    expect(result.files.map(item => item.path)).toEqual(['素材/正常.txt']);
    expect(result.failed).toEqual(['素材/拒绝.txt', '素材/禁读目录']);
    expect(result.skipped.map(item => item.path)).toEqual(['素材/忽略.exe']);
});

test('drop captures entries synchronously before the protected drag store expires', async () => {
    let active = true;
    const input = transfer([fileEntry(text('一.txt')), fileEntry(text('二.txt'))]);
    for (const item of Array.from(input.items)) {
        const original = item.webkitGetAsEntry.bind(item);
        item.webkitGetAsEntry = () => {
            if (!active) throw Error('expired');
            return original();
        };
    }
    const pending = collectDroppedAttachments(input);
    active = false;
    expect((await pending).files.map(item => item.path)).toEqual(['一.txt', '二.txt']);
});

test('ordinary file drops still work without directory entry APIs or when entry lookup returns null', async () => {
    const file = text('普通.md');
    expect((await collectDroppedAttachments({
        items: [],
        files: [file]
    } as unknown as DataTransfer)).files[0]!.file).toBe(file);
    const input = {
        items: [{kind: 'file', getAsFile: () => file}, {kind: 'string', getAsFile: () => null}],
        files: [file]
    } as unknown as DataTransfer;
    expect((await collectDroppedAttachments(input)).files).toHaveLength(1);
    expect((await collectDroppedAttachments(transfer([null], [file]))).files[0]!.file).toBe(file);
});

test('an empty folder is reported as a directory selection with no supported files', async () => {
    const result = await collectDroppedAttachments(transfer([directory('空目录', [])]));
    expect(result.hasDirectory).toBe(true);
    expect(result.files).toEqual([]);
    expect(result.failed).toEqual([]);
});
