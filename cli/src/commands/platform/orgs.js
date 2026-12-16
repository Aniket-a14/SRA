import chalk from 'chalk';
import { logger } from '../../utils/logger.js';
import { requireCliProvider, SUPPORTED_PROVIDER_LIST } from '../../lib/providers.js';
import {
    confirm, day, days, del, done, field, get, inviteToken, oneOf, patch, post, print, put, route, secret, sub, table, truncate
} from '../../lib/command-kit.js';
import { showInvite } from './projects.js';

const orgRole = oneOf(['ADMIN', 'STANDARDS_ARCHITECT', 'APPROVER', 'MEMBER', 'AUDITOR']);
const embeddingModes = ['lexical_only', 'zero_third_party_tei', 'org_byok_openai', 'org_byok_gemini', 'platform_hybrid'];
const YES = ['-y, --yes', 'skip the confirmation'];

const onOff = (value) => {
    if (!['on', 'off'].includes(value)) throw new Error('Use on or off.');
    return value === 'on';
};

/** Only the settings named on the command line, so nothing else is reset. */
export function policyChanges(options) {
    const changes = {};
    if (options.requireOrgKeys !== undefined) changes.requireOrgProviderKeys = onOff(options.requireOrgKeys);
    if (options.defaultFormat !== undefined) changes.defaultFormatId = options.defaultFormat;
    if (options.embeddings !== undefined) {
        if (!embeddingModes.includes(options.embeddings)) throw new Error(`Use one of: ${embeddingModes.join(', ')}.`);
        changes.embeddings = { mode: options.embeddings };
        if (options.teiUrl) changes.embeddings.privateTeiUrl = options.teiUrl;
    }
    return changes;
}

