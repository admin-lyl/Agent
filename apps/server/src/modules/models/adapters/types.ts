import type {ComfyFile} from '../h3Client';
import type {ResolvedModel} from '../modelStore';
import type {MediaJobInput} from '../modelMedia';
import type {ImageRequestInfo} from '@h3-video/shared/imageResults';
import type {GenerationFailureDetails} from '@h3-video/shared/generationTasks';

/** Process-local authority. Never reconstructed from persisted job data or HTTP input. */
export type BeforeMediaDispatch = () => void;
export type MediaAdapterContext = {
    model: ResolvedModel;
    input: MediaJobInput;
    effectiveInput: MediaJobInput;
    jobId: string;
    readReference: (reference: {url: string; name?: string}) => Promise<{content: Buffer; name: string}>;
    inspectedFirstFrame?: Buffer;
    inspectedLastFrame?: Buffer;
};
export type PreparedImageSubmission = {
    kind: 'image';
    imageRequest: ImageRequestInfo;
    countFromSavedAssets?: boolean;
    execute: (beforeDispatch: BeforeMediaDispatch) => Promise<Record<string, any>>;
};
export type PreparedRemoteSubmission = {
    kind: 'remote';
    execute: (beforeDispatch: BeforeMediaDispatch) => Promise<{
        status: 'queued' | 'running';
        remoteJobId: string;
    }>;
};
export type PreparedMediaSubmission = PreparedImageSubmission | PreparedRemoteSubmission;
export type MediaPollResult = {
    status: 'queued' | 'running' | 'checking' | 'failed' | 'complete';
    error?: string;
    errorCode?: string;
    failureDetails?: GenerationFailureDetails;
    files?: ComfyFile[];
    videoUrl?: string;
    remoteComplete?: boolean;
};
export type MediaAdapter = {
    prepare: (context: MediaAdapterContext) => Promise<PreparedMediaSubmission>;
    poll?: (model: ResolvedModel, remoteJobId: string) => Promise<MediaPollResult>;
    cancel?: (model: ResolvedModel, remoteJobId: string) => Promise<{cancelled: boolean}>;
};
