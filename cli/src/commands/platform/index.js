import { registerAccount } from './account.js';
import { registerAnalysis } from './analysis.js';
import { registerMisc, registerProviderKeys } from './misc.js';
import { registerOrgs } from './orgs.js';
import { registerProjects } from './projects.js';
import { registerSuites } from './suites.js';
import { registerTeams } from './teams.js';

/**
 * Everything the platform offers beyond the spec-to-code loop. `projects` and `providers`
 * already list on their own, so their subcommands hang off those commands.
 */
export function registerPlatformCommands(program, { projects, providers }) {
    registerAccount(program);
    registerProjects(projects);
    registerAnalysis(program);
    registerTeams(program);
    registerOrgs(program);
    registerSuites(program);
    registerProviderKeys(providers);
    registerMisc(program);
}
