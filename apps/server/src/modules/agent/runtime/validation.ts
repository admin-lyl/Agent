import type {z} from 'zod';
import type {AgentValidationIssue} from '@h3-video/shared/agentProject';

type Schema = Record<string, any>;

/** Diagnostics contain schema names/constraints, never submitted values or record keys. */
export function toolValidationIssues(error: z.ZodError, parameters: Schema): AgentValidationIssue[] {
    return error.issues.slice(0, 12).map(issue => {
        let schema = parameters;
        const path: string[] = [];
        for (const part of issue.path) {
            if (typeof part === 'number' && schema?.type === 'array') {
                path.push(String(part));
                schema = schema.items;
            } else if (typeof part === 'string' && schema?.properties && Object.hasOwn(schema.properties, part)) {
                path.push(part);
                schema = schema.properties[part];
            } else {
                path.push('*');
                schema = typeof schema?.additionalProperties === 'object' ? schema.additionalProperties : {};
            }
        }
        let message: string;
        if (issue.code === 'unrecognized_keys') message = '含未定义字段，请仅使用工具协议中列出的字段';
        else if (issue.code === 'invalid_type') message = '类型错误，需要 ' + issue.expected;
        else if (issue.code === 'invalid_value') message = '允许值 ' + issue.values.slice(0, 10).map(value => JSON.stringify(value)).join('、');
        else if (issue.code === 'too_big' || issue.code === 'too_small') {
            const unit = issue.origin === 'string' ? '字符数' : issue.origin === 'array' ? '项数' : '数值';
            const limit = issue.code === 'too_big' ? issue.maximum : issue.minimum;
            message = unit + (issue.code === 'too_big' ? (issue.inclusive ? '不得超过' : '必须小于') : (issue.inclusive ? '不得少于' : '必须大于')) + String(limit);
        } else if (issue.code === 'not_multiple_of') message = '必须为 ' + String(issue.divisor) + ' 的整数倍';
        else if (issue.code === 'invalid_format') message = schema?.description || (schema?.pattern ? '格式须匹配 ' + schema.pattern : '格式不符合工具协议');
        else message = '不符合工具协议约束：' + issue.code;
        return {path: path.join('.') || '根对象', code: issue.code, message: String(message).slice(0, 300)};
    });
}

export function validationSummary(issues: AgentValidationIssue[]) {
    return issues.map(issue => issue.path + '：' + issue.message).join('；');
}
