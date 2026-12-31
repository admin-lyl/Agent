/** Single parser/serializer for prompt text shared by editor, preview and server submission. */
export const REMOVED_IMAGE_TAG = '【图片引用已移除】';
const IMAGE_TAG_SOURCE = '【图片(\\d+)】';
const TEXT_TAG_SOURCE = '【文本：([^】]+)】';
const PROMPT_TOKEN = new RegExp(`${IMAGE_TAG_SOURCE}|${TEXT_TAG_SOURCE}|${REMOVED_IMAGE_TAG}`, 'g');

export type PromptSegment =
    | { type: 'text'; text: string }
    | { type: 'image'; index: number }
    | { type: 'textReference'; name: string }
    | { type: 'removed' };

export function parsePromptText(prompt: string): PromptSegment[] {
    const segments: PromptSegment[] = [];
    let cursor = 0;
    for (const match of prompt.matchAll(PROMPT_TOKEN)) {
        if (match.index > cursor) segments.push({type: 'text', text: prompt.slice(cursor, match.index)});
        if (match[1] !== undefined) segments.push({type: 'image', index: Number(match[1])});
        else if (match[2] !== undefined) segments.push({type: 'textReference', name: match[2]});
        else segments.push({type: 'removed'});
        cursor = match.index + match[0].length;
    }
    if (cursor < prompt.length) segments.push({type: 'text', text: prompt.slice(cursor)});
    return segments;
}

export function serializePromptText(segments: PromptSegment[]): string {
    return segments.map(segment => {
        if (segment.type === 'text') return segment.text;
        if (segment.type === 'image') return imageReferenceTag(segment.index);
        if (segment.type === 'textReference') return textReferenceTag(segment.name);
        return REMOVED_IMAGE_TAG;
    }).join('');
}

export function imageReferenceTag(index: number) {
    return '【图片' + index + '】';
}

export function textReferenceTag(name: string) {
    return '【文本：' + name + '】';
}

export function hasPromptImageReferences(prompt: string) {
    return parsePromptText(prompt).some(segment => segment.type === 'image' || segment.type === 'removed');
}

export function promptImageNumbers(prompt: string) {
    return parsePromptText(prompt).flatMap(segment => segment.type === 'image' ? [segment.index] : []);
}

/** Keep displayed image numbers attached to the original ordered references. */
export function remapPromptImages(prompt: string, previous: string[], next: string[]) {
    return serializePromptText(parsePromptText(prompt).map(segment => {
        if (segment.type !== 'image') return segment;
        const key = previous[segment.index - 1];
        if (key === undefined) return segment;
        const index = next.indexOf(key);
        return index < 0 ? {type: 'removed' as const} : {type: 'image' as const, index: index + 1};
    }));
}

/** Delete one image reference tag and shift later numbers down; other text is preserved. */
export function removePromptImageReference(prompt: string, removedIndex: number) {
    const segments: PromptSegment[] = [];
    for (const segment of parsePromptText(prompt)) {
        if (segment.type !== 'image') {
            segments.push(segment);
            continue;
        }
        if (segment.index === removedIndex) continue;
        segments.push(segment.index > removedIndex ? {type: 'image', index: segment.index - 1} : segment);
    }
    return serializePromptText(segments);
}

export function validatePromptImages(prompt: string, count: number) {
    for (const segment of parsePromptText(prompt)) {
        if (segment.type === 'removed') throw new Error('提示词引用的图片已移除，请重新选择引用或删除对应标记');
        if (segment.type === 'image' && (segment.index < 1 || segment.index > count)) throw new Error('提示词引用的图片不存在，请重新选择引用');
    }
}

export type PromptReferenceIdentity = { key: string; name: string };

/** Remap references for a copied node: kept references keep tags; dropped external ones become plain text. */
export function remapPromptReferences(prompt: string, previousImages: PromptReferenceIdentity[], nextImages: PromptReferenceIdentity[], previousTexts: PromptReferenceIdentity[] = [], nextTexts: PromptReferenceIdentity[] = []) {
    const previousNames = new Map<string, number>();
    for (const item of previousTexts) previousNames.set(item.name, (previousNames.get(item.name) || 0) + 1);
    const nextTextNames = new Set(nextTexts.map(item => item.name));
    return serializePromptText(parsePromptText(prompt).map(segment => {
        if (segment.type === 'image') {
            const previous = previousImages[segment.index - 1];
            if (!previous) return segment;
            const index = nextImages.findIndex(item => item.key === previous.key);
            return index < 0 ? {type: 'text' as const, text: previous.name} : {type: 'image' as const, index: index + 1};
        }
        if (segment.type === 'textReference' && previousNames.get(segment.name) === 1 && !nextTextNames.has(segment.name)) {
            return {type: 'text' as const, text: segment.name};
        }
        return segment;
    }));
}
