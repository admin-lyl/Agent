/// <reference path="./markdown.d.ts" />
import workflow from '../../../../../../skills/workflow/SKILL.md' with {type: 'text'};
import planning from '../../../../../../skills/workflow/references/planning.md' with {type: 'text'};
import continuity from '../../../../../../skills/workflow/references/continuity.md' with {type: 'text'};
import media from '../../../../../../skills/workflow/references/media.md' with {type: 'text'};
import {createAgentSkillCatalog} from './skills';

// Project-owned packages live in the repository's skills/ directory.
// Explicit imports bundle them into both server and desktop executables.
// Uploaded attachments and project directories never become executable skills.
export const builtinAgentSkills = createAgentSkillCatalog([{
    files: {
        'SKILL.md': workflow,
        'references/planning.md': planning,
        'references/continuity.md': continuity,
        'references/media.md': media,
    }
}]);
