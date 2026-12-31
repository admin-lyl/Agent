import {expect, test} from 'bun:test';
import {suspectedProviderDuplicates} from '@h3-video/shared/modelProviderIdentity';

test('duplicate notices compare service URLs and preserve path case regardless of display names', () => {
    const provider = {id: 'one', name: 'Qwen', baseUrl: 'https://API.Example.test:443/Qwen/v1/'};
    const same = {id: 'two', name: 'My connection', baseUrl: 'https://api.example.test/Qwen/v1'};
    const differentPath = {id: 'three', name: 'Qwen', baseUrl: 'https://api.example.test/qwen/v1'};
    const others = [{id: 'four', baseUrl: 'http://api.example.test/Qwen/v1'}, {id: 'five', baseUrl: 'not a URL'}];
    expect(suspectedProviderDuplicates([provider, same, differentPath, ...others], provider)).toEqual([same]);
    expect(suspectedProviderDuplicates([provider, same], {
        id: '',
        baseUrl: '  https://api.example.test/Qwen/v1///  '
    })).toEqual([provider, same]);
    expect(suspectedProviderDuplicates(others, {id: '', baseUrl: ''})).toEqual([]);
    expect(suspectedProviderDuplicates(others, {id: '', baseUrl: 'not a URL'})).toEqual([]);
});
