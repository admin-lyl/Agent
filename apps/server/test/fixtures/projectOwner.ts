import {createProjectOwnership} from '../../src/infrastructure/projectOwnership';
import {join} from 'node:path';

const owner = createProjectOwnership(join(process.argv[2]!, '..', 'child-data'));
try {
    owner.claim(process.argv[2]!);
    console.log('locked');
    setInterval(() => {
    }, 1000);
} catch (error) {
    console.error((error as { errorCode?: string }).errorCode);
    owner.close();
    process.exit(2);
}
