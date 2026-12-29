import type {InjectionKey, Ref} from "vue";
import type {ProductionState} from "../../api/workspace";

export const productionContextKey: InjectionKey<{
    state: Ref<ProductionState | null>;
    merge: () => Promise<void>;
    retry: () => Promise<void>;
    regenerate: (shotId: string) => Promise<void>;
}> = Symbol("h3Production");