function registerMembership(orgs) {
    sub(orgs, 'list', 'List your organizations', 'Could not list organizations', async (options) => {
        const { organizations } = await get('/api/organizations');
        print(options, organizations, () => table(
            organizations.map((o) => [o.slug, truncate(o.name, 32), o.myRole, o.id]),
            ['SLUG', 'NAME', 'ROLE', 'ID'],
            'You are not in an organization.'
        ));
    }).alias('ls');

    sub(orgs, 'create <name>', 'Create an organization', 'Could not create the organization', async (options, name) => {
        const { organization } = await post('/api/organizations', { name, slug: options.slug });
        done(options, organization, `Created ${organization.name} (${organization.slug})`);
    }, [['--slug <slug>', 'address name, lowercase and dashes']]);

    sub(orgs, 'show <org>', 'Show members, teams and settings (<org> is a slug or id)', 'Could not read the organization', async (options, org) => {
        const { organization } = await get(route`/api/organizations/${org}`);
        print(options, organization, () => {
            logger.raw(chalk.bold(organization.name));
            field('Slug', organization.slug);
            field('Id', organization.id);
            field('Your role', organization.myRole);
            field('Org keys only', organization.policies?.requireOrgProviderKeys ? 'yes' : 'no');
            field('Embeddings', organization.policies?.embeddings?.mode);
            field('Default format', organization.policies?.defaultFormatId);
            table((organization.members || []).map((m) => [m.userId, m.user?.name || '—', m.user?.email || '—', m.role]), ['USER ID', 'NAME', 'EMAIL', 'ROLE'], 'No members.');
            table((organization.teams || []).map((t) => [t.id, truncate(t.name)]), ['TEAM ID', 'NAME'], 'No teams.');
            if (organization.invites?.length) {
                table(organization.invites.map((i) => [i.id, i.email || 'anyone with the link', i.role, day(i.expiresAt)]), ['INVITE ID', 'FOR', 'ROLE', 'EXPIRES']);
            }
        });
    });

    sub(orgs, 'policy <org>', 'Change organization rules (needs --admin login)', 'Could not change the policy', async (options, org) => {
        const policies = policyChanges(options);
        if (Object.keys(policies).length === 0) throw new Error('Nothing to change. See `sra orgs policy --help`.');
        done(options, await put(route`/api/organizations/${org}`, { policies }), 'Policy updated.');
    }, [
        ['--require-org-keys <on|off>', 'members must use the organization\'s provider keys'],
        ['--default-format <id>', 'format for new documents'],
        ['--embeddings <mode>', embeddingModes.join(' | ')],
        ['--tei-url <url>', 'private embedding server for zero_third_party_tei']
    ]);

    sub(orgs, 'invite <org>', 'Create an invite link (needs --admin login)', 'Could not create the invite', async (options, org) => {
        showInvite(options, await post(route`/api/organizations/${org}/invites`, {
            role: orgRole(options.role), email: options.email, expiresInDays: days(options.expiresIn)
        }));
    }, [['--role <role>', 'ADMIN, STANDARDS_ARCHITECT, APPROVER, MEMBER or AUDITOR', 'MEMBER'], ['--email <email>', 'only this address may use it; required for every role but MEMBER'], ['--expires-in <days>', '1 to 30 (default 7)']]);
    sub(orgs, 'revoke-invite <org> <inviteId>', 'Cancel an invite (needs --admin login)', 'Could not cancel the invite', async (options, org, inviteId) => {
        done(options, await del(route`/api/organizations/${org}/invites/${inviteId}`), 'Invite cancelled.');
    });
    sub(orgs, 'accept <link>', 'Join an organization from an invite link', 'Could not accept the invite', async (options, link) => {
        done(options, await post('/api/organizations/invites/accept', { token: inviteToken(link) }), 'You have joined the organization.');
    });
    sub(orgs, 'role <org> <userId> <role>', 'Change a member\'s role (needs --admin login)', 'Could not change the role', async (options, org, userId, role) => {
        done(options, await patch(route`/api/organizations/${org}/members/${userId}`, { role: orgRole(role) }), 'Role changed.');
    });
    sub(orgs, 'remove-member <org> <userId>', 'Remove a member (needs --admin login)', 'Could not remove the member', async (options, org, userId) => {
        await confirm('Remove this member from the organization?', options);
        done(options, await del(route`/api/organizations/${org}/members/${userId}`), 'Member removed.');
    }, [YES]);
    sub(orgs, 'transfer <org> <userId>', 'Hand ownership to a member (needs --admin login)', 'Could not transfer ownership', async (options, org, userId) => {
        await confirm('Transfer ownership? You will no longer be the owner.', options);
        done(options, await post(route`/api/organizations/${org}/transfer-ownership`, { userId }), 'Ownership transferred.');
    }, [YES]);
    sub(orgs, 'leave <org>', 'Leave an organization', 'Could not leave', async (options, org) => {
        await confirm('Leave this organization?', options);
        done(options, await post(route`/api/organizations/${org}/leave`, {}), 'You have left the organization.');
    }, [YES]);
    sub(orgs, 'delete <org>', 'Delete an organization (needs --admin login)', 'Could not delete the organization', async (options, org) => {
        await confirm(`Delete organization ${org}? This cannot be undone.`, options);
        done(options, await del(route`/api/organizations/${org}`), 'Organization deleted.');
    }, [YES]);
}

