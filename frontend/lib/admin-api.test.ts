import { describe, expect, it } from "vitest"
import { confirmationNote, joinNotes } from "@/lib/admin-api"

describe("confirmation email result for ops", () => {
    it("says nothing when it was sent or never asked for", () => {
        expect(confirmationNote(undefined)).toBeNull()
        expect(confirmationNote({ sent: true })).toBeNull()
    })

    it("tells ops to write to the customer themselves, with the reason in plain words", () => {
        expect(confirmationNote({ sent: false, reason: "not_configured" })).toMatch(/not sent: email sending is not set up on the server\. Tell the customer yourself\./)
        expect(confirmationNote({ sent: false, reason: "provider_error" })).toMatch(/did not accept it/)
        expect(confirmationNote({ sent: false, reason: "no_recipient" })).toMatch(/address was not valid/)
        expect(confirmationNote({ sent: false })).toMatch(/it could not be sent/)
    })

    it("joins the notes that exist and returns null when there are none", () => {
        expect(joinNotes(null, undefined)).toBeNull()
        expect(joinNotes("Cancel the Dodo subscription.", null, "Email not sent.")).toBe("Cancel the Dodo subscription. Email not sent.")
    })
})
