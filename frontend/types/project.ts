import { Analysis } from './analysis';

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

export interface Project {
    id: string;
    name: string;
    description?: string;
    settings?: PromptSettings;
    userId: string;
    createdAt: string;
    updatedAt: string;
    analyses?: Analysis[];
    _count?: {
        analyses: number;
    }
}
