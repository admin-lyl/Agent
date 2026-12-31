import {watch} from 'vue';
import {remapPromptImages} from '@h3-video/shared/promptImageReferences';
import {parsePromptText, serializePromptText} from '@h3-video/shared/promptText';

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

export type PromptTextReference = { key: string; name: string };

/** Keep text reference tags following the source node name; ambiguous duplicate names are left untouched. */
export function usePromptTextReferenceSync(references: () => PromptTextReference[], prompt: () => string, update: (value: string) => void) {
    return watch(() => ({references: references(), prompt: prompt()}), (next, previous) => {
        if (next.prompt !== previous.prompt) return;
        const renames = new Map<string, string>();
        const previousNames = new Map<string, number>();
        const nextNames = new Map<string, number>();
        for (const ref of previous.references) previousNames.set(ref.name, (previousNames.get(ref.name) || 0) + 1);
        for (const ref of next.references) nextNames.set(ref.name, (nextNames.get(ref.name) || 0) + 1);
        for (const ref of previous.references) {
            const updated = next.references.find(item => item.key === ref.key);
            if (!updated || updated.name === ref.name) continue;
            if (previousNames.get(ref.name) !== 1 || (nextNames.get(updated.name) || 0) > 1) continue;
            renames.set(ref.name, updated.name);
        }
        if (!renames.size) return;
        const remapped = serializePromptText(parsePromptText(next.prompt).map(segment =>
            segment.type === 'textReference' && renames.has(segment.name) ? {...segment, name: renames.get(segment.name)!} : segment));
        if (remapped !== next.prompt) update(remapped);
    });
}
