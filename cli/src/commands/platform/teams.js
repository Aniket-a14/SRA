import chalk from 'chalk';
import { logger } from '../../utils/logger.js';
import {
    confirm, day, days, del, done, field, get, inviteToken, oneOf, patch, post, print, put, route, sub, table, truncate
} from '../../lib/command-kit.js';
import { memberRows, showInvite } from './projects.js';

const teamRole = oneOf(['ADMIN', 'EDITOR', 'VIEWER']);
const YES = ['-y, --yes', 'skip the confirmation'];

export function registerTeams(program) {
    const teams = program.command('teams').description('Shared team workspaces');

    sub(teams, 'list', 'List your teams', 'Could not list teams', async (options) => {
        const items = await get('/api/teams');
        print(options, items, () => table(
            items.map((t) => [t.id, truncate(t.name, 32), t.myRole, t._count?.members ?? '—', t._count?.projects ?? '—']),
            ['ID', 'NAME', 'ROLE', 'MEMBERS', 'PROJECTS'],
            'You are not in a team.'
        ));
    }).alias('ls');

    sub(teams, 'create <name>', 'Create a team', 'Could not create the team', async (options, name) => {
        const team = await post('/api/teams', { name, description: options.description });
        done(options, team, `Created team ${team.name} (${team.id})`);
    }, [['-d, --description <text>', 'what it is for']]);

    sub(teams, 'show <id>', 'Show members and projects', 'Could not read the team', async (options, id) => {
        const team = await get(route`/api/teams/${id}`);
        print(options, team, () => {
            logger.raw(chalk.bold(team.name));
            field('Id', team.id);
            field('Your role', team.myRole);
            table(memberRows(team.members), ['MEMBER ID', 'NAME', 'EMAIL', 'ROLE'], 'No members.');
            table((team.projects || []).map((p) => [p.id, truncate(p.name)]), ['PROJECT ID', 'NAME'], 'No projects.');
            if (team.pendingInvites?.length) {
                table(team.pendingInvites.map((i) => [i.id, i.email || 'anyone with the link', i.role, day(i.expiresAt)]), ['INVITE ID', 'FOR', 'ROLE', 'EXPIRES']);
            }
        });
    });

    sub(teams, 'rename <id> <name>', 'Rename a team', 'Could not rename the team', async (options, id, name) => {
        done(options, await put(route`/api/teams/${id}`, { name }), `Renamed to ${name}.`);
    });
    sub(teams, 'delete <id>', 'Delete a team (needs --admin login)', 'Could not delete the team', async (options, id) => {
        await confirm(`Delete team ${id}? Its projects go back to their owners.`, options);
        done(options, await del(route`/api/teams/${id}`), 'Team deleted.');
    }, [YES]);
    sub(teams, 'leave <id>', 'Leave a team', 'Could not leave the team', async (options, id) => {
        await confirm('Leave this team?', options);
        done(options, await post(route`/api/teams/${id}/leave`, {}), 'You have left the team.');
    }, [YES]);

    sub(teams, 'invite <id>', 'Create an invite link (needs --admin login)', 'Could not create the invite', async (options, id) => {
        showInvite(options, await post(route`/api/teams/${id}/invites`, {
            role: teamRole(options.role), email: options.email, expiresInDays: days(options.expiresIn)
        }));
    }, [['--role <role>', 'ADMIN, EDITOR or VIEWER', 'EDITOR'], ['--email <email>', 'only this address may use it'], ['--expires-in <days>', '1 to 30 (default 7)']]);
    sub(teams, 'revoke-invite <id> <inviteId>', 'Cancel an invite (needs --admin login)', 'Could not cancel the invite', async (options, id, inviteId) => {
        done(options, await del(route`/api/teams/${id}/invites/${inviteId}`), 'Invite cancelled.');
    });
    sub(teams, 'accept <link>', 'Join a team from an invite link', 'Could not accept the invite', async (options, link) => {
        done(options, await post('/api/teams/invites/accept', { token: inviteToken(link) }), 'You have joined the team.');
    });
    sub(teams, 'role <id> <memberId> <role>', 'Change a member\'s role (needs --admin login)', 'Could not change the role', async (options, id, memberId, role) => {
        done(options, await patch(route`/api/teams/${id}/members/${memberId}`, { role: teamRole(role) }), 'Role changed.');
    });
    sub(teams, 'remove-member <id> <memberId>', 'Remove a member (needs --admin login)', 'Could not remove the member', async (options, id, memberId) => {
        await confirm('Remove this member from the team?', options);
        done(options, await del(route`/api/teams/${id}/members/${memberId}`), 'Member removed.');
    }, [YES]);
    sub(teams, 'add-project <id> <projectId>', 'Share one of your projects with a team', 'Could not add the project', async (options, id, projectId) => {
        done(options, await post(route`/api/teams/${id}/projects`, { projectId }), 'Project shared with the team.');
    });
    sub(teams, 'remove-project <id> <projectId>', 'Take a project back out of a team', 'Could not remove the project', async (options, id, projectId) => {
        done(options, await del(route`/api/teams/${id}/projects/${projectId}`), 'Project removed from the team.');
    });
}
