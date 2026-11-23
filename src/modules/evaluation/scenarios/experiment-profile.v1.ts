/**
 * Fixed profile for prompt v4 runs (DEC-060, EXP-002). Versioned so every result names exactly
 * which hobbies the model saw; changing them requires a new version.
 */
export const experimentProfileV1 = {
  version: 'experiment-profile-v1',
  hobbies: ['corrida no fim da tarde', 'leitura', 'violão'],
} as const;
