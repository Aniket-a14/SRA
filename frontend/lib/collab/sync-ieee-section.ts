import * as Y from "yjs";
import {
    addCollectionRecord,
    applyChangedResultSectionsToYDoc,
    applyTextDiffToYText,
    deleteCollectionRecord,
    sortCollectionEntries,
    yDocToResultJson,
} from "@/lib/contracts/collab";
import { COLLAB_LOCAL_ORIGIN } from "@/lib/collab/use-collab-document";
import type { AnalysisResult, SystemFeature } from "@/types/analysis";

function ensureYText(doc: Y.Doc, map: Y.Map<unknown>, key: string): Y.Text {
    const existing = map.get(key);
    if (existing instanceof Y.Text) return existing;
    const next = new Y.Text();
    map.set(key, next);
    void doc;
    return next;
}

function ensureYMap(map: Y.Map<unknown>, key: string): Y.Map<unknown> {
    const existing = map.get(key);
    if (existing instanceof Y.Map) return existing;
    const next = new Y.Map<unknown>();
    map.set(key, next);
    return next;
}

function syncStringArray(doc: Y.Doc, colMap: Y.Map<unknown>, nextItems: string[]) {
    const entries = sortCollectionEntries(colMap);
    const len = Math.max(entries.length, nextItems.length);
    for (let i = 0; i < len; i++) {
        const entry = entries[i];
        const nextVal = i < nextItems.length ? String(nextItems[i] ?? "") : null;
        if (entry && nextVal !== null) {
            const yText = ensureYText(doc, entry.record, "text");
            applyTextDiffToYText(doc, yText, nextVal, COLLAB_LOCAL_ORIGIN);
        } else if (!entry && nextVal !== null) {
            addCollectionRecord(doc, colMap, "string", nextVal, COLLAB_LOCAL_ORIGIN);
        } else if (entry && nextVal === null) {
            deleteCollectionRecord(doc, colMap, entry.id, COLLAB_LOCAL_ORIGIN);
        }
    }
}

function syncRequirementsArray(doc: Y.Doc, colMap: Y.Map<unknown>, nextReqs: Array<string | Record<string, unknown>>) {
    const entries = sortCollectionEntries(colMap);
    const len = Math.max(entries.length, nextReqs.length);
    for (let i = 0; i < len; i++) {
        const entry = entries[i];
        const nextItem = i < nextReqs.length ? nextReqs[i] : null;
        if (entry && nextItem !== null) {
            if (typeof nextItem === "string") {
                entry.record.set("shape", "string");
                const yDesc = ensureYText(doc, entry.record, "description");
                applyTextDiffToYText(doc, yDesc, nextItem, COLLAB_LOCAL_ORIGIN);
            } else {
                entry.record.set("shape", "object");
                for (const key of ["id", "description", "rationale", "fitCriterion", "verificationMethod", "source"] as const) {
                    const targetField = key === "id" ? "reqId" : key;
                    if (nextItem[key] !== undefined) {
                        const yField = ensureYText(doc, entry.record, targetField);
                        applyTextDiffToYText(doc, yField, String(nextItem[key] ?? ""), COLLAB_LOCAL_ORIGIN);
                    }
                }
            }
        } else if (!entry && nextItem !== null) {
            addCollectionRecord(
                doc,
                colMap,
                "requirement",
                typeof nextItem === "string" ? { description: nextItem } : nextItem,
                COLLAB_LOCAL_ORIGIN,
            );
        } else if (entry && nextItem === null) {
            deleteCollectionRecord(doc, colMap, entry.id, COLLAB_LOCAL_ORIGIN);
        }
    }
}

/**
 * Push a section-level edit from IEEE-830 tabs into the shared Y.Doc incrementally so peers
 * receive fine-grained CRDT deltas while typing or adding/removing items.
 */
export function syncIeeeSectionToYDoc(doc: Y.Doc, section: keyof AnalysisResult, value: unknown) {
    if (!doc) return;
    if (section === "appendices" || section === "glossary") {
        const baseline = yDocToResultJson(doc, {}, "ieee830");
        applyChangedResultSectionsToYDoc(
            doc,
            baseline,
            { ...baseline, [section]: value },
            "ieee830",
            COLLAB_LOCAL_ORIGIN
        );
        return;
    }
    doc.transact(() => {
        const srs = doc.getMap("srs");

        if (
            section === "introduction" ||
            section === "overallDescription" ||
            section === "externalInterfaceRequirements" ||
            section === "nonFunctionalRequirements"
        ) {
            const grpMap = ensureYMap(srs, section);
            const obj = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
            for (const [k, v] of Object.entries(obj)) {
                if (typeof v === "string") {
                    const yText = ensureYText(doc, grpMap, k);
                    applyTextDiffToYText(doc, yText, v, COLLAB_LOCAL_ORIGIN);
                } else if (Array.isArray(v) && v.every((x) => typeof x === "string")) {
                    const colMap = ensureYMap(grpMap, k);
                    syncStringArray(doc, colMap, v as string[]);
                }
            }
            return;
        }

        if (section === "otherRequirements" && Array.isArray(value)) {
            const colMap = ensureYMap(srs, "otherRequirements");
            syncStringArray(doc, colMap, value.map((x) => String(x ?? "")));
            return;
        }

        if (section === "systemFeatures" && Array.isArray(value)) {
            const featMap = ensureYMap(srs, "systemFeatures");
            const entries = sortCollectionEntries(featMap);
            const features = value as SystemFeature[];
            const len = Math.max(entries.length, features.length);
            for (let i = 0; i < len; i++) {
                const entry = entries[i];
                const feat = i < features.length ? features[i] : null;
                if (entry && feat) {
                    const yName = ensureYText(doc, entry.record, "name");
                    applyTextDiffToYText(doc, yName, String(feat.name ?? ""), COLLAB_LOCAL_ORIGIN);
                    const yDesc = ensureYText(doc, entry.record, "description");
                    applyTextDiffToYText(doc, yDesc, String(feat.description ?? ""), COLLAB_LOCAL_ORIGIN);
                    syncStringArray(
                        doc,
                        ensureYMap(entry.record, "stimulusResponseSequences"),
                        Array.isArray(feat.stimulusResponseSequences) ? feat.stimulusResponseSequences.map(String) : [],
                    );
                    syncRequirementsArray(
                        doc,
                        ensureYMap(entry.record, "functionalRequirements"),
                        Array.isArray(feat.functionalRequirements) ? (feat.functionalRequirements as Array<string | Record<string, unknown>>) : [],
                    );
                } else if (!entry && feat) {
                    addCollectionRecord(
                        doc,
                        featMap,
                        "feature",
                        feat as unknown as Record<string, unknown>,
                        COLLAB_LOCAL_ORIGIN,
                    );
                } else if (entry && !feat) {
                    deleteCollectionRecord(doc, featMap, entry.id, COLLAB_LOCAL_ORIGIN);
                }
            }
        }
    }, COLLAB_LOCAL_ORIGIN);
}
