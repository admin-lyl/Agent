import type {ResolvedModel} from '../modelStore';
import {safeRemoteUrl} from './outputs';
import {customImageDownload} from './customImage';

export function downloadImageOutput(value: string, customModel?: ResolvedModel) {
    const {url, headers} = customModel ? customImageDownload(customModel, value) : {url: safeRemoteUrl(value), headers: undefined};
    return fetch(url, {headers, redirect: 'error', signal: AbortSignal.timeout(120_000)});
}

export const downloadVideoOutput = (value: string) => fetch(safeRemoteUrl(value), {redirect: 'error', signal: AbortSignal.timeout(120_000)});
