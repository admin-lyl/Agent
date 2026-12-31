import {dlopen, FFIType, ptr} from 'bun:ffi';
import {closeSync, constants, existsSync, lstatSync, mkdirSync, openSync, realpathSync} from 'node:fs';
import {isAbsolute, join, parse, relative, resolve} from 'node:path';
import {randomUUID} from 'node:crypto';

function failure(code: string, message: string, cause?: unknown) {
    return Object.assign(new Error(message, {cause}), {status: 409, errorCode: code});
}

function exclusiveFile(file: string): () => void {
    if (existsSync(file) && lstatSync(file).isSymbolicLink()) throw failure('PROJECT_LOCK_INVALID', '锁文件不能是符号链接');
    if (process.platform === 'win32') {
        const library = dlopen('kernel32.dll', {
            CreateFileW: {
                args: [FFIType.ptr, FFIType.u32, FFIType.u32, FFIType.ptr, FFIType.u32, FFIType.u32, FFIType.ptr],
                returns: FFIType.ptr
            },
            GetLastError: {args: [], returns: FFIType.u32},
            CloseHandle: {args: [FFIType.ptr], returns: FFIType.bool},
        });
        const name = Buffer.from(file + '\0', 'utf16le');
        // OPEN_ALWAYS, shareMode=0: a live OS handle owns the file, including across process crashes.
        const handle = library.symbols.CreateFileW(ptr(name), 0xc0000000, 0, null, 4, 0x80, null);
        if (!handle || Number(handle) < 0 || Number(handle) >= 2 ** 63) {
            const code = library.symbols.GetLastError();
            library.close();
            throw failure(code === 32 || code === 33 ? 'PROJECT_IN_USE' : 'PROJECT_LOCK_FAILED', code === 32 || code === 33 ? '项目或数据目录已由其他服务占用' : `无法取得目录独占锁（Windows ${code}）`);
        }
        let closed = false;
        return () => {
            if (!closed) {
                closed = true;
                library.symbols.CloseHandle(handle);
                library.close();
            }
        };
    }
    const library = dlopen(process.platform === 'darwin' ? '/usr/lib/libSystem.B.dylib' : 'libc.so.6', {
        flock: {args: [FFIType.i32, FFIType.i32], returns: FFIType.i32},
    });
    const fd = openSync(file, constants.O_CREAT | constants.O_RDWR | constants.O_NOFOLLOW, 0o600);
    if (library.symbols.flock(fd, 2 | 4) !== 0) {
        closeSync(fd);
        library.close();
        throw failure('PROJECT_IN_USE', '项目或数据目录已由其他服务占用');
    }
    let closed = false;
    return () => {
        if (!closed) {
            closed = true;
            closeSync(fd);
            library.close();
        }
    };
}

function canonical(directory: string) {
    const path = realpathSync(resolve(directory));
    if (path.startsWith('\\\\') || path.startsWith('//')) throw failure('PROJECT_STORAGE_UNSUPPORTED', '独占写入仅支持本机磁盘');
    if (process.platform === 'win32') {
        const library = dlopen('kernel32.dll', { GetDriveTypeW: { args: [FFIType.ptr], returns: FFIType.u32 } });
        const root = Buffer.from(parse(path).root + '\0', 'utf16le');
        try {
            const type = library.symbols.GetDriveTypeW(ptr(root));
            if (type === 0 || type === 1 || type === 4) throw failure('PROJECT_STORAGE_UNSUPPORTED', '项目独占写入需要可识别的本机磁盘，不支持映射网络盘');
        } finally { library.close(); }
    }
    return process.platform === 'win32' ? path.toLowerCase() : path;
}

export function createProjectOwnership(dataDirectory: string) {
    mkdirSync(dataDirectory, {recursive: true});
    const dataRoot = canonical(dataDirectory), releases = new Map<string, () => void>();
    releases.set(dataRoot, exclusiveFile(join(dataRoot, '.h3-owner.lock')));
    let closed = false;
    return {
        instanceId: randomUUID(),
        dataRoot,
        claim(directory: string) {
            if (closed) throw failure('PROJECT_OWNER_CLOSED', '服务已释放项目写入归属');
            const root = canonical(directory), key = 'project:' + root;
            if (releases.has(key)) return root;
            const lockDirectory = join(root, '.agent');
            mkdirSync(lockDirectory, {recursive: true});
            const delta = relative(root, realpathSync(lockDirectory));
            if (delta.startsWith('..') || isAbsolute(delta)) throw failure('PROJECT_LOCK_INVALID', '项目锁目录不能指向工程之外');
            releases.set(key, exclusiveFile(join(lockDirectory, 'owner.lock')));
            return root;
        },
        close() {
            if (closed) return;
            closed = true;
            for (const release of [...releases.values()].reverse()) release();
            releases.clear();
        },
    };
}

export type ProjectOwnership = ReturnType<typeof createProjectOwnership>;
