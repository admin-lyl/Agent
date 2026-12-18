import { imageCreationFixture } from './imageCreation';

export async function attachmentFixture(directory: string, webDirectory?: string) {
  const fixture = await imageCreationFixture(directory, webDirectory);
  for (const [id, key, adapterType] of [
    ['vision', 'gpt-4o', 'openai-chat'], ['claude-vision', 'claude-sonnet-4-5', 'anthropic-messages'],
  ]) fixture.store.addModel('fixture-provider', { displayName: id, modelKey: key, enabled: true, routes: [{ taskType: 'text', adapterType, enabled: true, params: {} }] }, id);
  fixture.store.saveDefaults({ text: 'vision', image: 'gpt-image', video: '', textMode: 'model' });
  return fixture;
}
