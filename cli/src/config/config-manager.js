import fs from 'fs/promises';
import path from 'path';
import { normalizeBackendUrl } from '../lib/url.js';
import { envToken } from './credentials.js';

class ConfigManager {
    constructor() {
        this.configPath = path.join(process.cwd(), 'sra.config.json');
        this.memoryConfig = null;
        // The token written in the project file, kept apart from the one in effect.
        this.fileToken = undefined;
    }

    async load() {
        if (this.memoryConfig) return this.memoryConfig;

        let localConfig = {};
        try {
            const data = await fs.readFile(this.configPath, 'utf-8');
            localConfig = JSON.parse(data);
        } catch {
            // Local config might not exist yet
        }
        this.fileToken = localConfig.token;

        this.memoryConfig = {
            ...localConfig,
            ...(localConfig.backendUrl ? { backendUrl: normalizeBackendUrl(localConfig.backendUrl) } : {}),
            // `projectId` used to hold an *analysis* id — the platform had no Projects when
            // this key was named. It does now, and the two are different objects, so the
            // field is `analysisId`. Old config files keep working: their `projectId` is
            // read as the analysis link, and the next `save()` writes the new name.
            analysisId: localConfig.analysisId || localConfig.projectId || null,
            token: envToken() || localConfig.token
        };
        return this.memoryConfig;
    }

    async save(config) {
        await this.load();
        const normalizedConfig = config.backendUrl
            ? { ...config, backendUrl: normalizeBackendUrl(config.backendUrl) }
            : config;
        this.memoryConfig = { ...this.memoryConfig, ...normalizedConfig };

        // The token is resolved from the environment on every load and only persisted if
        // it was already in the file — writing an env-supplied token to disk would
        // silently turn a process-scoped secret into a checked-out one.
        const { token, ...persistable } = this.memoryConfig;
        const kept = token && token === envToken() ? this.fileToken : token;
        const onDisk = { ...persistable, token: kept };

        await fs.writeFile(this.configPath, JSON.stringify(onDisk, null, 2));
        await this._ensureGitignored();
    }

    // sra.config.json can carry a bearer token (see CLI-01 hardening) — make sure it
    // never gets committed by accident, without requiring the user to remember to do it.
    async _ensureGitignored() {
        const gitignorePath = path.join(process.cwd(), '.gitignore');
        const entry = 'sra.config.json';

        let contents = '';
        try {
            contents = await fs.readFile(gitignorePath, 'utf-8');
        } catch {
            // No .gitignore yet — fine, we'll create one.
        }

        const alreadyIgnored = contents
            .split('\n')
            .some(line => line.trim() === entry);

        if (alreadyIgnored) return;

        const separator = contents.length > 0 && !contents.endsWith('\n') ? '\n' : '';
        await fs.appendFile(gitignorePath, `${separator}${entry}\n`);
    }

    get(key) {
        return this.memoryConfig ? this.memoryConfig[key] : null;
    }

    async exists() {
        try {
            await fs.access(this.configPath);
            return true;
        } catch {
            return false;
        }
    }

    /** Drop the in-memory cache so the next load() re-reads disk (used by tests). */
    reset() {
        this.memoryConfig = null;
        this.fileToken = undefined;
        this.configPath = path.join(process.cwd(), 'sra.config.json');
    }
}

export const configManager = new ConfigManager();
