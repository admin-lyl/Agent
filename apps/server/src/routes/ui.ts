import type {Database} from "bun:sqlite";
import express from "express";
import type {ApplicationContext} from "../infrastructure/applicationContext";
import {installUiState} from "../infrastructure/uiState";
import {installCreationAttachments} from '../modules/assets/creationAttachments';

export function installUiRoutes(app: express.Express, database: Database, context: ApplicationContext) {
    const {creationAttachments} = context;
    installUiState(app, database);
    installCreationAttachments(app, creationAttachments);
    app.use(express.json({limit: "64mb"}));
}
