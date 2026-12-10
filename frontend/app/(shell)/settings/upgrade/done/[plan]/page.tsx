import { CheckoutDoneRedirect } from "@/components/checkout-done"

// The plan sits in the path, not the query: Dodo appends its own ?subscription_id=...&status=...
// to the return URL. checkoutReturnTarget accepts only pro or team and ignores anything else.
export default async function CheckoutDonePlanPage({ params }: { params: Promise<{ plan: string }> }) {
    const { plan } = await params
    return <CheckoutDoneRedirect plan={plan} />
}
