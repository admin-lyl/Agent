import {randomUUID} from "node:crypto";
import {
    appendFileSync,
    existsSync,
    mkdirSync,
    readFileSync,
    realpathSync,
    renameSync,
    statSync,
    writeFileSync,
    openSync,
    readSync,
    closeSync
} from "node:fs";
import {createServer} from "node:net";
import {join, resolve} from "node:path";
import {createH3Client} from "../models/h3Client";
import {modelError, type ModelStore} from "../models/modelStore";
import {getSetting, setSetting} from "../project/workspace";
import {localModelPackages, packageBytes} from "./catalog";
import {downloadFile, ownedPath} from "./download";
import {evaluateHardware, existingDirectory, inspectHardware} from "./hardware";
import {launchService, prepareRuntime} from "./runtime";
import type {OwnedProcess} from "./process";
import type {LocalModelInstallation, LocalModelPackage} from "./types";

export interface LocalModelDependencies {
    packages: LocalModelPackage[];
    inspect: typeof inspectHardware;
    download: typeof downloadFile;
    prepare: typeof prepareRuntime;
    launch: typeof launchService;
    probe: (url: string, signal: AbortSignal) => Promise<{ ready: boolean; error?: string }>;
    startupTimeoutMs: number;
}

const pause = (ms: number) => new Promise<void>(done => setTimeout(done, ms));

async function availablePort() {
    const server = createServer();
    await new Promise<void>((done, fail) => {
        server.once("error", fail);
        server.listen(0, "127.0.0.1", done);
    });
    const port = (server.address() as { port: number }).port;
    await new Promise<void>((done, fail) => server.close(error => error ? fail(error) : done()));
    return port;
}

