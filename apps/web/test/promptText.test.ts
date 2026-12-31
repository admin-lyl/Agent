import {describe, expect, test} from 'bun:test';
import {
    parsePromptText,
    promptImageNumbers,
    removePromptImageReference,
    remapPromptImages,
    remapPromptReferences,
    serializePromptText,
    textReferenceTag,
    validatePromptImages,
} from '@h3-video/shared/promptText';

describe('prompt text', () => {
    test('parses and serializes every tag without changing the text', () => {
        const prompt = `主体【图片1】，背景【图片2】，参考${textReferenceTag('分镜脚本')}。\n第二行`;
        const segments = parsePromptText(prompt);
        expect(serializePromptText(segments)).toBe(prompt);
        expect(promptImageNumbers(prompt)).toEqual([1, 2]);
        expect(segments.filter(segment => segment.type === 'textReference')).toEqual([{type: 'textReference', name: '分镜脚本'}]);
    });
    test('plain text and empty input keep original content', () => {
        expect(parsePromptText('')).toEqual([]);
        expect(serializePromptText(parsePromptText('') )).toBe('');
        expect(serializePromptText(parsePromptText('只有正文'))).toBe('只有正文');
    });
    test('removing one image tag shifts later numbers and keeps other tags', () => {
        const prompt = '【图片1】和【图片2】以及【图片3】' + textReferenceTag('镜头');
        expect(removePromptImageReference(prompt, 2)).toBe('【图片1】和以及【图片2】' + textReferenceTag('镜头'));
        expect(removePromptImageReference(prompt, 1)).toBe('和【图片1】以及【图片2】' + textReferenceTag('镜头'));
        expect(removePromptImageReference(prompt, 5)).toBe(prompt);
        expect(removePromptImageReference('无引用', 1)).toBe('无引用');
    });
    test('remap marks removed references and validation rejects stale numbers', () => {
        expect(remapPromptImages('【图片1】与【图片2】', ['a', 'b'], ['b', 'a'])).toBe('【图片2】与【图片1】');
        const removed = remapPromptImages('【图片1】保持人物', ['a'], []);
        expect(removed).toBe('【图片引用已移除】保持人物');
        expect(() => validatePromptImages(removed, 0)).toThrow('已移除');
        expect(() => validatePromptImages('【图片0】', 1)).toThrow('不存在');
        expect(() => validatePromptImages('【图片2】', 1)).toThrow('不存在');
        expect(() => validatePromptImages('【图片1】', 1)).not.toThrow();
    });
    test('copy remap keeps internal references numbered and turns external ones into plain text', () => {
        const prompt = '【图片1】和【图片2】，参考' + textReferenceTag('镜头A') + '与' + textReferenceTag('外部文本');
        const previous = [{key: '["internal","image"]', name: '人物'}, {key: '["external","image"]', name: '外部图'}];
        const next = [{key: '["internal","image"]', name: '人物'}];
        const remapped = remapPromptReferences(prompt, previous, next, [{key: '["s","text"]', name: '镜头A'}, {key: '["o","text"]', name: '外部文本'}], [{key: '["cs","text"]', name: '镜头A'}]);
        expect(remapped).toBe('【图片1】和外部图，参考【文本：镜头A】与外部文本');
    });
});
