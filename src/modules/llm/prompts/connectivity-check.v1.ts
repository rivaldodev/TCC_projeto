import { z } from 'zod';

export const connectivityCheck = {
  promptVersion: 'connectivity-check-v1',
  messages: [
    {
      role: 'user' as const,
      content:
        'Return only the JSON object {"status":"ok"}. This is a connectivity check. Do not call tools or perform actions.',
    },
  ],
  outputSchema: z.strictObject({ status: z.literal('ok') }),
};
