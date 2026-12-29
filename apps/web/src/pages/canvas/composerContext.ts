import type {InjectionKey} from 'vue';

export type CanvasComposerContext = {
    projectId: string;
    composerTarget: string;
    extrasTarget: string;
    close: () => void;
};

export const canvasComposerKey: InjectionKey<CanvasComposerContext> = Symbol('h3CanvasComposer');
