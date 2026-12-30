# Canvas Node Composer Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox syntax for tracking.

**Goal:** Implement the user-approved top node toolbar and minimal prompt composer.

**Architecture:** Reuse existing generation and persistence. Add top slots and detail dialogs to the shared shell, compact image references inside the composer, and add a focused selected-model endpoint for text prompt supplementation.

**Tech Stack:** Vue 3, TypeScript, Element Plus, Vue Flow, Bun, Express.

**Spec:** Approved requirements in this conversation, including retaining video frame review in the top toolbar.

## Global Constraints

- Preserve existing IDE changes, saved data, generation, history, and validation.
- Remove text/image conversion shortcuts; use connections.
- Unimplemented creative tools show “后续功能待添加”.

## Review Focus

- Reference order/removal stays correct; text inputs stay active while hidden.
- Current prompt/model/parameters reach the generation service.
- Text supplementation updates current node output using the selected model.
- Video frame review remains available in the top toolbar.
- Toolbars/composer remain inside viewport at narrow widths.

### Task 1: Shared shell

Files: nodeComposer.vue, nodeSkeleton.vue, composerContext.ts, index.vue under apps/web/src/pages/canvas.

- [x] Add independent top toolbar target/position and detail dialog.
- [x] Remove lower title/header/more section and use compact prompt styling.
- [x] Verify with web typecheck.

### Task 2: Node layouts

Files: nodes/textNode.vue, imageNode.vue, videoNode.vue, imageGenerationNode.vue, videoGenerationNode.vue and new shared creative/prompt components.

- [x] Move operations/details to toolbar/dialog; remove conversion shortcuts.
- [x] Add compact footer models/settings/send and deferred creative tools.
- [x] Keep video frame review accessible directly in toolbar.
- [x] Verify web typecheck and UI interactions.

### Task 3: References and text supplementation

Files: components/inputReferences.vue, nodes/textNode.vue, new prompt editor and text supplementation API.

- [x] Keep only image thumbnails in reference strip, with reorder/remove/preview.
- [x] Add @ insertion using stable references without breaking generation input.
- [x] Use selected text model to supplement prompt, preserving edited content on failure.
- [x] Verify with focused functional tests and existing optimization tests.

### Task 4: Verification

- [x] Run web/server typechecks, frontend build and relevant tests.
- [x] Exercise desktop/narrow composer, placeholder dialog, model selection, generation and frame review using isolated fixtures.
- [x] Review diff and record results.


## Verification record

- Web/server typechecks: passed.
- Frontend production build: passed; existing large-bundle warning remains.
- Full Bun suite: 620 passed, 0 failed, 4115 assertions across 80 files.
- Canvas composer browser regression: passed text supplementation with the selected model; actual image/video submission with current prompts and parameters; ordered image references and hidden text inputs; placeholder dialog; 1440/1024/768/390 viewport fit; existing image editor modes; full preview; result replacement surviving reload with history retained.
- Video frames browser regression: 13 scenarios passed, covering review, timestamp seeking, version isolation, persistence, mobile layout, and no generation requests.
- Prompt reference synchronization: reorder/remove handling runs while the node editor is closed and preserves prompt numbering during undo.
- User IDE changes in .idea/H3-Video.iml were preserved.
- No commit created.
