import {appendFileSync, existsSync, mkdirSync, renameSync, statSync} from "node:fs";
import {resolve} from "node:path";
import {formatWithOptions} from "node:util";

export function installLogging(dataDirectory: string) {
    const directory = resolve(dataDirectory, "logs");
    mkdirSync(directory, {recursive: true});
    const path = resolve(directory, "desktop.log");
    if (existsSync(path) && statSync(path).size > 5 * 1024 * 1024) renameSync(path, resolve(directory, `desktop-${Date.now()}.log`));
    for (const method of ["log", "info", "warn", "error", "debug"] as const) {
        const original = console[method].bind(console);
        console[method] = (...args: unknown[]) => {
            try {
                appendFileSync(path, `${new Date().toISOString()} [${method}] ${formatWithOptions({colors: false}, ...args)}\n`);
            } catch { /* Keep stderr usable on a full disk. */
            }
            original(...args);
        };
    }
    return directory;
}
