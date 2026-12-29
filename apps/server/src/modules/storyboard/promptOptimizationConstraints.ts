// These checks cover mechanically verifiable constraints, not narrative meaning.
function numberValue(value: string): number {
    if (/^\d/.test(value)) return Number(value);
    const digits: Record<string, number> = {
        零: 0,
        〇: 0,
        一: 1,
        二: 2,
        两: 2,
        三: 3,
        四: 4,
        五: 5,
        六: 6,
        七: 7,
        八: 8,
        九: 9
    };
    let total = 0, digit = 0;
    for (const char of value) {
        if (char === '十' || char === '百') {
            total += (digit || 1) * (char === '十' ? 10 : 100);
            digit = 0;
        } else digit = digits[char] ?? 0;
    }
    return total + digit;
}

const exclusions = [
    {
        label: '无字幕',
        expression: /(?:无|不要|不加|不需要|不添加|没有|禁止|不出现)\s*(?:任何)?字幕|\bno subtitles?\b/gi
    },
    {
        label: '无旁白',
        expression: /(?:无|不要|不加|不需要|不添加|没有|禁止|不出现)\s*(?:任何)?旁白|\bno (?:narration|voice[ -]?over)\b/gi
    },
];

function facts(text: string) {
    const values = new Map<string, string>();
    const numbers = /([0-9]+(?:\.[0-9]+)?|[零〇一二两三四五六七八九十百]+)\s*(秒钟?|分钟|个?镜头|seconds?\b|minutes?\b|shots?\b)/gi;
    for (const match of text.matchAll(numbers)) {
        const unit = match[2].toLowerCase();
        const time = /秒|分|second|minute/.test(unit);
        const value = numberValue(match[1]) * (/分钟|minute/.test(unit) ? 60 : 1);
        values.set(`${time ? 'duration' : 'shots'}:${value}`, match[0]);
    }
    if (/单镜头|一镜到底|single[ -]shot|one[ -]shot/i.test(text)) values.set('shots:1', '单镜头');
    for (const match of text.matchAll(/\b(16\s*[:：]\s*9|9\s*[:：]\s*16|1\s*[:：]\s*1|4\s*[:：]\s*3|3\s*[:：]\s*4)\b/g)) values.set('ratio:' + match[0].replace(/\s/g, '').replace('：', ':'), match[0]);
    for (const {label, expression} of exclusions) if (text.match(expression)) values.set('exclusion:' + label, label);
    return values;
}

export function missingPromptConstraints(original: string, optimized: string): string[] {
    const outputFacts = facts(optimized);
    const missing = [...facts(original)].filter(([key]) => !outputFacts.has(key)).map(([, source]) => source);
    // Exact-match quoted screen text, not every quoted phrase in a story.
    const screenText = /(?:字幕|文案|画面文字|指定文字|文字内容)[^。！？\n“"「」]{0,12}[“"「]([^”"」\n]{1,200})[”"」]/g;
    for (const match of original.matchAll(screenText)) if (!optimized.includes(match[1])) missing.push(`指定文字“${match[1]}”`);
    return [...new Set(missing)].slice(0, 8);
}
