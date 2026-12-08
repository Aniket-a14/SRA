#!/usr/bin/env node

import chalk from 'chalk';
import figlet from 'figlet';
import dotenv from 'dotenv';

// Initialize Environment. `quiet` because dotenv otherwise prints a tip banner to stdout,
// which corrupts `--json` output for anything reading the CLI programmatically.
dotenv.config({ quiet: true });

import { buildProgram } from '../src/program.js';

// The banner is decoration. It must never land in a `--json` pipe or MCP JSON-RPC stdio stream,
// and it is noise in a CI log, so it is drawn only for a human at an interactive terminal.
const wantsJson = process.argv.includes('--json');
const isMcpStdio = process.argv.includes('mcp');
if (!wantsJson && !isMcpStdio && process.stdout.isTTY) {
    console.log(chalk.blue(figlet.textSync('SRA CLI', { horizontalLayout: 'full' })));
}

buildProgram().parse();
