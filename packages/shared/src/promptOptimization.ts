export const optimizationPurposes = ['general', 'advertising', 'product', 'story', 'documentary'] as const;
export const optimizationSubjects = ['other', 'person', 'product', 'landscape', 'architecture', 'food'] as const;
export const optimizationStyles = ['preserve', 'realistic', 'anime', 'illustration', '3d'] as const;
export const optimizationIntensities = ['light', 'balanced', 'creative'] as const;
export type OptimizationPurpose = typeof optimizationPurposes[number];
export type OptimizationSubject = typeof optimizationSubjects[number];
export type OptimizationStyle = typeof optimizationStyles[number];
export type OptimizationIntensity = typeof optimizationIntensities[number];

export const purposeLabels: Record<OptimizationPurpose, string> = {
    general: '通用创作',
    advertising: '广告营销',
    product: '商品展示',
    story: '故事叙事',
    documentary: '纪实记录'
};
export const subjectLabels: Record<OptimizationSubject, string> = {
    other: '其他主体',
    person: '人物',
    product: '商品',
    landscape: '风景',
    architecture: '建筑',
    food: '美食'
};
export const styleLabels: Record<OptimizationStyle, string> = {
    preserve: '沿用原文',
    realistic: '写实',
    anime: '动漫',
    illustration: '插画',
    '3d': '三维'
};
export const intensityLabels: Record<OptimizationIntensity, string> = {
    light: '轻度润色',
    balanced: '适度补充',
    creative: '创意扩展'
};
export const intensityDescriptions: Record<OptimizationIntensity, string> = {
    light: '理顺表达、消除歧义，基本不添加新内容。',
    balanced: '补齐影响画面或动作表达的细节，完整脚本以整理为主。',
    creative: '在原意范围内探索更鲜明的表现，保留明确约束。',
};

export type OptimizationOptions = {
    purpose: 'auto' | OptimizationPurpose;
    // An empty list means automatic detection; mixed subjects can be selected together.
    subjects: OptimizationSubject[];
    style: 'auto' | OptimizationStyle;
    intensity: OptimizationIntensity;
};
export const defaultOptimizationOptions = (): OptimizationOptions => ({
    purpose: 'auto',
    subjects: [],
    style: 'auto',
    intensity: 'balanced'
});

export function normalizeOptimizationOptions(value?: Partial<OptimizationOptions>): OptimizationOptions {
    const defaults = defaultOptimizationOptions();
    return {
        purpose: value?.purpose && (value.purpose === 'auto' || optimizationPurposes.includes(value.purpose)) ? value.purpose : defaults.purpose,
        subjects: Array.isArray(value?.subjects) ? [...new Set(value.subjects.filter(item => optimizationSubjects.includes(item)))].slice(0, 3) : [],
        style: value?.style && (value.style === 'auto' || optimizationStyles.includes(value.style)) ? value.style : defaults.style,
        intensity: value?.intensity && optimizationIntensities.includes(value.intensity) ? value.intensity : defaults.intensity,
    };
}

export type OptimizationProfile = {
    purpose: OptimizationPurpose;
    subjects: OptimizationSubject[];
    style: OptimizationStyle
};
export type OptimizationMetadata = {
    profile: OptimizationProfile;
    source: 'auto' | 'manual' | 'mixed';
    summary: string[];
    constraints: string[];
    templates: { id: string; version: number }[];
};
export type OptimizedDescription = {
    prompt: string;
    modelId: string;
    modelName: string;
    optimization: OptimizationMetadata
};
