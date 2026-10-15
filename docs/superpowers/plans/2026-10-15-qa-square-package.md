# QA Square Package Frontend Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the iWiki test site's QA Square presentation with the frontend supplied in `iWiki_frontend_backend_merge_20261009_complete.zip` while retaining iWiki's real authenticated API and answer publishing.

**Architecture:** Keep `/qa`, `api.getQaQuestions`, and the current backend data contract. Recompose `QaView.vue` around the supplied package's question-first search panel, four-column directory, curated-guide and scene sections, result/sidebar layout, and restrained paper styling. No backend, database, production deployment, or static demo-data import is in scope.

**Tech Stack:** Vue 3 `<script setup lang="ts">`, Vue Router, existing iWiki API client, scoped CSS, Node test runner with `tsx`, Vite.

**Spec:** User request in this conversation; source reference `iWiki_frontend_backend_merge_20261009_complete.zip`, especially `prototype/qa-page.js`, `prototype/qa.css`, and `docs/QA_SQUARE_INTEGRATION.md`.

## Global Constraints

- Deploy only to `https://test.iwiki.ssemarket.cn`; do not change production.
- Preserve the authenticated iWiki API, real question/answer data, shareable query filters, answer publishing, and native source links.
- Do not import package demo data into SQLite or add a parallel backend.
- Keep the change limited to QA frontend tests, `QaView.vue`, and this plan.
- Use existing iWiki design tokens and introduce no dependency.

## Review Focus

- The unfiltered route must present the package's search-first home instead of a long flat result feed.
- Theme, group, scene, status, search, and pagination controls must retain shareable URL state.
- A result must still expose its real source link and existing replies, and allow posting an answer.
- Empty, loading, and API-error states must remain usable in the new layout.
- The four-theme and result/sidebar layouts must collapse cleanly on tablet and mobile widths.

---

### Task 1: Port the package QA composition into the live Vue view

**Files:**
- Modify: `apps/iwiki-web/src/views/QaView.test.ts`
- Modify: `apps/iwiki-web/src/views/QaView.vue`

**Interfaces:**
- Consumes: `api.getQaQuestions`, `QaQuestion`, `QaDirectory`, `QaGuide`, and existing `/qa` query parameters.
- Produces: package-style QA home/results UI while keeping the same route and API behavior.

- [ ] **Step 1: Add a failing rendering test**

Add assertions that the initial page contains `.qa-ask`, four `.qa-domain`, four `.qa-scene`, and that a filtered route contains `.qa-results-layout` with a `.qa-filter` while preserving the native source link and replies.

- [ ] **Step 2: Run the focused test and verify RED**

Run: `node --import tsx --test apps/iwiki-web/src/views/QaView.test.ts`

Expected: FAIL because the package-specific home and result structures do not exist.

- [ ] **Step 3: Implement the package layout in `QaView.vue`**

Add derived home/result state and package-style template sections. Keep all existing API calls, query updates, reply flow, loading/error handling, and router links. Translate the supplied CSS into scoped styles backed by `--iwiki-*` tokens.

- [ ] **Step 4: Run focused tests and the web build**

Run: `node --import tsx --test apps/iwiki-web/src/views/QaView.test.ts`

Expected: 4 tests pass.

Run: `npm run build:web`

Expected: exit 0 with Vite output in `apps/iwiki-web/dist`.

- [ ] **Step 5: Commit the isolated branch**

Commit: `feat(web): replace QA square frontend from handoff package`

### Task 2: Publish and verify the test site

**Files:**
- No production source changes.
- Deployment target: `/root/SSE_Market/iWiki-test/web` through `/root/SSE_Market/iWiki/iwiki.py test -b feat/qa-square-package-20261015`.

**Interfaces:**
- Consumes: committed feature branch and the existing iWiki test deployment pipeline.
- Produces: a new test-only release served at `https://test.iwiki.ssemarket.cn/qa`.

- [ ] **Step 1: Deploy the branch to the test environment**

Run: `python3 /root/SSE_Market/iWiki/iwiki.py test -b feat/qa-square-package-20261015`

Expected: build and health checks succeed; production release marker is unchanged.

- [ ] **Step 2: Verify the deployed artifact and endpoints**

Check the test release marker, `https://test.iwiki.ssemarket.cn/`, `/qa`, `/iwiki-api/health`, and the built QA asset for the package-specific UI markers.

Expected: HTTP 200, test release points to this branch commit, QA asset contains the new frontend markers, and production marker matches its pre-deploy value.
