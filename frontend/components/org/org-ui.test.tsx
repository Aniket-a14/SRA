import React from "react";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { describeAction, initials, Loading, plural, StatStrip } from "@/components/org/ui";

describe("organization UI helpers", () => {
    it("turns audit codes into sentences", () => {
        expect(describeAction("ORG_SUITE_CREATED")).toBe("Suite created");
        expect(describeAction("template.archived")).toBe("Template archived");
        expect(describeAction("ORG_EMBEDDING_POLICY_UPDATED")).toBe("Indexing policy updated");
        expect(describeAction("")).toBe("Event");
    });

    it("takes initials from each word", () => {
        expect(initials("Demo Member")).toBe("DM");
        expect(initials("Demo Owner")).toBe("DO");
        expect(initials("ada@acme.com")).toBe("A");
        expect(initials(null)).toBe("U");
    });

    it("counts in singular and plural", () => {
        expect(plural(1, "team")).toBe("1 team");
        expect(plural(0, "team")).toBe("0 teams");
        expect(plural(undefined, "document")).toBe("0 documents");
    });

    it("announces loading to screen readers", () => {
        render(<Loading label="Loading documents" />);
        expect(screen.getByRole("status")).toHaveTextContent("Loading documents");
    });

    it("links the stats that have somewhere to go", () => {
        render(<StatStrip stats={[{ label: "Documents", value: 3, href: "/d" }, { label: "Teams", value: 0 }]} />);
        expect(screen.getByRole("link", { name: /Documents/ })).toHaveAttribute("href", "/d");
        expect(screen.queryByRole("link", { name: /Teams/ })).toBeNull();
    });
});
