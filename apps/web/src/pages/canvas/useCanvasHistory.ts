import {ref} from "vue";

/**
 * 画布撤销/重做栈。快照是规范化 JSON 字符串，apply 由画布实现
 * （解析后写回 Vue Flow），因此这里只负责栈与脏标记。
 */
export function useCanvasHistory(snapshot: () => string, apply: (value: string) => Promise<void> | void) {
    const past: string[] = [];
    const future: string[] = [];
    let current = "";
    let applying = false;
    const canUndo = ref(false);
    const canRedo = ref(false);

    function sync() {
        canUndo.value = past.length > 0;
        canRedo.value = future.length > 0;
    }

    function reset() {
        current = snapshot();
        past.length = 0;
        future.length = 0;
        sync();
    }

    function commit() {
        if (applying) return;
        const value = snapshot();
        if (value === current) return;
        past.push(current);
        if (past.length > 100) past.shift();
        current = value;
        future.length = 0;
        sync();
    }

    async function undo() {
        if (!past.length || applying) return;
        applying = true;
        const value = past.pop()!;
        future.push(current);
        current = value;
        try {
            await apply(value);
        } finally {
            applying = false;
            sync();
        }
    }

    async function redo() {
        if (!future.length || applying) return;
        applying = true;
        const value = future.pop()!;
        past.push(current);
        current = value;
        try {
            await apply(value);
        } finally {
            applying = false;
            sync();
        }
    }

    return {canUndo, canRedo, commit, undo, redo, reset, isApplying: () => applying};
}
