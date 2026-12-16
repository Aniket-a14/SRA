import chalk from 'chalk';
import inquirer from 'inquirer';
import { api, describeError } from '../api/api-client.js';
import { configManager } from '../config/config-manager.js';
import { logger } from '../utils/logger.js';
import { readStdin } from '../utils/stdin.js';

/**
 * The shared shape of every platform command: honour --json, print one readable reason on
 * failure and exit 1.
 *
 * @param {string} failure headline when the command fails
 * @param {(options: object, ...args: any[]) => Promise<void>} run
 */
export const handle = (failure, run) => async (...received) => {
    const command = received.pop();
    received.pop(); // Own options; the merged set below also sees --json given to the parent.
    const options = command.optsWithGlobals();
    logger.setJsonMode(options.json);
    try {
        await run(options, ...received);
    } catch (error) {
        logger.error(failure, error.response ? describeError(error) : error.message);
        process.exitCode = 1;
    }
};

/** Adds a subcommand that always accepts --json. */
export function sub(parent, signature, description, failure, run, options = []) {
    const command = parent.command(signature).description(description);
    for (const [flags, help, ...rest] of options) command.option(flags, help, ...rest);
    command.option('--json', 'machine-readable output').action(handle(failure, run));
    return command;
}

/** The payload of a reply: most routes wrap it in `{ success, data }`, a few do not. */
export const payload = (response) =>
    (response && typeof response === 'object' && 'success' in response && 'data' in response ? response.data : response);

export const get = async (url, config) => payload(await api.get(url, config));
export const post = async (url, data, config) => payload(await api.post(url, data, config));
export const put = async (url, data, config) => payload(await api.put(url, data, config));
export const patch = async (url, data, config) => payload(await api.patch(url, data, config));
export const del = async (url, config) => payload(await api.delete(url, config));

/** A path with every interpolated value escaped, so an argument cannot change the route. */
export const route = (strings, ...values) =>
    strings.reduce((out, part, i) => out + part + (i < values.length ? encodeURIComponent(values[i]) : ''), '');

/** AI work runs while the request is open, well past the default 30 seconds. */
export const SLOW = { timeout: 300000 };

export function print(options, data, render) {
    if (options.json) logger.json(data ?? {});
    else render(data);
}

export const done = (options, data, message) => print(options, data, () => logger.success(message));

export function table(rows, headers, empty) {
    if (rows.length === 0) {
        logger.info(empty);
        return;
    }
    logger.raw('');
    logger.table(rows, headers);
    logger.raw('');
}

export const truncate = (text, max = 48) => {
    const line = String(text ?? '').replace(/\s+/g, ' ').trim();
    return line.length > max ? `${line.slice(0, max - 1)}…` : line;
};

export const day = (value) => (value ? new Date(value).toISOString().slice(0, 10) : '—');

export const field = (label, value) => {
    if (value !== undefined && value !== null && value !== '') logger.raw(`${chalk.gray(`${label}:`.padEnd(14))}${value}`);
};

/** Ask before anything that cannot be undone; scripts say --yes. */
export async function confirm(question, options) {
    if (options.yes) return;
    if (options.json || !process.stdin.isTTY) throw new Error('Pass --yes to confirm without a prompt.');
    const { answer } = await inquirer.prompt([{ type: 'confirm', name: 'answer', message: question, default: false }]);
    if (!answer) throw new Error('Cancelled.');
}

/** A secret from a masked prompt or a pipe, never from the command line or shell history. */
export async function secret(message) {
    let value;
    if (process.stdin.isTTY) {
        ({ value } = await inquirer.prompt([{ type: 'password', name: 'value', message, mask: '*' }]));
    } else {
        value = await readStdin();
    }
    if (!value?.trim()) throw new Error('No key given.');
    return value.trim();
}

/** The analysis named on the command line, else the one this folder is linked to. */
export async function analysisId(explicit) {
    const id = explicit || (await configManager.load()).analysisId;
    if (!id) throw new Error('No analysis given. Pass an id, or link this folder with `sra init`.');
    return id;
}

/** Accepts an invite link or the bare token after its `#`. */
export const inviteToken = (value) => String(value).split('#').pop().trim();

export const upper = (value) => String(value).toUpperCase();

export const oneOf = (allowed) => (value) => {
    const picked = upper(value);
    if (!allowed.includes(picked)) throw new Error(`Use one of: ${allowed.join(', ')}.`);
    return picked;
};

export const days = (value) => (value === undefined ? undefined : Number(value));
