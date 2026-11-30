import { successResponse } from '../utils/response.js';
import {
    acceptProjectInvite,
    createProjectInvite,
    listProjectMembers,
    removeProjectMember,
    revokeProjectInvite,
    updateProjectMemberRole
} from '../services/projectMemberService.js';

export const getMembers = async (req, res, next) => {
    try {
        const data = await listProjectMembers(req.params.id, req.user.userId);
        return successResponse(res, data);
    } catch (error) {
        next(error);
    }
};

export const createInvite = async (req, res, next) => {
    try {
        const { role, email, expiresInDays } = req.body;
        const data = await createProjectInvite(req.params.id, req.user.userId, { role, email, expiresInDays });
        return successResponse(res, data, 'Invite created', 201);
    } catch (error) {
        next(error);
    }
};

export const acceptInvite = async (req, res, next) => {
    try {
        const data = await acceptProjectInvite(req.user.userId, req.body.token);
        return successResponse(res, data, 'Invite accepted');
    } catch (error) {
        next(error);
    }
};

export const patchMemberRole = async (req, res, next) => {
    try {
        const updated = await updateProjectMemberRole(req.params.id, req.params.memberId, req.user.userId, req.body.role);
        return successResponse(res, updated, 'Member role updated');
    } catch (error) {
        next(error);
    }
};

export const deleteMember = async (req, res, next) => {
    try {
        await removeProjectMember(req.params.id, req.params.memberId, req.user.userId);
        return successResponse(res, null, 'Member removed');
    } catch (error) {
        next(error);
    }
};

export const deleteInvite = async (req, res, next) => {
    try {
        await revokeProjectInvite(req.params.id, req.params.inviteId, req.user.userId);
        return successResponse(res, null, 'Invite revoked');
    } catch (error) {
        next(error);
    }
};
