import { notFound } from "next/navigation"
import { connection } from "next/server"

/**
 * Any address no other route claims. Rendering it per request lets Next stamp the CSP nonce on
 * the 404 page's scripts; the prerendered default has none, so the policy blocked them.
 */
export default async function MissingPage() {
    await connection()
    notFound()
}
