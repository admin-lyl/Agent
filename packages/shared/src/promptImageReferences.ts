/** Keep displayed image numbers attached to the original ordered references. */
export function remapPromptImages(prompt: string, previous: string[], next: string[]) {
    return prompt.replace(/【图片(\d+)】/g, (tag, number) => {
        const key = previous[Number(number) - 1];
        if (key === undefined) return tag;
        const index = next.indexOf(key);
        return index < 0 ? '【图片引用已移除】' : '【图片' + (index + 1) + '】';
    });
}
export function validatePromptImages(prompt: string, count: number) {
    if (prompt.includes('【图片引用已移除】')) throw new Error('提示词引用的图片已移除，请重新选择引用或删除对应标记');
    for (const match of prompt.matchAll(/【图片(\d+)】/g)) {
        const index = Number(match[1]);
        if (index < 1 || index > count) throw new Error('提示词引用的图片不存在，请重新选择引用');
    }
}
