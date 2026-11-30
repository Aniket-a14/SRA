import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Separator } from "@/components/ui/separator"
import type { SystemFeature } from "@/types/analysis"
import type { CliTraceability } from "@/components/analysis/cli-traceability-panel"
import { getAcronym } from "@/lib/utils"
// REMOVED: import { renderMarkdown } from "@/lib/render-markdown"
import { MarkdownDisplay } from "@/components/markdown-display"
import { Input } from "@/components/ui/input"
// Dynamically import the Editor to reduce initial bundle size
import dynamic from "next/dynamic"
const Editor = dynamic(() => import("@/components/editor"), {
    ssr: false,
    loading: () => <div className="h-[100px] w-full bg-muted/20 animate-pulse rounded-md border" />
})
import { Button } from "@/components/ui/button"
import { Bot, CheckCircle2, Plus, Trash2 } from "lucide-react"
import { EditableSection } from "@/components/editable-section"

interface FeatureDisplayProps {
    features: SystemFeature[]
    projectTitle?: string
    cliTraceability?: CliTraceability | null
    isEditing?: boolean
    onUpdate?: (features: SystemFeature[]) => void
}

export function FeatureDisplay({ features, projectTitle = "SRA", cliTraceability, isEditing, onUpdate }: FeatureDisplayProps) {
    const acronym = getAcronym(projectTitle);

    const resolveTraceGroup = (feature: SystemFeature, index: number) => {
        const groups = cliTraceability?.groups;
        if (!groups?.length) return undefined;
        return groups.find((g) => g.name && g.name === feature.name) || groups[index];
    };

    if (!features || features.length === 0) {
        return (
            <div className="text-center p-8 text-muted-foreground border border-dashed rounded-lg">
                No system features identified.
            </div>
        )
    }

    const renderDescription = (name: string, description: string) => {
        const cleanName = name.replace(/^\d+(\.\d+)*\s*/, '').trim();
        const prefix = `${cleanName}:`;
        if (description.startsWith(prefix)) {
            const rest = description.substring(prefix.length);
            return (
                <span>
                    <span className="font-bold text-foreground">{prefix}</span>
                    <MarkdownDisplay content={rest} className="inline-block align-top ml-1" />
                </span>
            );
        }
        return <MarkdownDisplay content={description} />;
    };

    const updateFeature = (index: number, updates: Partial<SystemFeature>) => {
        if (!onUpdate) return;
        const newFeatures = [...features];
        newFeatures[index] = { ...newFeatures[index], ...updates };
        onUpdate(newFeatures);
    };

    const addFeature = () => {
        if (!onUpdate) return;
        onUpdate([
            ...features,
            {
                name: "New Feature",
                description: "Description of the new feature.",
                stimulusResponseSequences: [],
                functionalRequirements: []
            }
        ]);
    };

    const removeFeature = (index: number) => {
        if (!onUpdate) return;
        const newFeatures = features.filter((_, i) => i !== index);
        onUpdate(newFeatures);
    };

    return (
        <div className="space-y-6">
            {features.map((feature, index) => (
                <Card key={index} className="bg-card border-border transition-all duration-300 hover:border-primary/30">
                    <CardHeader className="pb-3">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                            {isEditing ? (
                                <div className="flex-1 flex gap-2">
                                    <Input
                                        value={feature.name}
                                        onChange={(e) => updateFeature(index, { name: e.target.value })}
                                        className="font-semibold text-lg"
                                        placeholder="Feature Name"
                                    />
                                    <Button
                                        variant="ghost"
                                        size="icon"
                                        className="text-destructive hover:bg-destructive/10"
                                        onClick={() => removeFeature(index)}
                                        aria-label={`Remove feature ${feature.name}`}
                                    >
                                        <Trash2 className="h-4 w-4" />
                                    </Button>
                                </div>
                            ) : (() => {
                                const idMatch = feature.name.match(/^([A-Z0-9]+-(?:SF|REQ|UC)-\d+)\s+/i);
                                const extractedId = idMatch ? idMatch[1] : null;
                                const cleanName = feature.name.replace(/^([A-Z0-9]+-(?:SF|REQ|UC)-\d+)\s+/i, '').trim();

                                return (
                                    <div className="flex flex-col gap-1">
                                        {extractedId && (
                                            <div className="flex">
                                                <Badge variant="outline" className="text-[10px] h-5 px-1.5 py-0 border-primary/30 text-primary bg-primary/5 uppercase font-bold tracking-tight">
                                                    {extractedId}
                                                </Badge>
                                            </div>
                                        )}
                                        <CardTitle className="text-lg font-semibold text-primary">
                                            {cleanName}
                                        </CardTitle>
                                    </div>
                                );
                            })()}
                            {/* Verification Status Badge */}
                            {!isEditing && feature.status && (
                                <Badge
                                    variant={feature.status === 'verified' ? 'default' : feature.status === 'failed' ? 'destructive' : 'secondary'}
                                    className={`uppercase text-[10px] tracking-wider ${feature.status === 'verified' ? 'bg-green-600 hover:bg-green-700' : ''}`}
                                >
                                    {feature.status}
                                </Badge>
                            )}
                        </div>
                    </CardHeader>
                    <CardContent className="space-y-6">
                        <div>
                            <h4 className="text-sm font-medium mb-2 text-foreground/80">4.{index + 1}.1 Description and Priority</h4>
                            {isEditing ? (
                                <Editor
                                    initialContent={feature.description}
                                    onChange={(markdown: string) => updateFeature(index, { description: markdown })}
                                    editable={true}
                                />
                            ) : (
                                <div className="text-sm text-muted-foreground leading-relaxed">
                                    {renderDescription(feature.name, feature.description)}
                                </div>
                            )}
                        </div>

                        {(isEditing || (feature.stimulusResponseSequences && feature.stimulusResponseSequences.length > 0)) && (
                            <div>
                                <h4 className="text-sm font-medium mb-2 text-foreground/80">4.{index + 1}.2 Stimulus/Response Sequences</h4>
                                {isEditing ? (
                                    <EditableSection
                                        items={feature.stimulusResponseSequences || []}
                                        isEditing={true}
                                        onUpdate={(items) => updateFeature(index, { stimulusResponseSequences: items })}
                                        prefix="SEQ"
                                    />
                                ) : (
                                    <ul className="list-disc list-outside ml-4 space-y-4">
                                        {feature.stimulusResponseSequences.map((seq, idx) => {
                                            const match = seq.match(/Stimulus:(.*?)Response:(.*)/i);
                                            if (match) {
                                                const stimulus = match[1].trim();
                                                const response = match[2].trim();
                                                return (
                                                    <li key={idx} className="text-sm text-foreground/90">
                                                        <div className="flex flex-col gap-1 -mt-0.5">
                                                            <div className="flex items-baseline gap-1">
                                                                <span className="font-bold shrink-0">Stimulus:</span>
                                                                <MarkdownDisplay content={stimulus} className="inline" />
                                                            </div>
                                                            <div className="flex items-baseline gap-1 text-muted-foreground mt-0.5">
                                                                <span className="font-bold shrink-0 ml-4 italic">Response:</span>
                                                                <MarkdownDisplay content={response} className="inline" />
                                                            </div>
                                                        </div>
                                                    </li>
                                                );
                                            }
                                            return (
                                                <li key={idx} className="text-sm text-muted-foreground">
                                                    <MarkdownDisplay content={seq} className="inline" />
                                                </li>
                                            );
                                        })}
                                    </ul>
                                )}
                            </div>
                        )}

                        <Separator className="bg-border/50" />

                        <div>
                            <h4 className="text-sm font-medium mb-3 text-foreground/80">4.{index + 1}.3 Functional Requirements</h4>
                            {isEditing ? (
                                <EditableSection
                                    items={feature.functionalRequirements.map(r => typeof r === 'string' ? r : r.description)}
                                    isEditing={true}
                                    onUpdate={(items) => updateFeature(index, {
                                        functionalRequirements: items.map((desc, i) => {
                                            const existing = feature.functionalRequirements[i];
                                            if (typeof existing === 'object') {
                                                return { ...existing, description: desc };
                                            }
                                            return desc;
                                        })
                                    })}
                                    prefix={`${acronym}-FR-${index + 1}`}
                                />
                            ) : (
                                <div className="grid gap-2">
                                    {feature.functionalRequirements && feature.functionalRequirements.length > 0 ? (
                                        feature.functionalRequirements.map((req, idx) => {
                                            let content = "";
                                            let reqId = `${acronym}-FR-${index + 1}.${idx + 1}`;
                                            let status: string | undefined = undefined;

                                            if (typeof req === 'string') {
                                                content = req;
                                                // Try to extract ID from string if present
                                                const match = content.match(/^([A-Z]+-[A-Z]+-\d+(\.\d+)?)\s*:?\s*/);
                                                if (match) reqId = match[1];
                                            } else {
                                                content = req.description;
                                                reqId = req.id || reqId;
                                                status = req.metadata?.verification_status;
                                            }

                                            // Strip existing ID from content to avoid double labeling
                                            const cleanReq = content.replace(/^[A-Z]+-[A-Z]+-\d+(\.\d+)?\s*:?\s*/, '').trim();

                                            const traceGroup = resolveTraceGroup(feature, index);
                                            const traceReq = traceGroup?.requirements?.find(
                                                (r) => (r.id && r.id === reqId)
                                                    || (r.description && r.description.trim() === content.trim())
                                                    || (r.description && r.description.trim() === cleanReq)
                                            );
                                            if (traceReq?.verification_status) {
                                                status = traceReq.verification_status;
                                            }

                                            return (
                                                <div
                                                    key={idx}
                                                    className={`flex items-start gap-3 p-3 rounded-md border transition-colors ${status === 'APPROVED_HUMAN'
                                                        ? 'bg-green-500/10 border-green-500/20 hover:bg-green-500/20'
                                                        : 'bg-secondary/50 border-border/50 hover:bg-secondary/80'
                                                        }`}
                                                >
                                                    <div className="flex flex-col items-center gap-1 shrink-0 mt-0.5">
                                                        <Badge variant="outline" className="text-xs text-primary bg-primary/5 uppercase">
                                                            {reqId}
                                                        </Badge>
                                                        {/* Status Icon */}
                                                        {status === 'APPROVED_HUMAN' && (
                                                            <div className="flex items-center gap-0.5 text-[10px] text-green-600 font-medium">
                                                                <CheckCircle2 className="w-3 h-3" />
                                                                <span>VERIFIED</span>
                                                            </div>
                                                        )}
                                                        {(!status || status === 'DRAFT_AI' || typeof req === 'string') && (
                                                            <div className="flex items-center gap-0.5 text-[10px] text-muted-foreground font-medium" title="AI Generated">
                                                                <Bot className="w-3 h-3" />
                                                                <span>AI</span>
                                                            </div>
                                                        )}
                                                    </div>

                                                    <div className="text-sm text-foreground/90 w-full">
                                                        <MarkdownDisplay content={cleanReq} />
                                                    </div>
                                                </div>
                                            )
                                        })
                                    ) : (
                                        <span className="text-sm text-muted-foreground italic">No specific requirements listed.</span>
                                    )}
                                </div>
                            )}
                        </div>
                        {/* Verification Files Section */}
                        {(() => {
                            if (isEditing) return null;
                            const traceGroup = resolveTraceGroup(feature, index);
                            const verificationFiles = traceGroup?.verification_files?.length
                                ? traceGroup.verification_files
                                : feature.verification_files;
                            if (!verificationFiles || verificationFiles.length === 0) return null;
                            return (
                            <div>
                                <h4 className="text-sm font-medium mb-2 text-foreground/80 flex items-center gap-2">
                                    <span className="w-1.5 h-1.5 rounded-full bg-green-500" />
                                    Verified Implementation
                                </h4>
                                <div className="bg-muted/30 rounded-md border border-border/40 p-3">
                                    <ul className="space-y-1">
                                        {verificationFiles.map((file, fIdx) => (
                                            <li key={fIdx} className="text-xs font-mono text-muted-foreground flex items-center gap-2">
                                                <svg className="w-3 h-3 opacity-70" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
                                                </svg>
                                                {file}
                                            </li>
                                        ))}
                                    </ul>
                                </div>
                            </div>
                            );
                        })()}
                    </CardContent>
                </Card>
            ))
            }
            {
                isEditing && (
                    <Button variant="outline" className="w-full border-dashed py-8" onClick={addFeature}>
                        <Plus className="mr-2 h-4 w-4" />
                        Add System Feature
                    </Button>
                )
            }
        </div >
    )
}
