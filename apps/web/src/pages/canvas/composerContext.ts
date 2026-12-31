import type {InjectionKey} from 'vue';

export type CanvasComposerContext = {
    projectId: string;
    composerTarget: string;
    toolbarTarget: string;
    close: () => void;
};

export const canvasComposerKey: InjectionKey<CanvasComposerContext> = Symbol('h3CanvasComposer');
