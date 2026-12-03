// Sprints service: wraps createSprints (sprint.js) and wires the runner
// registry so sprint steps execute through dsh / gh / fleet / ollama.
import { createSprints, STAGE_TEMPLATES, STAGE_ROLE, STAGE_INSTRUCTIONS, ROLES } from '../sprint.js';
import {
  createRunnerRegistry,
  createDshRunner,
  createOllamaRunner,
  createFleetRunner,
  createGhRunner,
  createPreviewGuard,
} from '../runners.js';
import * as tasksStore from '../tasks-db.js';
import * as sprintsStore from '../sprints-db.js';
import { config } from '../config/env.js';

export class SprintsService {
  constructor(store, fleet) {
    this.store = store;
    this.fleet = fleet;

    // Runner registry: dsh (harness) -> gh (GitHub CLI) -> fleet -> ollama.
    this.registry = createRunnerRegistry();
    this.registry.register(createDshRunner({ workdir: config.DSH_WORKDIR || undefined }));
    this.registry.register(createGhRunner({
      resolveToken: (owner, repo) => {
        const gh = globalThis.__computeraGithub;
        return gh ? gh.getTokenForRepo(owner, repo) : (config.GITHUB_TOKEN || '');
      },
    }));
    this.registry.register(createFleetRunner({ dispatch: (id) => fleet.dispatch(id) }));
    this.registry.register(createOllamaRunner({ url: config.OLLAMA_URL }));

    const preferred = String(config.SPRINT_RUNNER || 'auto').toLowerCase();
    const order = ['dsh', 'gh', 'fleet', 'ollama'];

    // The sprint engine needs both task and sprint persistence functions.
    const mergedStore = { ...tasksStore, ...sprintsStore, ...store };

    this._sprints = createSprints({
      store: mergedStore,
      runStep: (step, sprint, ctx) => this._runStep(step, sprint, ctx, preferred, order),
      maxParallel: 1,
    });
  }

  getSprints() {
    return this._sprints;
  }

  getRegistry() {
    return this.registry;
  }

  async _runStep(step, sprint, ctx, preferred, order) {
    const runner = this.registry.resolve(preferred, order);
    if (!runner) return { ok: false, error: 'no runner available' };
    const onEvent = (event) => {
      try { this.store.addSprintFeed?.(sprint.id, event.kind || 'system', event.message || '', { detail: event.detail || '', runner: runner.name }); } catch { /* best effort */ }
    };
    return runner.run({
      step,
      sprint,
      prompt: step.prompt,
      onEvent,
      signal: ctx?.signal,
    });
  }
}

export { STAGE_TEMPLATES, STAGE_ROLE, STAGE_INSTRUCTIONS, ROLES };