import { z } from 'zod';

export const transferOrgOwnershipSchema = z.object({
    params: z.object({ id: z.string().trim().min(1) }),
    body: z.object({
        userId: z.string().trim().min(1, 'userId of the new owner is required')
    })
});
