import {
    acceptTeamInvite,
    createTeam,
    createTeamInvite,
    deleteTeam,
    getTeamDetails,
    leaveTeam,
    listTeams,
    moveProjectWorkspace,
    removeTeamMember,
    revokeTeamInvite,
    updateTeam,
    updateTeamMemberRole
} from '../services/teamService.js';
import { successResponse } from '../utils/response.js';

export const getTeams = async (req, res, next) => {
    try {
        const teams = await listTeams(req.user.userId);
        return successResponse(res, teams);
    } catch (error) {
        next(error);
    }
};

export const postTeam = async (req, res, next) => {
    try {
        const team = await createTeam(req.user.userId, req.body);
        return successResponse(res, team, 'Team created', 201);
    } catch (error) {
        next(error);
    }
};

export const getTeam = async (req, res, next) => {
    try {
        const team = await getTeamDetails(req.params.id, req.user.userId);
        return successResponse(res, team);
    } catch (error) {
        next(error);
    }
};

export const putTeam = async (req, res, next) => {
    try {
        const team = await updateTeam(req.params.id, req.user.userId, req.body);
        return successResponse(res, team, 'Team updated');
    } catch (error) {
        next(error);
    }
};

export const destroyTeam = async (req, res, next) => {
    try {
        await deleteTeam(req.params.id, req.user.userId);
        return successResponse(res, null, 'Team deleted successfully');
    } catch (error) {
        next(error);
    }
};

export const postTeamInvite = async (req, res, next) => {
    try {
        const data = await createTeamInvite(req.params.id, req.user.userId, req.body);
        return successResponse(res, data, 'Team invite created', 201);
    } catch (error) {
        next(error);
    }
};

export const postAcceptTeamInvite = async (req, res, next) => {
    try {
        const data = await acceptTeamInvite(req.user.userId, req.body.token);
        return successResponse(res, data, 'Team invite accepted');
    } catch (error) {
        next(error);
    }
};

export const patchTeamMember = async (req, res, next) => {
    try {
        const updated = await updateTeamMemberRole(
            req.params.id,
            req.params.memberId,
            req.user.userId,
            req.body.role
        );
        return successResponse(res, updated, 'Team member role updated');
    } catch (error) {
        next(error);
    }
};

export const destroyTeamMember = async (req, res, next) => {
    try {
        await removeTeamMember(req.params.id, req.params.memberId, req.user.userId);
        return successResponse(res, null, 'Team member removed');
    } catch (error) {
        next(error);
    }
};

export const postLeaveTeam = async (req, res, next) => {
    try {
        await leaveTeam(req.params.id, req.user.userId);
        return successResponse(res, null, 'Left team');
    } catch (error) {
        next(error);
    }
};

export const destroyTeamInvite = async (req, res, next) => {
    try {
        await revokeTeamInvite(req.params.id, req.params.inviteId, req.user.userId);
        return successResponse(res, null, 'Team invite revoked');
    } catch (error) {
        next(error);
    }
};

export const postAssignTeamProject = async (req, res, next) => {
    try {
        const project = await moveProjectWorkspace({
            projectId: req.body.projectId,
            actorUserId: req.user.userId,
            nextTeamId: req.params.id,
            expectedTeamId: req.body.expectedTeamId
        });
        return successResponse(res, project, 'Project attached to team');
    } catch (error) {
        next(error);
    }
};

export const destroyTeamProject = async (req, res, next) => {
    try {
        const project = await moveProjectWorkspace({
            projectId: req.params.projectId,
            actorUserId: req.user.userId,
            nextTeamId: null,
            expectedTeamId: req.params.id
        });
        return successResponse(res, project, 'Project detached from team');
    } catch (error) {
        next(error);
    }
};
