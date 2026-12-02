import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateOpenApiContract } from '../src/codegen.js';

test('preserves distinct requirements for equivalent paths and keeps other HTTP methods separate', () => {
    const doc = {
        systemFeatures: [
            { name: 'Lookup', functionalRequirements: [
                { id: 'FR-1', description: 'GET /users/{id} returns the profile.' },
                { id: 'FR-2', description: 'GET /users/{userId} applies access controls.' },
                { id: 'FR-3', description: 'GET /users/{id} excludes private fields.' }
            ] },
            { name: 'Editing', functionalRequirements: [
                { id: 'FR-4', description: 'PATCH /users/{userId} updates the profile.' }
            ] }
        ]
    };
    const contract = generateOpenApiContract({ doc });
    const [getOperation, patchOperation] = contract.content.split(/\n    patch:\n/);

    assert.equal((contract.content.match(/^  "\/users\/\{/gm) || []).length, 1);
    assert.match(getOperation, /name: id\b/);
    assert.match(getOperation, /x-sra-req-id: FR-1\b/);
    assert.match(getOperation, /x-sra-req-ids:\n        - FR-1\n        - FR-3\n        - FR-2\n/);
    assert.match(getOperation, /returns the profile\./);
    assert.match(getOperation, /applies access controls\./);
    assert.match(getOperation, /excludes private fields\./);
    assert.match(patchOperation, /name: id\b/);
    assert.match(patchOperation, /x-sra-req-id: FR-4\b/);
    assert.doesNotMatch(patchOperation, /x-sra-req-ids:/);
    assert.deepEqual([...contract.reqIds].sort(), ['FR-1', 'FR-2', 'FR-3', 'FR-4']);
    assert.equal(generateOpenApiContract({ doc }).content, contract.content);
});
