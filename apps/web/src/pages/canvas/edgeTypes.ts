import {markRaw} from 'vue';
import type {EdgeTypesObject} from '@vue-flow/core';
import derivedEdge from './components/derivedEdge.vue';

export const edgeTypes = {
    derived: markRaw(derivedEdge),
} as unknown as EdgeTypesObject;
