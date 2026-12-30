import {expect, test} from 'bun:test';
import {defaultAgentSettings, type AgentState} from '@h3-video/shared/agentProject';
import {taskInput} from '../src/modules/canvas/taskInputs';

function state(): AgentState {
  const settings = {...defaultAgentSettings(), useImages: false, image: 'project-image', video: 'project-video'};
  return {
    version: 1, projectId: 'project', canvasId: 'canvas', revision: 1, settings, references: [], messages: [],
    tasks: [], selections: {}, updatedAt: 1,
    artifacts: {
      title: 'test', script: '', characters: '', setting: '', style: '',
      assets: [{id: 'asset', kind: 'prop', title: 'asset', prompt: 'asset prompt', referenceIds: [], modelId: 'asset-model', locked: false}],
      shots: [{
        id: 'shot', title: 'shot', scene: 'scene', script: 'script', prompt: 'shared prompt',
        imagePrompt: 'image-node prompt', videoPrompt: 'video-node prompt', imageModelId: 'image-node-model', videoModelId: 'video-node-model',
        duration: 5, camera: '', narration: '', subtitle: '', referenceIds: [], assetIds: [], locked: false
      }],
      output: {width: 720, height: 1280, fps: 24}
    }
  } as AgentState;
}

test('Agent media task inputs use each node prompt and model override', () => {
  const project = state();
  const asset = taskInput(project, 'asset', 'asset');
  const image = taskInput(project, 'image', 'shot');
  const video = taskInput(project, 'video', 'shot');

  expect([asset.input.prompt, asset.modelId]).toEqual(['asset prompt', 'asset-model']);
  expect([image.input.prompt, image.modelId]).toEqual(['image-node prompt', 'image-node-model']);
  expect([video.input.prompt, video.modelId]).toEqual(['video-node prompt', 'video-node-model']);
  expect(image.signature).not.toBe(video.signature);
});

test('Agent media inputs inherit project prompt and model while node overrides are unset', () => {
  const project = state();
  delete project.artifacts.assets[0]!.modelId;
  delete project.artifacts.shots[0]!.imagePrompt;
  delete project.artifacts.shots[0]!.videoPrompt;
  delete project.artifacts.shots[0]!.imageModelId;
  delete project.artifacts.shots[0]!.videoModelId;

  const asset = taskInput(project, 'asset', 'asset');
  const image = taskInput(project, 'image', 'shot');
  const video = taskInput(project, 'video', 'shot');
  expect(asset.modelId).toBe('project-image');
  expect(image.modelId).toBe('project-image');
  expect(video.modelId).toBe('project-video');
  expect(image.input.prompt).toContain('shared prompt');
  expect(video.input.prompt).toContain('shared prompt');
});