export function createLocalModelManager(store: ModelStore, dataDirectory: string, hasGenerationTasks: () => boolean, overrides: Partial<LocalModelDependencies> = {}) {
    const deps: LocalModelDependencies = {
        packages: localModelPackages,
        inspect: inspectHardware,
        download: downloadFile,
        prepare: prepareRuntime,
        launch: launchService,
        probe: (url, signal) => createH3Client({baseUrl: url}).health(signal),
        startupTimeoutMs: 180_000, ...overrides
    };
    const states = new Map<string, LocalModelInstallation>();
    const operations = new Map<string, { controller: AbortController; promise: Promise<void> }>();
    const services = new Map<string, OwnedProcess>();
    const stopping = new Set<string>();
    const preflighting = new Set<string>();
    let closing = false;
    store.db.exec("CREATE TABLE IF NOT EXISTS local_model_installations (packageId TEXT PRIMARY KEY, data TEXT NOT NULL)");
    for (const row of store.db.query<{ data: string }, []>("SELECT data FROM local_model_installations").all()) {
        const state = JSON.parse(row.data) as LocalModelInstallation;
        failOwnedJobs(state);
        if (["downloading", "verifying", "extracting", "configuring"].includes(state.phase)) {
            state.phase = "paused";
            state.message = "上次安装已暂停，可继续下载；已下载的文件会重新校验";
        } else if (["running", "starting"].includes(state.phase)) {
            state.phase = "stopped";
            state.message = "服务已停止，点击启动即可继续使用";
        }
        state.baseUrl = undefined;
        states.set(state.packageId, state);
        persist(state);
        disableProvider(state);
    }

    function persist(state: LocalModelInstallation) {
        state.updatedAt = Date.now();
        store.db.query("INSERT INTO local_model_installations(packageId,data) VALUES (?,?) ON CONFLICT(packageId) DO UPDATE SET data=excluded.data").run(state.packageId, JSON.stringify(state));
    }

    function update(state: LocalModelInstallation, patch: Partial<LocalModelInstallation>) {
        Object.assign(state, patch);
        persist(state);
    }

    function pkgFor(id: string) {
        const pkg = deps.packages.find(item => item.id === id);
        if (!pkg) throw modelError("LOCAL_PACKAGE_UNKNOWN", "未找到受支持的模型安装方案", 404);
        return pkg;
    }

    function stateFor(id: string) {
        pkgFor(id);
        const state = states.get(id);
        if (!state) throw modelError("LOCAL_NOT_INSTALLED", "请先安装此模型", 409);
        return state;
    }

    function assertOwned(state: LocalModelInstallation) {
        const marker = ownedPath(state.directory, ".h3-model-installation.json");
        const identity = existsSync(marker) ? JSON.parse(readFileSync(marker, "utf8")) : null;
        if (identity?.installationId !== state.installationId || identity?.packageId !== state.packageId || identity?.version !== state.version) throw modelError("LOCAL_DIRECTORY_CHANGED", "模型目录已移动或不属于此安装记录，请恢复原目录后重试", 409);
    }

    function assertIdle(id: string) {
        if (closing) throw modelError("APP_CLOSING", "应用正在退出", 503);
        if (operations.has(id) || stopping.has(id) || preflighting.has(id)) throw modelError("LOCAL_OPERATION_ACTIVE", "当前操作尚未完成，请等待或先暂停", 409);
    }

    function disableProvider(state: LocalModelInstallation) {
        const provider = store.providers().find(item => item.id === `managed-${state.packageId}`);
        if (provider?.enabled) store.saveProvider({
            ...provider,
            models: undefined,
            enabled: false,
            credentialAction: "keep"
        }, provider.id);
    }

    function failOwnedJobs(state: LocalModelInstallation) {
        if (!state.baseUrl) return;
        const jobs = store.db.query<{
            id: string;
            data: string
        }, [string]>("SELECT id,data FROM model_jobs WHERE providerId=? AND status NOT IN ('succeeded','failed','cancelled','detached')").all(`managed-${state.packageId}`);
        for (const job of jobs) {
            const data = JSON.parse(job.data);
            // Only this owned process is known to have exited. A manually edited
            // connection to another server must retain the normal recovery behavior.
            if (data.routeSnapshot?.baseUrl !== state.baseUrl) continue;
            store.updateJob(job.id, "failed", {
                errorCode: "LOCAL_SERVICE_STOPPED",
                error: "本地模型服务已退出，本次任务无法继续。重新启动模型后可重试生成；已保存素材会保留。"
            });
        }
    }

    function log(state: LocalModelInstallation, text: string) {
        try {
            assertOwned(state);
            const path = ownedPath(state.directory, "local-model.log");
            if (existsSync(path) && statSync(path).size > 2 * 1024 ** 2) {
                const previous = ownedPath(state.directory, "local-model.previous.log");
                renameSync(path, previous);
            }
            appendFileSync(path, text.replace(/\x1b\[[0-9;]*m/g, "").slice(-32_000) + (text.endsWith("\n") ? "" : "\n"));
        } catch (error) {
            console.error("本地模型日志写入失败", error instanceof Error ? error.message : error);
        }
    }

    function remainingBytes(pkg: LocalModelPackage, state?: LocalModelInstallation) {
        if (!state) return packageBytes(pkg);
        assertOwned(state);
        return pkg.files.reduce((sum, file) => {
            const target = ownedPath(state.directory, file.path),
                partial = ownedPath(state.directory, file.path + ".part");
            const size = existsSync(target) ? statSync(target).size : existsSync(partial) ? statSync(partial).size : 0;
            return sum + Math.max(0, file.bytes - Math.min(size, file.bytes));
        }, 0);
    }

    function launchOperation(state: LocalModelInstallation, action: (signal: AbortSignal) => Promise<void>) {
        const controller = new AbortController();
        const promise = Promise.resolve().then(() => action(controller.signal)).catch(error => {
            const message = error instanceof Error ? error.message : String(error);
            log(state, message);
            update(state, controller.signal.aborted
                ? {
                    phase: state.installed ? "stopped" : "paused",
                    message: state.installed ? "服务已停止" : "安装已暂停，下载进度已保留",
                    error: undefined
                }
                : {phase: "failed", message: "操作未完成，请查看原因后重试", error: message});
        }).finally(() => {
            operations.delete(state.packageId);
        });
        operations.set(state.packageId, {controller, promise});
    }

    function createInstallation(pkg: LocalModelPackage, input: string) {
        existingDirectory(input);
        mkdirSync(resolve(input), {recursive: true});
        const parent = realpathSync(resolve(input));
        const root = ownedPath(parent, `H3 Models/${pkg.id}-v${pkg.version}`);
        if (existsSync(root)) throw modelError("LOCAL_DIRECTORY_EXISTS", "此目录已存在，无法覆盖。请继续已有安装记录或选择另一个存储位置。", 409);
        const state: LocalModelInstallation = {
            packageId: pkg.id,
            version: pkg.version,
            installationId: randomUUID(),
            directory: root,
            installed: false,
            phase: "paused",
            completedBytes: 0,
            totalBytes: packageBytes(pkg),
            message: "等待安装",
            updatedAt: Date.now()
        };
        mkdirSync(root, {recursive: true});
        writeFileSync(ownedPath(root, ".h3-model-installation.json"), JSON.stringify({
            installationId: state.installationId,
            packageId: pkg.id,
            version: pkg.version
        }));
        states.set(pkg.id, state);
        persist(state);
        setSetting(store.db, "localModelDirectory", parent);
        return state;
    }

    async function install(id: string, directory?: string) {
        const pkg = pkgFor(id);
        assertIdle(id);
        if (services.has(id)) throw modelError("LOCAL_SERVICE_RUNNING", "请先停止此模型服务，再校验或修复环境", 409);
        let state = states.get(id);
        if (state && directory && resolve(directory) !== resolve(defaultDirectory()) && resolve(directory) !== resolve(state.directory)) throw modelError("LOCAL_DIRECTORY_LOCKED", "继续安装会沿用原存储位置，请勿更改目录", 409);
        preflighting.add(id);
        try {
            const target = state?.directory || directory || defaultDirectory();
            existingDirectory(target);
            const hardware = await deps.inspect(target);
            const compatible = evaluateHardware(hardware, pkg, remainingBytes(pkg, state));
            if (!compatible.supported) throw modelError("LOCAL_HARDWARE_UNSUPPORTED", compatible.blockers.join("\n"), 400);
            if (closing) throw modelError("APP_CLOSING", "应用正在退出", 503);
            if (!state) state = createInstallation(pkg, directory || defaultDirectory());
            assertOwned(state);
            if (state.version !== pkg.version) throw modelError("LOCAL_VERSION_MISMATCH", "安装版本与当前目录不一致，请使用原版本完成安装", 409);
            update(state, {
                phase: "downloading",
                installed: false,
                error: undefined,
                currentFile: undefined,
                message: "正在检查电脑和磁盘空间"
            });
            disableProvider(state);
            const installation = state;
            launchOperation(installation, async signal => {
                signal.throwIfAborted();
                let finished = 0, lastSaved = 0;
                for (const file of pkg.files) {
                    signal.throwIfAborted();
                    assertOwned(installation);
                    update(installation, {
                        currentFile: file.name,
                        phase: "downloading",
                        message: `正在准备 ${file.name}`,
                        completedBytes: finished
                    });
                    await deps.download(installation.directory, file, signal, (phase, bytes) => {
                        Object.assign(installation, {
                            phase,
                            completedBytes: finished + bytes,
                            message: phase === "verifying" ? `正在校验 ${file.name}` : `正在下载 ${file.name}`
                        });
                        if (Date.now() - lastSaved > 500) {
                            persist(installation);
                            lastSaved = Date.now();
                        }
                    });
                    finished += file.bytes;
                    update(installation, {completedBytes: finished});
                }
                signal.throwIfAborted();
                assertOwned(installation);
                await deps.prepare(pkg, installation, signal, text => log(installation, text), (message, configuring) => update(installation, {
                    phase: configuring ? "configuring" : "extracting",
                    message,
                    currentFile: undefined
                }), compatible.gpuIndex);
                signal.throwIfAborted();
                update(installation, {
                    installed: true,
                    phase: "installed",
                    message: "安装与校验完成，点击“启动并接入”检查服务",
                    error: undefined,
                    currentFile: undefined,
                    completedBytes: packageBytes(pkg)
                });
            });
            return {...installation};
        } finally {
            preflighting.delete(id);
        }
    }

    async function pauseInstall(id: string) {
        const state = stateFor(id);
        const operation = operations.get(id);
        if (state.phase === "starting") throw modelError("LOCAL_STARTING", "正在启动服务，请使用停止按钮", 409);
        if (operation) {
            operation.controller.abort(new Error("用户暂停安装"));
            await operation.promise;
        }
        return {...state};
    }

    function registerModel(state: LocalModelInstallation) {
        return store.db.transaction(() => {
            const providerId = `managed-${state.packageId}`, modelId = `managed-${state.packageId}-video`;
            store.saveProvider({
                name: pkgFor(state.packageId).name,
                providerType: "comfyui",
                location: "local",
                baseUrl: state.baseUrl!,
                authType: "none",
                credentialAction: "clear",
                headers: {},
                timeoutMs: 120000,
                enabled: true
            }, providerId);
            const model = store.addModel(providerId, {
                displayName: "H3 HiFi（由应用管理）", modelKey: "minimax-h3-local", enabled: true,
                routes: [{
                    taskType: "video",
                    adapterType: "comfyui-h3-video",
                    enabled: true,
                    params: {durations: [5, 10, 15], fps: 24, firstFrame: true}
                }]
            }, modelId);
            if (!store.defaults().video) store.saveDefaults({video: model.id});
            setSetting(store.db, "modelSetupV1", "1");
            return model.id;
        })();
    }

    async function start(id: string) {
        assertIdle(id);
        const state = stateFor(id), pkg = pkgFor(id);
        assertOwned(state);
        if (services.has(id)) return {...state};
        if (!state.installed) throw modelError("LOCAL_NOT_INSTALLED", "请先完成模型安装", 409);
        if (hasGenerationTasks()) throw modelError("MODEL_IN_USE", "当前有生成任务，请等待完成后再启动本地模型", 409);
        update(state, {phase: "starting", message: "正在启动本地服务并检查工作流", error: undefined});
        launchOperation(state, async signal => {
            const hardware = await deps.inspect(state.directory);
            const compatible = evaluateHardware(hardware, {...pkg, extraDiskBytes: 1024 ** 3}, 0);
            if (!compatible.supported) throw new Error(compatible.blockers.join("\n"));
            signal.throwIfAborted();
            for (const file of pkg.files.filter(file => file.kind === "model")) {
                const path = ownedPath(state.directory, file.path);
                if (!existsSync(path) || statSync(path).size !== file.bytes) throw new Error(`模型文件缺失或大小变化：${file.name}，请校验并修复`);
            }
            const port = await availablePort();
            signal.throwIfAborted();
            const child = await deps.launch(state, port, compatible.gpuIndex!, text => log(state, text));
            services.set(id, child);
            let exited = false;
            void child.exited.then(code => {
                exited = true;
                if (services.get(id) !== child) return;
                services.delete(id);
                if (!operations.has(id)) {
                    failOwnedJobs(state);
                    disableProvider(state);
                    update(state, {
                        phase: "failed",
                        baseUrl: undefined,
                        error: `本地服务已退出（${code}），请查看日志后重新启动`,
                        message: "服务意外停止"
                    });
                }
            });
            const stop = () => {
                void child.stop();
            };
            signal.addEventListener("abort", stop, {once: true});
            try {
                const baseUrl = `http://127.0.0.1:${port}`;
                const deadline = Date.now() + deps.startupTimeoutMs;
                let lastError = "服务还在加载";
                while (Date.now() < deadline) {
                    signal.throwIfAborted();
                    if (exited) throw new Error("本地服务启动失败，请查看日志检查依赖和显卡驱动");
                    try {
                        const response = await fetch(`${baseUrl}/h3-studio/identity`, {signal: AbortSignal.any([signal, AbortSignal.timeout(2000)])});
                        const identity = await response.json() as { installationId?: string; pid?: number };
                        if (identity.installationId !== state.installationId || identity.pid !== child.pid) throw new Error("服务端口被其他程序占用，请重新启动");
                        const health = await deps.probe(baseUrl, AbortSignal.any([signal, AbortSignal.timeout(10_000)]));
                        if (!health.ready) throw new Error(health.error || "本地工作流尚未就绪");
                        signal.throwIfAborted();
                        state.baseUrl = baseUrl;
                        const modelId = registerModel(state);
                        update(state, {
                            phase: "running",
                            message: "服务和工作流已就绪，可在项目中使用",
                            modelId,
                            error: undefined
                        });
                        return;
                    } catch (error) {
                        signal.throwIfAborted();
                        lastError = error instanceof Error ? error.message : String(error);
                    }
                    await pause(500);
                }
                throw new Error(`启动检查超时：${lastError}`);
            } catch (error) {
                services.delete(id);
                await child.stop();
                state.baseUrl = undefined;
                throw error;
            } finally {
                signal.removeEventListener("abort", stop);
            }
        });
        return {...state};
    }

    async function serviceHasJobs(state: LocalModelInstallation) {
        if (!services.has(state.packageId) || !state.baseUrl) return false;
        const response = await fetch(`${state.baseUrl}/queue`, {signal: AbortSignal.timeout(5000)});
        if (!response.ok) throw new Error("暂时无法确认本地生成任务状态，请稍后再停止服务");
        const queue = await response.json() as { queue_running?: unknown[]; queue_pending?: unknown[] };
        if (!Array.isArray(queue.queue_running) || !Array.isArray(queue.queue_pending)) throw new Error("本地任务状态无效，请稍后重试");
        return queue.queue_running.length > 0 || queue.queue_pending.length > 0;
    }

    async function stop(id: string, shuttingDown = false) {
        const state = stateFor(id);
        if (!shuttingDown && closing) throw modelError("APP_CLOSING", "应用正在退出", 503);
        if (stopping.has(id)) throw modelError("LOCAL_OPERATION_ACTIVE", "服务正在停止，请稍候", 409);
        stopping.add(id);
        const previousProvider = store.providers().find(item => item.id === `managed-${id}`);
        try {
            if (hasGenerationTasks()) throw modelError("MODEL_IN_USE", "仍有生成任务，请等待结束或先取消任务，再停止服务", 409);
            // Prevent a new app generation from being submitted between checking the
            // remote queue and stopping the process.
            disableProvider(state);
            if (await serviceHasJobs(state)) throw modelError("MODEL_IN_USE", "本地服务仍有排队或运行中的任务，请先等待完成", 409);
            const operation = operations.get(id);
            if (operation) {
                operation.controller.abort(new Error("停止本地模型操作"));
                await operation.promise;
            }
            const child = services.get(id);
            if (child) {
                services.delete(id);
                await child.stop();
            }
            disableProvider(state);
            update(state, {
                phase: state.installed ? "stopped" : "paused",
                baseUrl: undefined,
                message: state.installed ? "服务已停止，模型文件已保留" : "安装已暂停，下载进度已保留",
                error: undefined
            });
            return {...state};
        } catch (error) {
            if (previousProvider?.enabled && services.has(id)) {
                const provider = store.provider(previousProvider.id);
                store.saveProvider({
                    ...provider,
                    models: undefined,
                    enabled: true,
                    credentialAction: "keep"
                }, provider.id);
            }
            throw error;
        } finally {
            stopping.delete(id);
        }
    }

    const defaultDirectory = () => getSetting(store.db, "localModelDirectory") || join(dataDirectory, "models");
    return {
        catalog() {
            return {
                defaultDirectory: defaultDirectory(),
                packages: deps.packages.map(pkg => ({...pkg, downloadBytes: packageBytes(pkg)})),
                installations: [...states.values()].map(state => ({...state}))
            };
        },
        async check(directory?: string) {
            const path = directory || defaultDirectory();
            existingDirectory(path);
            const hardware = await deps.inspect(path);
            return {
                hardware,
                compatibility: Object.fromEntries(deps.packages.map(pkg => [pkg.id, evaluateHardware(hardware, pkg, states.has(pkg.id) ? remainingBytes(pkg, states.get(pkg.id)) : packageBytes(pkg))]))
            };
        },
        install, pause: pauseInstall, start, stop,
        logs(id: string) {
            const state = stateFor(id);
            assertOwned(state);
            const path = ownedPath(state.directory, "local-model.log");
            if (!existsSync(path)) return {text: "尚无运行日志"};
            const size = statSync(path).size, count = Math.min(size, 64 * 1024), buffer = Buffer.alloc(count);
            const file = openSync(path, "r");
            try {
                readSync(file, buffer, 0, count, size - count);
            } finally {
                closeSync(file);
            }
            return {text: buffer.toString("utf8").split(/\r?\n/).slice(-250).join("\n")};
        },
        async setDefault(id: string) {
            const state = stateFor(id);
            if (state.phase !== "running" || !state.modelId) throw modelError("MODEL_NOT_READY", "请先启动并接入此模型", 409);
            return store.saveDefaults({video: state.modelId});
        },
        async waitForIdle(id: string) {
            await operations.get(id)?.promise;
        },
        async shutdown() {
            closing = true;
            try {
                // Check all queues before stopping any service, so a refused exit leaves
                // every model and project usable.
                for (const [id] of services) if (await serviceHasJobs(stateFor(id))) throw new Error("本地服务仍有任务，请等待完成后再退出");
                for (const [id, operation] of operations) if (!services.has(id)) {
                    operation.controller.abort(new Error("退出应用，已保留安装进度"));
                    await operation.promise;
                }
                for (const [id] of [...services]) await stop(id, true);
            } catch (error) {
                closing = false;
                throw error;
            }
        },
    };
}
