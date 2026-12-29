import type {InjectionKey} from 'vue';

export const agentLayoutContextKey: InjectionKey<{
    collapse: (id: string) => void;
    arrange: (id: string) => void
}> = Symbol('agent-layout');
