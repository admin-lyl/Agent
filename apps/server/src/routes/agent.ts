import type {Express, RequestHandler} from 'express';
import type {createAgentProjectManager} from '../modules/agent/agentProject';

export function installAgentRoutes(app: Express, manager: ReturnType<typeof createAgentProjectManager>, tracked: <P extends Record<string, string>>(handler: RequestHandler<P>) => RequestHandler<P>) {
    const route = (handler: (id: string, body: unknown) => unknown): RequestHandler<{
        id: string
    }> => tracked(async (req, res, next) => {
        try {
            res.json({code: 200, data: await handler(req.params.id, req.body), message: '成功'});
        } catch (error) {
            next(error);
        }
    });
    app.post('/api/agent-projects', route((_, body) => manager.create(body)));
    app.get('/api/projects/:id/agent', tracked((req, res, next) => {
        try {
            const canvasId = typeof req.query.canvasId === 'string' ? req.query.canvasId : undefined;
            const conversationId = typeof req.query.conversationId === 'string' ? req.query.conversationId : undefined;
            res.json({code: 200, data: manager.read(String(req.params.id), canvasId, conversationId), message: '成功'});
        } catch (error) {
            next(error);
        }
    }));
    app.get('/api/projects/:id/agent/conversations', route(id => manager.listConversations(id)));
    app.get('/api/projects/:id/agent/conversations/:conversationId', tracked((req, res, next) => {
        try {
            res.json({
                code: 200,
                data: manager.conversationHistory(String(req.params.id), String(req.params.conversationId)),
                message: '成功'
            });
        } catch (error) {
            next(error);
        }
    }));
    app.post('/api/projects/:id/agent/conversations', route((id, body) => manager.createConversation(id, body)));
    app.put('/api/projects/:id/agent/conversations/:conversationId', tracked(async (req, res, next) => {
        try {
            res.json({
                code: 200,
                data: manager.renameConversation(String(req.params.id), String(req.params.conversationId), req.body),
                message: '成功'
            });
        } catch (error) {
            next(error);
        }
    }));
    app.post('/api/projects/:id/agent/references/files', route((id, body) => manager.addFileReference(id, body)));
    app.post('/api/projects/:id/agent/references/nodes', route((id, body) => manager.addNodeReference(id, body)));
    app.post('/api/projects/:id/agent/references/moved', route((id, body) => manager.moveFileReferences(id, body)));
    app.post('/api/projects/:id/agent/references/missing', route((id, body) => manager.markFileReferencesMissing(id, body)));
    app.post('/api/projects/:id/agent/references/restore', route((id, body) => manager.restoreReferenceSnapshot(id, body)));
    app.post('/api/projects/:id/agent/references/preflight', route((id, body) => manager.referencePreflight(id, body)));
    app.post('/api/projects/:id/agent/production/preview', route((id, body) => manager.productionPreview(id, body)));
    app.post('/api/projects/:id/agent/review', route((id, body) => manager.reviewTarget(id, body)));
    app.post('/api/projects/:id/agent/references/:referenceId/refresh', tracked(async (req, res, next) => {
        try {
            res.json({
                code: 200,
                data: await manager.refreshFileReference(String(req.params.id), String(req.params.referenceId)),
                message: '成功'
            });
        } catch (error) {
            next(error);
        }
    }));
    app.post('/api/projects/:id/agent/initialize', route((id, body) => manager.initialize(id, body)));
    app.post('/api/projects/:id/agent/canvas-bindings', route((id, body) => manager.bindCanvasAssets(id, body)));
    app.post('/api/projects/:id/agent/proposals', route((id, body) => manager.applyProposal(id, body)));
    app.post('/api/projects/:id/agent/messages', route((id, body) => manager.send(id, body)));
    app.post('/api/projects/:id/agent/stop', route((id, body) => manager.stop(id, body)));
    app.post('/api/projects/:id/agent/resume', route((id, body) => manager.resume(id, body)));
    app.post('/api/projects/:id/agent/confirm', route((id, body) => manager.confirm(id, body)));
    app.post('/api/projects/:id/agent/repair', route(id => manager.repair(id)));
    app.put('/api/projects/:id/agent', route((id, body) => manager.update(id, body)));
    app.post('/api/projects/:id/agent/regenerate', route((id, body) => manager.regenerate(id, body)));
    app.post('/api/projects/:id/agent/batch/preview', route((id, body) => manager.previewBatch(id, body)));
    app.post('/api/projects/:id/agent/batch/regenerate', route((id, body) => manager.regenerateBatch(id, body)));
    app.post('/api/projects/:id/agent/retry-failed', route((id, body) => manager.retryFailed(id, body)));
    app.post('/api/projects/:id/agent/film', route((id, body) => manager.film(id, body)));
    app.post('/api/projects/:id/agent/remove', route((id, body) => manager.remove(id, body)));
}
