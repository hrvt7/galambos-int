import type { NextConfig } from 'next';

const config: NextConfig = {
  serverExternalPackages: ['exceljs', '@electric-sql/pglite'],
};
export default config;
