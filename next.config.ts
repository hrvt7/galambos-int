import type { NextConfig } from 'next';

const config: NextConfig = {
  serverExternalPackages: ['exceljs', '@electric-sql/pglite', '@opentelemetry/sdk-node', '@langfuse/otel', '@langfuse/tracing'],
};
export default config;
