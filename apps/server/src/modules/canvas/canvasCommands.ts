import {randomUUID} from 'node:crypto';
import {z} from 'zod';

export const canvasCommandId = z.string().uuid();
export const canvasWriteSchema = z.object({commandId: canvasCommandId.optional(), expectedDocumentRevision: z.number().int().nonnegative().optional()});
export type CanvasWriteCommand = z.infer<typeof canvasWriteSchema> & {commandId: string};
export function newCanvasCommandId() { return randomUUID(); }
export function resolveCanvasWriteCommand(raw: unknown, fallbackRevision?: number): CanvasWriteCommand {
    const value = canvasWriteSchema.parse(raw || {});
    return {commandId: value.commandId || newCanvasCommandId(), expectedDocumentRevision: value.expectedDocumentRevision ?? fallbackRevision};
}
