import { CheckoutDoneRedirect } from "@/components/checkout-done"

// Return address of checkouts started before the plan was part of the path. Settings names no
// plan for these, since the buyer may have bought either.
export default function CheckoutDonePage() {
    return <CheckoutDoneRedirect />
}
