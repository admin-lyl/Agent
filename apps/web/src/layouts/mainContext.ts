import {inject, type InjectionKey} from "vue";
import type {useCreationWorkspace} from "../stores/creationWorkspace";

export type MainContext = ReturnType<typeof useCreationWorkspace>;
export const mainContextKey: InjectionKey<MainContext> = Symbol("creationWorkspace");

export function useMainContext() {
    const context = inject(mainContextKey);
    if (!context) throw new Error("创作工作区尚未初始化");
    return context;
}
