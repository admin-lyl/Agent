export const agentLoopLimits = {
    maxRounds: 12, maxToolCalls: 32, maxRepeatedCalls: 3,
    maxContextBytes: 2 * 1024 * 1024, maxToolResultBytes: 512 * 1024, maxFinalCorrections: 2
};

export const agentActionLoopLimits = {maxRounds: 24, maxToolCalls: 64};
