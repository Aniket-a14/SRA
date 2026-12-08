import { pathToFileURL } from 'node:url';
import dotenv from 'dotenv';
import prisma from '../config/prisma.js';
import { encryptData, maskSensitiveData } from '../utils/dataEncryption.js';
import { validateTeiUrl } from '../services/knowledge/embeddings/drivers.js';

/**
 * Parse CLI arguments (`--org=acme --url=https://... --token=...`).
 * @param {string[]} argv
 */
function parseArgs(argv) {
    const out = {};
    for (const arg of argv) {
        if (!arg.startsWith('--')) continue;
        const eq = arg.indexOf('=');
        if (eq === -1) {
            out[arg.slice(2)] = true;
        } else {
            out[arg.slice(2, eq)] = arg.slice(eq + 1);
        }
    }
    return out;
}

/**
 * Provision or update an Enterprise Organization's platform-managed dedicated TEI endpoint.
 * Switches `policies.embeddings` from `PENDING_DEDICATED_TEI` (`lexical_only`) to
 * `ACTIVE` (`zero_third_party_tei`) and writes an audit log entry.
 */
export async function provisionOrgTei({
    orgIdOrSlug,
    url,
    token = null,
    actorId = null
}) {
    if (!orgIdOrSlug || !url) {
        throw new Error('Usage: node src/scripts/provision_org_tei.js --org=<idOrSlug> --url=<https://tei.example.com> [--token=<bearerToken>]');
    }

    const allowInternal = process.env.ALLOW_INTERNAL_EMBEDDING_URLS === 'true'
        || process.env.ALLOW_PRIVATE_NETWORK_TEI_URLS === 'true';
    const validatedUrl = await validateTeiUrl(url, { allowInternal });

    const org = await prisma.organization.findFirst({
        where: {
            OR: [{ id: orgIdOrSlug }, { slug: orgIdOrSlug }]
        }
    });
    if (!org) {
        throw new Error(`Organization not found: ${orgIdOrSlug}`);
    }

    const existingPolicies = (org.policies && typeof org.policies === 'object') ? org.policies : {};
    const prevEmb = (existingPolicies.embeddings && typeof existingPolicies.embeddings === 'object')
        ? existingPolicies.embeddings
        : {};

    const nextEmbeddings = {
        ...prevEmb,
        mode: 'zero_third_party_tei',
        provisioningStatus: 'ACTIVE',
        opsManagedTeiUrl: validatedUrl,
        provisionedAt: new Date().toISOString()
    };

    if (token && String(token).trim()) {
        const cleanToken = String(token).trim();
        nextEmbeddings.encryptedTeiToken = encryptData(cleanToken);
        nextEmbeddings.maskedTeiToken = maskSensitiveData(cleanToken);
        nextEmbeddings.hasPrivateTeiToken = true;
    }

    const nextPolicies = {
        ...existingPolicies,
        embeddings: nextEmbeddings
    };

    const updated = await prisma.organization.update({
        where: { id: org.id },
        data: { policies: nextPolicies },
        select: { id: true, slug: true, name: true }
    });

    await prisma.auditLog.create({
        data: {
            userId: actorId || org.ownerId || null,
            organizationId: org.id,
            action: 'ORG_EMBEDDING_TEI_PROVISIONED',
            resource: 'Organization',
            resourceId: org.id,
            metadata: {
                organizationSlug: org.slug,
                mode: 'zero_third_party_tei',
                provisioningStatus: 'ACTIVE',
                opsManagedTeiUrl: validatedUrl,
                tokenUpdated: Boolean(token && String(token).trim())
            }
        }
    }).catch(() => {});

    return {
        organizationId: updated.id,
        slug: updated.slug,
        url: validatedUrl,
        provisioningStatus: 'ACTIVE'
    };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    dotenv.config({ quiet: true });
    const args = parseArgs(process.argv.slice(2));
    try {
        const result = await provisionOrgTei({
            orgIdOrSlug: args.org,
            url: args.url,
            token: args.token || null,
            actorId: args.actor || null
        });
        console.log(`Provisioned dedicated TEI for ${result.slug} (${result.organizationId}): ${result.url}`);
    } catch (err) {
        console.error(err.message);
        process.exitCode = 1;
    } finally {
        await prisma.$disconnect?.().catch(() => {});
    }
}
