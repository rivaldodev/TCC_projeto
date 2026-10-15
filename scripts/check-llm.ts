import { createLlmProvider } from '../src/server/llm.js';
import { LlmError } from '../src/modules/llm/llm-provider.js';
import { connectivityCheck } from '../src/modules/llm/prompts/connectivity-check.v1.js';
import { ConfigurationError, readConfig } from '../src/shared/config.js';

try {
  const config = readConfig(process.env);
  const provider = createLlmProvider(config, (metric) =>
    process.stdout.write(
      `${JSON.stringify({ event: 'llm_interaction', ...metric })}\n`,
    ),
  );
  await provider.healthCheck();
  await provider.getModelInfo();
  if (process.argv.includes('--generate')) {
    const result = await provider.generateRecommendation(connectivityCheck);
    process.stdout.write(
      `${JSON.stringify({ status: result.data.status, promptVersion: result.metric.promptVersion })}\n`,
    );
  }
} catch (error) {
  process.stderr.write(
    `${JSON.stringify(error instanceof ConfigurationError ? { error: 'INVALID_CONFIG', fields: error.fields } : { error: error instanceof LlmError ? error.code : 'LLM_CHECK_FAILED' })}\n`,
  );
  process.exitCode = 1;
}
