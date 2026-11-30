import { Analysis } from './analysis';
import type { ProjectRole } from '@/lib/contracts/collab';

export interface PromptSettings {
    profile: string;
    depth: number;
    strictness: number;
    modelProvider?: 'google' | 'openai' | 'claude' | 'grok' | 'groq';
    modelName?: string;
    format?: string;
    allowModelFallback?: boolean;
    fallbackModels?: Array<{
        modelProvider: string;
        modelName: string;
    }>;
}

export interface ProjectUserSummary {
    id: string;
    name?: string | null;
    email?: string | null;
    image?: string | null;
}

export interface ProjectMember {
    id: string;
    userId: string;
    role: ProjectRole;
    createdAt: string;
    user: ProjectUserSummary;
}

export interface ProjectInvite {
    id: string;
    projectId?: string;
    email?: string | null;
    role: ProjectRole;
    expiresAt: string;
    createdAt: string;
}

export interface ProjectMembersResponse {
    myRole: ProjectRole;
    owner: (ProjectUserSummary & { role: ProjectRole }) | null;
    members: ProjectMember[];
    pendingInvites: ProjectInvite[];
}

export interface Project {
    id: string;
    name: string;
    description?: string;
    settings?: PromptSettings;
    userId: string;
    myRole?: ProjectRole;
    createdAt: string;
    updatedAt: string;
    analyses?: Analysis[];
    _count?: {
        analyses: number;
    }
}
