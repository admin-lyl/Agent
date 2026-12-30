import {watch} from 'vue';
import {remapPromptImages} from '@h3-video/shared/promptImageReferences';

/** Remap changed connections even when the node editor is closed.
 * A simultaneous prompt change belongs to a loaded/undone document and is already numbered.
 */
export function usePromptReferenceSync(keys: () => string[], prompt: () => string, update: (value: string) => void) {
    return watch(() => ({keys: keys(), prompt: prompt()}), (next, previous) => {
        if (next.prompt !== previous.prompt) return;
        const remapped = remapPromptImages(next.prompt, previous.keys, next.keys);
        if (remapped !== next.prompt) update(remapped);
    });
}
