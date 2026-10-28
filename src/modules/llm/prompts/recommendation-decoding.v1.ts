// The wire grammar omits pattern/maxLength unsupported by the measured server.
// recommendationSchema remains the authoritative response validator.
export const recommendationDecodingSchemaV1 = {
  version: 'recommendation-decoding-v1',
  schema: {
    type: 'object',
    additionalProperties: false,
    required: ['summary', 'justification', 'actions'],
    properties: {
      summary: { type: 'string', minLength: 1 },
      justification: { type: 'string', minLength: 1 },
      actions: {
        type: 'array',
        maxItems: 10,
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['type', 'taskId', 'scheduledAt', 'reason'],
          properties: {
            type: { type: 'string', const: 'RESCHEDULE' },
            taskId: { type: 'string', format: 'uuid' },
            scheduledAt: { type: 'string', format: 'date-time' },
            reason: { type: 'string', minLength: 1 },
          },
        },
      },
    },
  },
};
