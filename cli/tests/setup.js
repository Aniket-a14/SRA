import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.SRA_CONFIG_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'sra-home-'));