function registerContent(orgs) {
    sub(orgs, 'projects <org>', 'List organization projects', 'Could not list projects', async (options, org) => {
        const { projects } = await get(route`/api/organizations/${org}/projects`);
        print(options, projects, () => table(projects.map((p) => [p.id, truncate(p.name), p.team?.name || '—']), ['ID', 'NAME', 'TEAM'], 'No projects.'));
    });
    sub(orgs, 'create-project <org> <name>', 'Create a project in an organization', 'Could not create the project', async (options, org, name) => {
        const result = await post(route`/api/organizations/${org}/projects`, { name, description: options.description, teamId: options.team });
        const project = result.project || result;
        done(options, project, `Created project ${project.name} (${project.id})`);
    }, [['-d, --description <text>', 'what it is for'], ['--team <id>', 'give it to a team']]);
    sub(orgs, 'documents <org>', 'List organization documents', 'Could not list documents', async (options, org) => {
        const { documents } = await get(route`/api/organizations/${org}/documents`, { params: { limit: options.limit, category: options.category } });
        print(options, documents, () => table(
            documents.map((d) => [d.id, `v${d.version}`, d.documentCategory || '—', d.baseline?.state || d.status, truncate(d.title || 'Untitled')]),
            ['ID', 'VER', 'TYPE', 'STATE', 'TITLE'],
            'No documents.'
        ));
    }, [['-l, --limit <n>', 'how many'], ['-c, --category <cat>', 'URS, FRS, DS, ...']]);
    sub(orgs, 'audit <org>', 'Show the audit log', 'Could not read the audit log', async (options, org) => {
        const { logs } = await get(route`/api/organizations/${org}/audit-logs`, { params: { limit: options.limit, action: options.action } });
        print(options, logs, () => table(
            logs.map((l) => [new Date(l.createdAt).toISOString().slice(0, 19).replace('T', ' '), l.action, l.user?.email || l.userId || '—', l.status]),
            ['WHEN (UTC)', 'ACTION', 'WHO', 'RESULT'],
            'No events.'
        ));
    }, [['-l, --limit <n>', 'how many'], ['--action <name>', 'only this action']]);

    sub(orgs, 'create-team <org> <name>', 'Create a team in an organization', 'Could not create the team', async (options, org, name) => {
        const result = await post(route`/api/organizations/${org}/teams`, { name, description: options.description });
        const team = result.team || result;
        done(options, team, `Created team ${team.name} (${team.id})`);
    }, [['-d, --description <text>', 'what it is for']]);
    sub(orgs, 'attach-team <org> <teamId>', 'Bring an existing team into the organization (needs --admin login)', 'Could not attach the team', async (options, org, teamId) => {
        done(options, await post(route`/api/organizations/${org}/teams/attach`, { teamId }), 'Team attached.');
    });
    sub(orgs, 'detach-team <org> <teamId>', 'Release a team from the organization (needs --admin login)', 'Could not detach the team', async (options, org, teamId) => {
        await confirm('Detach this team from the organization?', options);
        done(options, await del(route`/api/organizations/${org}/teams/${teamId}`), 'Team detached.');
    }, [YES]);

    sub(orgs, 'keys <org>', 'List organization provider keys (needs --admin login)', 'Could not list keys', async (options, org) => {
        const { keys } = await get(route`/api/organizations/${org}/keys`);
        print(options, keys, () => table(keys.map((k) => [k.provider, k.maskedKey, k.isActive ? 'yes' : 'no', k.label || '—']), ['PROVIDER', 'KEY', 'ACTIVE', 'LABEL'], 'No organization keys.'));
    });
    sub(orgs, 'set-key <org> <provider>', 'Store an organization provider key, read from a prompt or stdin (needs --admin login)', 'Could not save the key', async (options, org, provider) => {
        const apiKey = await secret(`${requireCliProvider(provider)} API key:`);
        done(options, await put(route`/api/organizations/${org}/keys`, { provider: requireCliProvider(provider), apiKey, label: options.label }), `${requireCliProvider(provider)} key saved.`);
    }, [['--label <text>', `name for the key. Providers: ${SUPPORTED_PROVIDER_LIST}`]]);
    sub(orgs, 'remove-key <org> <provider>', 'Delete an organization provider key (needs --admin login)', 'Could not remove the key', async (options, org, provider) => {
        await confirm(`Remove the organization's ${requireCliProvider(provider)} key?`, options);
        done(options, await del(route`/api/organizations/${org}/keys/${requireCliProvider(provider)}`), 'Key removed.');
    }, [YES]);
}

export function registerOrgs(program) {
    const orgs = program.command('orgs').description('Organizations: members, rules, documents, keys and audit log');
    registerMembership(orgs);
    registerContent(orgs);
}
