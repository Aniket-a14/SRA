import { z } from "zod";

export const IntroductionSchema = z.object({
    projectName: z.string().optional(),
    purpose: z.string(),
    documentConventions: z.string(),
    productScope: z.string(),
    intendedAudience: z.string(),
    references: z.array(z.string()),
});

export const UserCharacteristicSchema = z.object({
    userClass: z.string(),
    characteristics: z.string(),
});

export const OverallDescriptionSchema = z.object({
    productPerspective: z.string(),
    productFunctions: z.array(z.string()),
    userClassesAndCharacteristics: z.array(UserCharacteristicSchema),
    operatingEnvironment: z.string(),
    designAndImplementationConstraints: z.array(z.string()),
    userDocumentation: z.array(z.string()),
    assumptionsAndDependencies: z.array(z.string()),
});

export const ExternalInterfaceRequirementsSchema = z.object({
    userInterfaces: z.string(),
    hardwareInterfaces: z.string(),
    softwareInterfaces: z.string(),
    communicationsInterfaces: z.string(),
});

export const SystemFeatureSchema = z.object({
    name: z.string(),
    description: z.string(),
    stimulusResponseSequences: z.array(z.string()),
    functionalRequirements: z.array(z.string()),
});

export const NonFunctionalRequirementsSchema = z.object({
    performanceRequirements: z.array(z.string()),
    safetyRequirements: z.array(z.string()),
    securityRequirements: z.array(z.string()),
    softwareQualityAttributes: z.array(z.string()),
    businessRules: z.array(z.string()),
});

export const GlossaryItemSchema = z.object({
    term: z.string(),
    definition: z.string(),
});

export const DiagramSchema = z.object({
    code: z.string(),
    caption: z.string(),
    syntaxExplanation: z.string().optional(),
});

const DfdLevelSchema = z.union([
    z.object({
        level: z.number().optional(),
        title: z.string().optional(),
        parentProcessId: z.string().nullable().optional(),
        direction: z.string().optional(),
        nodes: z.array(z.any()).optional(),
        flows: z.array(z.any()).optional(),
        mermaidCode: z.string().optional(),
    }).passthrough(),
    z.string(),
]);

export const DynamicDiagramSchema = z.object({
    id: z.string().optional(),
    type: z.string(),
    title: z.string(),
    appliesTo: z.string().optional(),
    rationale: z.string().optional(),
    syntaxExplanation: z.string().optional(),
    code: z.string(),
    caption: z.string().optional(),
}).passthrough();

export const AnalysisModelsSchema = z.object({
    flowchartDiagram: z.union([DiagramSchema, z.string()]).optional(),
    sequenceDiagram: z.union([DiagramSchema, z.string()]).optional(),
    entityRelationshipDiagram: z.union([DiagramSchema, z.string()]).optional(),
    dataFlowDiagram: z.union([
        z.object({
            renderer: z.string().optional(),
            levels: z.array(DfdLevelSchema).optional(),
            dfd_level_0: DfdLevelSchema.optional(),
            dfd_level_1: DfdLevelSchema.optional(),
            dfd_level_2: DfdLevelSchema.optional(),
            dfd_level_3: DfdLevelSchema.optional(),
            level0: z.string().optional(),
            level1: z.string().optional(),
            level2: z.string().optional(),
            level3: z.string().optional(),
            caption: z.string().optional(),
            syntaxExplanation: z.string().optional(),
        }).passthrough(),
        DiagramSchema,
        z.string(),
    ]).optional(),
    additionalDiagrams: z.array(DynamicDiagramSchema).optional(),
}).passthrough();

export const AppendicesSchema = z.object({
    analysisModels: AnalysisModelsSchema,
    tbdList: z.array(z.string()),
});

export const AnalysisResultSchema = z.object({
    projectTitle: z.string(),
    revisionHistory: z.array(z.object({
        version: z.string(),
        date: z.string(),
        description: z.string(),
        author: z.string(),
    })).optional(),
    introduction: IntroductionSchema,
    overallDescription: OverallDescriptionSchema,
    externalInterfaceRequirements: ExternalInterfaceRequirementsSchema,
    systemFeatures: z.array(SystemFeatureSchema),
    nonFunctionalRequirements: NonFunctionalRequirementsSchema,
    otherRequirements: z.array(z.string()),
    glossary: z.array(GlossaryItemSchema),
    appendices: AppendicesSchema,
});
