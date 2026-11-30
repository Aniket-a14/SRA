import type { Project, ProjectUserSummary } from "./project";

export type TeamRole = "OWNER" | "ADMIN" | "EDITOR" | "VIEWER";

export interface TeamCapabilities {
    canView: boolean;
    canCreateProjects: boolean;
    canAttachProjects: boolean;
    canDetachProjects: boolean;
    canUpdateTeam: boolean;
    canInviteEditorsViewers: boolean;
    canInviteAdmin: boolean;
    canManageRolesBelowOwner: boolean;
    canManageAdmins: boolean;
    canDeleteTeam: boolean;
}

export interface ProjectCapabilities {
    canView: boolean;
    canEditContent: boolean;
    canFinalize: boolean;
    canModerateComments: boolean;
    canMoveProject: boolean;
    canDeleteProject: boolean;
    canDeleteAnalysis: boolean;
    canManageProjectShares: boolean;
    grantSource?: "team" | "direct" | null;
}

export interface TeamSummary {
    id: string;
    name: string;
    slug: string;
    description?: string | null;
    ownerId: string;
    myRole: TeamRole;
    capabilities: TeamCapabilities;
    owner?: ProjectUserSummary;
    _count?: {
        members: number;
        projects: number;
    };
    createdAt: string;
    updatedAt: string;
}

export interface TeamMember {
    id: string;
    userId: string;
    role: TeamRole;
    createdAt: string;
    user: ProjectUserSummary;
}

export interface TeamInvite {
    id: string;
    teamId?: string;
    email?: string | null;
    role: TeamRole;
    expiresAt: string;
    createdAt: string;
}

export interface TeamDetail extends TeamSummary {
    members: TeamMember[];
    projects: Project[];
    pendingInvites: TeamInvite[];
}
