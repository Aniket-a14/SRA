import chalk from 'chalk';
import { logger } from '../../utils/logger.js';
import {
    confirm, day, days, del, done, field, get, inviteToken, oneOf, patch, post, print, put, route, sub, table, truncate
} from '../../lib/command-kit.js';

const projectRole = oneOf(['EDITOR', 'VIEWER']);

export const memberRows = (members = []) =>
    members.map((m) => [m.id, m.user?.name || '—', m.user?.email || '—', m.role]);

export function showInvite(options, result) {
    print(options, result, () => {
        logger.success('Invite created. Send this link; it works once:');
        logger.raw(result.inviteUrl);
    });
}

export function registerProjects(projects) {
    sub(projects, 'create <name>', 'Create a project', 'Could not create the project', async (options, name) => {
        const project = await post('/api/projects', { name, description: options.description, teamId: options.team });
        done(options, project, `Created project ${project.name} (${project.id})`);
    }, [['-d, --description <text>', 'what it is for'], ['--team <id>', 'create it in a team']]);

    sub(projects, 'show <id>', 'Show a project and its analyses', 'Could not read the project', async (options, id) => {
        const project = await get(route`/api/projects/${id}`);
        print(options, project, () => {
            logger.raw(chalk.bold(project.name));
            field('Id', project.id);
            field('Description', project.description);
            field('Team', project.team?.name);
            field('Your role', project.myRole);
            table(
                (project.analyses || []).map((a) => [a.id, `v${a.version}`, a.status, truncate(a.title || 'Untitled'), day(a.createdAt)]),
                ['ID', 'VER', 'STATUS', 'TITLE', 'CREATED'],
                'No analyses yet.'
            );
        });
    });

    sub(projects, 'rename <id> <name>', 'Rename a project', 'Could not rename the project', async (options, id, name) => {
        const body = { name, ...(options.description !== undefined ? { description: options.description } : {}) };
        done(options, await put(route`/api/projects/${id}`, body), `Renamed to ${name}.`);
    }, [['-d, --description <text>', 'also change the description']]);

    sub(projects, 'delete <id>', 'Delete a project (needs --admin login)', 'Could not delete the project', async (options, id) => {
        await confirm(`Delete project ${id} and everything in it?`, options);
        done(options, await del(route`/api/projects/${id}`), 'Project deleted.');
    }, [['-y, --yes', 'skip the confirmation']]);

    sub(projects, 'members <id>', 'List who can see a project', 'Could not list members', async (options, id) => {
        const data = await get(route`/api/projects/${id}/members`);
        print(options, data, () => {
            field('Owner', data.owner ? `${data.owner.name || ''} <${data.owner.email}>` : '—');
            table(memberRows(data.members), ['MEMBER ID', 'NAME', 'EMAIL', 'ROLE'], 'Not shared with anyone else.');
            if (data.pendingInvites?.length) {
                table(data.pendingInvites.map((i) => [i.id, i.email || 'anyone with the link', i.role, day(i.expiresAt)]), ['INVITE ID', 'FOR', 'ROLE', 'EXPIRES']);
            }
        });
    });

    sub(projects, 'invite <id>', 'Create an invite link (needs --admin login)', 'Could not create the invite', async (options, id) => {
        showInvite(options, await post(route`/api/projects/${id}/invites`, {
            role: projectRole(options.role), email: options.email, expiresInDays: days(options.expiresIn)
        }));
    }, [['--role <role>', 'EDITOR or VIEWER', 'EDITOR'], ['--email <email>', 'only this address may use it'], ['--expires-in <days>', '1 to 30 (default 7)']]);

    sub(projects, 'revoke-invite <id> <inviteId>', 'Cancel an invite (needs --admin login)', 'Could not cancel the invite', async (options, id, inviteId) => {
        done(options, await del(route`/api/projects/${id}/invites/${inviteId}`), 'Invite cancelled.');
    });

    sub(projects, 'accept <link>', 'Join a project from an invite link', 'Could not accept the invite', async (options, link) => {
        done(options, await post('/api/projects/invites/accept', { token: inviteToken(link) }), 'You have joined the project.');
    });

    sub(projects, 'role <id> <memberId> <role>', 'Change a member\'s role (needs --admin login)', 'Could not change the role', async (options, id, memberId, role) => {
        done(options, await patch(route`/api/projects/${id}/members/${memberId}`, { role: projectRole(role) }), 'Role changed.');
    });

    sub(projects, 'remove-member <id> <memberId>', 'Stop sharing with someone (needs --admin login)', 'Could not remove the member', async (options, id, memberId) => {
        await confirm('Remove this member from the project?', options);
        done(options, await del(route`/api/projects/${id}/members/${memberId}`), 'Member removed.');
    }, [['-y, --yes', 'skip the confirmation']]);
}
