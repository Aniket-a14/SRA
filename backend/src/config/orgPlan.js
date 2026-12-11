/**
 * People the Organization base plan covers. Only people beyond this are charged for, and a new
 * organization starts its trial with this many seats. One definition, so the trial, checkout,
 * webhooks and admin tools cannot drift apart. The browser mirrors it in frontend/lib/org-billing.ts.
 */
export const ORG_INCLUDED_PEOPLE = 20;
