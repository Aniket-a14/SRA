import { describe, expect, it } from "vitest";
import { analysesInWorkspace, projectsInWorkspace, studioProjects } from "@/lib/workspace-scope";

const projects = [
    { id: "mine", teamId: null, organizationId: null },
    { id: "team-a", teamId: "A", organizationId: null },
    { id: "team-b", teamId: "B", organizationId: "org" },
    { id: "org-only", teamId: null, organizationId: "org" },
];
const analyses = [
    { id: "loose", projectId: null },
    { id: "in-mine", projectId: "mine" },
    { id: "in-a", projectId: "team-a" },
    { id: "in-b", projectId: "team-b" },
    { id: "in-org", projectId: "org-only" },
];
const ids = (list: { id: string }[]) => list.map((item) => item.id);

describe("workspace scope", () => {
    it("keeps each workspace to its own projects", () => {
        expect(ids(projectsInWorkspace(projects, null))).toEqual(["mine"]);
        expect(ids(projectsInWorkspace(projects, "A"))).toEqual(["team-a"]);
        expect(ids(projectsInWorkspace(projects, "B"))).toEqual(["team-b"]);
        expect(ids(studioProjects(projects))).toEqual(["mine", "team-a", "team-b"]);
    });

    it("keeps each workspace to its own analyses, and organization documents out of the studio", () => {
        expect(ids(analysesInWorkspace(analyses, projects, null))).toEqual(["loose", "in-mine"]);
        expect(ids(analysesInWorkspace(analyses, projects, "A"))).toEqual(["in-a"]);
        expect(ids(analysesInWorkspace(analyses, projects, "B"))).toEqual(["in-b"]);
    });
});
