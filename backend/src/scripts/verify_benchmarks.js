import dotenv from 'dotenv';
dotenv.config();

import { ProductOwnerAgent } from '../agents/ProductOwnerAgent.js';
import { ArchitectAgent } from '../agents/ArchitectAgent.js';
import { DeveloperAgent } from '../agents/DeveloperAgent.js';
import { CriticAgent } from '../agents/CriticAgent.js';
import { evalService } from '../services/knowledge/evalService.js';

const THRESHOLDS = Object.freeze({
    overallScore: Number(process.env.BENCHMARK_MIN_6CS_SCORE || 85),
    ragFaithfulness: Number(process.env.BENCHMARK_MIN_FAITHFULNESS || 0.8),
    answerRelevancy: Number(process.env.BENCHMARK_MIN_RELEVANCY || 0.75)
});

const toUnitRatio = (val) => (typeof val === 'number' && Number.isFinite(val) ? (val > 1 ? val / 100 : val) : 0);

async function runBenchmark() {
    console.log("🚀 Starting Live Industry Benchmark Verification Suite\n");

    const settings = {
        projectName: "TaskFlow",
        promptVersion: "1.1.0"
    };

    const testPrompt = `
    Project: TaskFlow
    Description: I need a project management tool for small teams. It should have user authentication,
    task creation, boards (like Trello), and automated email notifications when a task is due.
    It must be highly secure and support real-time updates.
    `;

    try {
        const po = new ProductOwnerAgent();
        const arch = new ArchitectAgent();
        const dev = new DeveloperAgent();
        const critic = new CriticAgent();

        console.log("1. Running Product Owner Agent...");
        const poOut = await po.refineIntent(testPrompt, settings);
        if (!poOut) throw new Error("PO Output is null");

        console.log("2. Running Architect Agent...");
        // ArchitectAgent now handles the poOut directly and extracts features internally
        const archOut = await arch.designSystem(poOut, { ...settings, projectId: null });
        if (!archOut) throw new Error("Architect Output is null");

        console.log("3. Running Developer Agent (IEEE 830-1998 Generation)...");
        const srs = await dev.generateSRS(poOut, archOut, settings);
        if (!srs) throw new Error("Developer Output is null");

        console.log("4. Running Critic Agent (6Cs Audit)...");
        const audit = await critic.auditSRS(srs);

        console.log("5. Running RAG Evaluation (Faithfulness/Precision)...");
        const contextStr = typeof archOut === 'string' ? archOut : JSON.stringify(archOut);
        const ragEval = await evalService.evaluateRAG(testPrompt, contextStr, srs);

        console.log("\n================================================================");
        console.log("📊 INDUSTRY BENCHMARK RESULTS (v1.1.0 GOLD)");
        console.log("================================================================");
        console.log(`- Project Title: ${srs.projectTitle || settings.projectName}`);

        const overallRaw = audit?.overallScore ?? audit?.score ?? 0;
        const overallPct = overallRaw > 1 ? overallRaw : overallRaw * 100;
        console.log(`- Overall Quality Score (6Cs): ${overallPct.toFixed(1)}% (threshold >= ${THRESHOLDS.overallScore}%)`);

        if (audit?.scores) {
            Object.entries(audit.scores).forEach(([k, v]) => {
                console.log(`  * ${k.charAt(0).toUpperCase() + k.slice(1)}: ${v}`);
            });
        }

        const faith = toUnitRatio(ragEval?.faithfulness);
        const relevancy = toUnitRatio(ragEval?.answerRelevancy);
        console.log(`- RAG Faithfulness: ${(faith * 100).toFixed(1)}% (threshold >= ${(THRESHOLDS.ragFaithfulness * 100).toFixed(1)}%)`);
        console.log(`- Answer Relevancy: ${(relevancy * 100).toFixed(1)}% (threshold >= ${(THRESHOLDS.answerRelevancy * 100).toFixed(1)}%)`);
        console.log("================================================================");

        if (audit?.criticalIssues && audit.criticalIssues.length > 0) {
            console.log("\n⚠️  CRITICAL ISSUES DETECTED:");
            audit.criticalIssues.forEach(issue => console.log(`  - ${issue}`));
        }

        const failures = [];
        if (overallPct < THRESHOLDS.overallScore) {
            failures.push(`6Cs overall score ${overallPct.toFixed(1)}% < ${THRESHOLDS.overallScore}%`);
        }
        if (faith < THRESHOLDS.ragFaithfulness) {
            failures.push(`RAG faithfulness ${(faith * 100).toFixed(1)}% < ${(THRESHOLDS.ragFaithfulness * 100).toFixed(1)}%`);
        }
        if (relevancy < THRESHOLDS.answerRelevancy) {
            failures.push(`Answer relevancy ${(relevancy * 100).toFixed(1)}% < ${(THRESHOLDS.answerRelevancy * 100).toFixed(1)}%`);
        }

        if (failures.length > 0) {
            console.error(`\n❌ Benchmark Thresholds Failed:\n  - ${failures.join('\n  - ')}`);
            process.exitCode = 1;
            return;
        }

        console.log("\n✅ Benchmark Suite Passed All Thresholds.");

    } catch (error) {
        console.error("\n❌ Benchmark Pipeline Failed:", error);
        process.exitCode = 1;
    }
}

runBenchmark();
